package handler

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/httpapi/response"
	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
	"github.com/woliubang256/wmind/backend/internal/service"
)

type MapHistoryHandler struct {
	maps      *service.MapService
	db        *sql.DB
	bytesExpr string
}

func NewMapHistoryHandler(maps *service.MapService, db *sql.DB, postgres bool) *MapHistoryHandler {
	bytesExpr := "length(CAST(r.document AS BLOB))"
	if postgres {
		bytesExpr = "octet_length(r.document::text)"
	}
	return &MapHistoryHandler{maps, db, bytesExpr}
}

type revisionSummary struct {
	Version   int    `json:"version"`
	Title     string `json:"title"`
	CreatedAt string `json:"createdAt"`
	SizeBytes int64  `json:"sizeBytes"`
}
type revisionDetail struct {
	revisionSummary
	Document json.RawMessage `json:"document"`
}
type revisionScanner interface{ Scan(...any) error }

func revisionTime(raw any) string {
	if when, ok := raw.(time.Time); ok {
		return formatTime(when)
	}
	if when, ok := raw.(string); ok {
		return when
	}
	return ""
}
func invalidVersion(c *gin.Context)  { response.Fail(c, apperr.New(apperr.CodeValidationFailed, "")) }
func missingRevision(c *gin.Context) { response.Fail(c, apperr.New(apperr.CodeMapNotFound, "")) }
func readRevision(row revisionScanner) (revisionDetail, error) {
	var title sql.NullString
	var v revisionDetail
	var raw any
	var document string
	e := row.Scan(&v.Version, &title, &raw, &document)
	v.Document = json.RawMessage(document)
	if e != nil {
		return v, e
	}
	v.CreatedAt = revisionTime(raw)
	v.SizeBytes = int64(len(v.Document))
	v.Title = title.String
	if !title.Valid {
		var old struct {
			Title string `json:"title"`
		}
		if json.Unmarshal(v.Document, &old) == nil {
			v.Title = old.Title
		}
		if v.Title == "" {
			v.Title = domain.DefaultMapTitle
		}
	}
	return v, nil
}
func historyPage(c *gin.Context, key string, initial, max int64) (int64, bool) {
	if c.Query(key) == "" {
		return initial, true
	}
	v, e := strconv.ParseInt(c.Query(key), 10, 64)
	if e != nil || v < 1 || v > max {
		invalidVersion(c)
		return 0, false
	}
	return v, true
}
func (h *MapHistoryHandler) List(c *gin.Context) {
	owner, ok := ownerID(c)
	if !ok {
		return
	}
	page, ok := historyPage(c, "page", 1, 100)
	if !ok {
		return
	}
	size, ok := historyPage(c, "page_size", 20, 30)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	m, e := h.maps.Get(ctx, c.Param("uid"), owner)
	if e != nil {
		response.Fail(c, e)
		return
	}
	limit := 10
	var raw string
	if e = h.db.QueryRowContext(ctx, "SELECT CAST(value AS TEXT) FROM settings WHERE key='maps.history_limit'").Scan(&raw); e == nil {
		if n, e := strconv.Atoi(raw); e == nil && n >= 1 && n <= 30 {
			limit = n
		}
	} else if !errors.Is(e, sql.ErrNoRows) {
		response.Fail(c, e)
		return
	}
	rows, e := h.db.QueryContext(ctx, `SELECT r.version,
   COALESCE(r.title,CAST(r.document ->> 'title' AS TEXT),$1),r.created_at,
   `+h.bytesExpr+`
   FROM map_revisions r JOIN maps m ON m.id=r.map_id
   WHERE m.id=$2 AND m.owner_id=$3 AND m.deleted_at IS NULL
   ORDER BY r.version DESC LIMIT $4 OFFSET $5`,
		domain.DefaultMapTitle, m.ID, owner, size+1, (page-1)*size)
	if e != nil {
		response.Fail(c, e)
		return
	}
	defer rows.Close()
	items := []revisionSummary{}
	for rows.Next() {
		var v revisionSummary
		var rawTime any
		if e = rows.Scan(&v.Version, &v.Title, &rawTime, &v.SizeBytes); e != nil {
			response.Fail(c, e)
			return
		}
		v.CreatedAt = revisionTime(rawTime)
		items = append(items, v)
	}
	if e = rows.Err(); e != nil {
		response.Fail(c, e)
		return
	}
	more := int64(len(items)) > size
	if more {
		items = items[:size]
	}
	c.Header("Cache-Control", "no-store")
	response.OK(c, gin.H{"items": items, "retention": limit, "currentVersion": m.Version, "hasMore": more})
}
func (h *MapHistoryHandler) get(c *gin.Context, owner int64) (revisionDetail, bool) {
	version, e := strconv.Atoi(c.Param("version"))
	if e != nil || version < 1 {
		invalidVersion(c)
		return revisionDetail{}, false
	}
	v, e := readRevision(h.db.QueryRowContext(c.Request.Context(), `SELECT r.version,r.title,r.created_at,CAST(r.document AS TEXT)
 FROM map_revisions r JOIN maps m ON m.id=r.map_id
 WHERE m.uid=$1 AND m.owner_id=$2 AND m.deleted_at IS NULL AND r.version=$3`, c.Param("uid"), owner, version))
	if errors.Is(e, sql.ErrNoRows) {
		missingRevision(c)
		return v, false
	}
	if e != nil {
		response.Fail(c, e)
		return v, false
	}
	return v, true
}
func (h *MapHistoryHandler) View(c *gin.Context) {
	owner, ok := ownerID(c)
	if !ok {
		return
	}
	v, ok := h.get(c, owner)
	if !ok {
		return
	}
	c.Header("Cache-Control", "no-store")
	response.OK(c, v)
}
func (h *MapHistoryHandler) Restore(c *gin.Context) {
	owner, ok := ownerID(c)
	if !ok {
		return
	}
	var in struct {
		ExpectedVersion int `json:"expectedVersion"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 1024))
	dec.DisallowUnknownFields()
	if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF {
		invalidVersion(c)
		return
	}
	if in.ExpectedVersion < 1 {
		invalidVersion(c)
		return
	}
	ctx := c.Request.Context()
	uid := c.Param("uid")
	current, e := h.maps.Get(ctx, uid, owner)
	if e != nil {
		response.Fail(c, e)
		return
	}
	if current.Version != in.ExpectedVersion {
		response.Fail(c, apperr.New(apperr.CodeMapVersionConflict, "").WithDetail("currentVersion", current.Version).
			WithDetail("currentUpdatedAt", formatTime(current.UpdatedAt)).WithDetail("currentHash", service.DocumentHash(current.Document)))
		return
	}
	previous, ok := h.get(c, owner)
	if !ok {
		return
	}
	var now, old map[string]json.RawMessage
	if json.Unmarshal(current.Document, &now) != nil || json.Unmarshal(previous.Document, &old) != nil || old == nil {
		invalidVersion(c)
		return
	}
	delete(old, "viewState")
	if view, ok := now["viewState"]; ok {
		old["viewState"] = view
	}
	restored, e := json.Marshal(old)
	if e != nil {
		response.Fail(c, e)
		return
	}
	saved, e := h.maps.Save(ctx, uid, owner, service.SaveMapInput{Version: in.ExpectedVersion, Title: previous.Title, Document: restored, ForceVersion: true})
	if e != nil {
		response.Fail(c, e)
		return
	}
	response.OK(c, saveResultDTO{UID: saved.UID, Version: saved.Version, NodeCount: saved.NodeCount, UpdatedAt: formatTime(saved.UpdatedAt), DocumentHash: service.DocumentHash(saved.Document)})
}
