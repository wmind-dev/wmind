package handler

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/woliubang256/wmind/backend/internal/ai"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/httpapi/middleware"
	"github.com/woliubang256/wmind/backend/internal/httpapi/response"
	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
	"github.com/woliubang256/wmind/backend/internal/pkg/id"
	store "github.com/woliubang256/wmind/backend/internal/repository/aisessions"
	"github.com/woliubang256/wmind/backend/internal/service"
)

type AISessionHandler struct {
	history *store.Store
	maps    domain.MapRepo
	ai      *ai.Service
	auditor service.Auditor
}

func NewAISessionHandler(history *store.Store, maps domain.MapRepo, ai *ai.Service, auditor service.Auditor) *AISessionHandler {
	return &AISessionHandler{history, maps, ai, auditor}
}

var aiUID = regexp.MustCompile(`^[a-zA-Z0-9_-]{6,120}$`)

func aiFail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, sql.ErrNoRows) || errors.Is(err, domain.ErrNotFound):
		err = apperr.New(apperr.CodeResourceNotFound, "")
	case errors.Is(err, store.ErrConflict):
		err = apperr.New(apperr.CodeMapVersionConflict, "")
	}
	response.Fail(c, err)
}

// Keep result strict for clients which only accept reply and operations.
// The summary is stored together with the plan but exposed as optional metadata.
type aiTurnView struct {
	store.Turn
	Summary string `json:"reasoningSummary,omitempty"`
}

func viewTurn(v store.Turn) aiTurnView {
	out := aiTurnView{Turn: v}
	if !bytes.Contains(v.Payload, []byte(`"reasoningSummary":`)) {
		return out
	}
	var plan ai.EditPlan
	if json.Unmarshal(v.Payload, &plan) == nil && plan.Operations != nil && plan.ReasoningSummary != "" {
		out.Summary = plan.ReasoningSummary
		plan.ReasoningSummary = ""
		out.Payload, _ = json.Marshal(plan)
	}
	return out
}

func aiBad(c *gin.Context)       { response.Fail(c, apperr.New(apperr.CodeBadRequest, "")) }
func aiOK(c *gin.Context, v any) { c.Header("Cache-Control", "no-store"); response.OK(c, v) }
func (h *AISessionHandler) Create(c *gin.Context) {
	owner, ok := ownerID(c)
	if !ok {
		return
	}
	var in struct {
		Kind    string `json:"kind"`
		Title   string `json:"title"`
		MapUID  string `json:"mapUid"`
		SheetID string `json:"sheetId"`
	}
	if !decodeAIRequest(c, &in, 8<<10) {
		return
	}
	in.Title = strings.TrimSpace(in.Title)
	ctx := c.Request.Context()
	v := store.Session{UID: id.Random(), Owner: owner, Kind: in.Kind, Title: in.Title, MapUID: in.MapUID, SheetID: in.SheetID}
	if in.Kind == "edit" {
		if !aiUID.MatchString(in.MapUID) || in.SheetID == "" || len(in.SheetID) > 128 {
			aiBad(c)
			return
		}
		m, _, e := h.canvas(ctx, v)
		if e != nil {
			aiFail(c, e)
			return
		}
		v.Title = m.Title
	} else if in.Kind != "create" || in.MapUID != "" || in.SheetID != "" || in.Title == "" || utf8.RuneCountInString(in.Title) > 200 {
		aiBad(c)
		return
	}
	result, err := h.history.Create(ctx, v)
	if err != nil {
		aiFail(c, err)
		return
	}
	aiOK(c, result)
}
func aiInt(c *gin.Context, key string, initial, min, max int64) (int64, bool) {
	raw := c.Query(key)
	if raw == "" {
		return initial, true
	}
	v, e := strconv.ParseInt(raw, 10, 64)
	if e != nil || v < min || v > max {
		aiBad(c)
		return 0, false
	}
	return v, true
}
func (h *AISessionHandler) audit(c *gin.Context, target string) error {
	if h.auditor == nil {
		return apperr.New(apperr.CodeInternalError, "")
	}
	return h.auditor.Record(c.Request.Context(), service.AuditEntry{
		Actor:  service.Actor{ID: middleware.UserDBID(c), UID: middleware.UserID(c), IP: c.ClientIP()},
		Action: "ai.session.read", TargetType: "ai_session", TargetID: target,
	})
}
func (h *AISessionHandler) List(admin bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		owner, ok := ownerID(c)
		if !ok {
			return
		}
		page, ok := aiInt(c, "page", 1, 1, 10000)
		if !ok {
			return
		}
		size, ok := aiInt(c, "pageSize", 20, 1, 100)
		if !ok {
			return
		}
		q, kind := strings.TrimSpace(c.Query("q")), c.Query("kind")
		if utf8.RuneCountInString(q) > 100 || kind != "" && kind != "create" && kind != "edit" {
			aiBad(c)
			return
		}
		if admin {
			if err := h.audit(c, "list"); err != nil {
				aiFail(c, err)
				return
			}
			owner = 0
		}
		v, e := h.history.List(c.Request.Context(), owner, q, kind, int(page), int(size))
		if e != nil {
			aiFail(c, e)
			return
		}
		aiOK(c, v)
	}
}
func (h *AISessionHandler) Detail(admin bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		owner, ok := ownerID(c)
		if !ok {
			return
		}
		before, ok := aiInt(c, "before", math.MaxInt64, 1, math.MaxInt64)
		if !ok {
			return
		}
		size, ok := aiInt(c, "pageSize", 30, 1, 100)
		if !ok {
			return
		}
		ctx := c.Request.Context()
		sid := c.Param("uid")
		if admin {
			owner = 0
		}
		session, e := h.history.Get(ctx, sid, owner)
		if e != nil {
			aiFail(c, e)
			return
		}
		if admin {
			if e = h.audit(c, sid); e != nil {
				aiFail(c, e)
				return
			}
		}
		history, e := h.history.History(ctx, sid, owner, before, int(size))
		if e != nil {
			aiFail(c, e)
			return
		}
		canEdit := session.Kind != "edit"
		if session.Kind == "edit" && !admin {
			_, _, e = h.canvas(ctx, session)
			canEdit = e == nil
		}
		messages := make([]aiTurnView, 0, len(history))
		for _, turn := range history {
			messages = append(messages, viewTurn(turn))
		}
		aiOK(c, gin.H{"session": session, "messages": messages, "canContinue": !admin && canEdit})
	}
}
func (h *AISessionHandler) Delete(c *gin.Context) {
	owner, ok := ownerID(c)
	if !ok {
		return
	}
	if e := h.history.Delete(c.Request.Context(), c.Param("uid"), owner); e != nil {
		aiFail(c, e)
		return
	}
	c.Status(204)
}

type aiTopic struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Children struct {
		Attached []aiTopic `json:"attached"`
		Detached []aiTopic `json:"detached"`
	} `json:"children"`
}

func (h *AISessionHandler) canvas(ctx context.Context, v store.Session) (*domain.Map, []ai.EditNode, error) {
	m, e := h.maps.GetByUID(ctx, v.MapUID, v.Owner)
	if e != nil {
		return nil, nil, e
	}
	if m.IsTrashed() {
		return nil, nil, domain.ErrNotFound
	}
	invalid := apperr.New(apperr.CodeBadRequest, "")
	var doc struct {
		Sheets []struct {
			ID   string  `json:"id"`
			Root aiTopic `json:"rootTopic"`
		} `json:"sheets"`
	}
	if json.Unmarshal(m.Document, &doc) != nil {
		return nil, nil, invalid
	}
	for _, sheet := range doc.Sheets {
		if sheet.ID != v.SheetID {
			continue
		}
		var nodes []ai.EditNode
		seen := map[string]bool{}
		var visit func(aiTopic, string, int) bool
		visit = func(t aiTopic, parent string, depth int) bool {
			if t.ID == "" || len(t.ID) > 128 || strings.HasPrefix(t.ID, "@") || strings.HasPrefix(t.ID, "#") || seen[t.ID] || len(nodes) >= 500 || depth > 48 {
				return false
			}
			seen[t.ID] = true
			title := []rune(t.Title)
			if len(title) > 200 {
				title = title[:200]
			}
			nodes = append(nodes, ai.EditNode{ID: t.ID, Parent: parent, Title: string(title)})
			for _, child := range t.Children.Attached {
				if !visit(child, t.ID, depth+1) {
					return false
				}
			}
			return true
		}
		if !visit(sheet.Root, "", 1) {
			return nil, nil, invalid
		}
		return m, nodes, nil
	}
	return nil, nil, domain.ErrNotFound
}

type aiCanvasContext struct {
	SheetID     string        `json:"sheetId"`
	SelectedIDs []string      `json:"selectedIds"`
	Nodes       []ai.EditNode `json:"nodes"`
	Truncated   bool          `json:"truncated"`
}

// Validate an ephemeral, bounded view of the LOCAL draft. It can contain newly
// added node IDs, so it is not compared against stale server node IDs.
func checkLocalCanvas(input *aiCanvasContext, sheet string) bool {
	if input.SheetID != sheet || len(input.Nodes) == 0 || len(input.Nodes) > 160 || len(input.SelectedIDs) > 50 {
		return false
	}
	parents := make(map[string]string, len(input.Nodes))
	selected := make(map[string]bool, len(input.SelectedIDs))
	for _, id := range input.SelectedIDs {
		if selected[id] {
			return false
		}
		selected[id] = true
	}
	roots := 0
	for _, n := range input.Nodes {
		if n.ID == "" || len(n.ID) > 400 || strings.HasPrefix(n.ID, "#") || strings.HasPrefix(n.ID, "@") ||
			strings.ContainsFunc(n.ID, func(r rune) bool { return r <= 32 }) || utf8.RuneCountInString(n.Title) > 160 {
			return false
		}
		if _, exists := parents[n.ID]; exists {
			return false
		}
		parents[n.ID] = n.Parent
		if n.Parent == "" {
			roots++
			if len(selected) > 0 && !selected[n.ID] {
				return false
			}
		}
	}
	if len(selected) == 0 && roots != 1 {
		return false
	}
	for id := range selected {
		if _, ok := parents[id]; !ok {
			return false
		}
	}
	for id := range parents {
		covered := len(selected) == 0
		for depth, cur := 0, id; cur != ""; depth++ {
			parent, ok := parents[cur]
			if !ok || depth >= 48 {
				return false
			}
			covered = covered || selected[cur]
			cur = parent
		}
		if !covered {
			return false
		}
	}
	return true
}

type turnInput struct {
	AllowEdits         *bool            `json:"allowEdits"`
	Context            *aiCanvasContext `json:"context"`
	RequestID          string           `json:"requestId"`
	ExpectedVersion    int64            `json:"expectedVersion"`
	Prompt             string           `json:"prompt"`
	ExpectedMapVersion int              `json:"expectedMapVersion"`
	SelectedIDs        []string         `json:"selectedIds"`
}

func (h *AISessionHandler) Send(c *gin.Context) {
	owner, ok := ownerID(c)
	if !ok {
		return
	}
	var in turnInput
	if !decodeAIRequest(c, &in, 170<<10) {
		return
	}
	in.Prompt = strings.TrimSpace(in.Prompt)
	if !aiUID.MatchString(in.RequestID) || in.Prompt == "" || utf8.RuneCountInString(in.Prompt) > 4000 || len(in.SelectedIDs) > 50 {
		aiBad(c)
		return
	}
	ctx := c.Request.Context()
	sid := c.Param("uid")
	v, e := h.history.Get(ctx, sid, owner)
	if e != nil {
		aiFail(c, e)
		return
	}
	b, _ := json.Marshal(in)
	sum := sha256.Sum256(b)
	digest := hex.EncodeToString(sum[:])
	old, e := h.history.Turn(ctx, sid, owner, in.RequestID)
	if e == nil {
		if old.Digest != digest {
			aiFail(c, store.ErrConflict)
			return
		}
		aiOK(c, viewTurn(old))
		return
	}
	if !errors.Is(e, sql.ErrNoRows) {
		aiFail(c, e)
		return
	}
	if in.ExpectedVersion != v.Version {
		aiFail(c, store.ErrConflict)
		return
	}
	cfg, e := h.ai.Configuration(ctx)
	if e != nil {
		aiFail(c, e)
		return
	}
	if !cfg.Enabled {
		aiFail(c, apperr.New(apperr.CodeAIDisabled, ""))
		return
	}
	var nodes []ai.EditNode
	if v.Kind == "edit" {
		var m *domain.Map
		m, nodes, e = h.canvas(ctx, v)
		if e != nil {
			aiFail(c, e)
			return
		}
		if in.ExpectedMapVersion != m.Version {
			aiFail(c, store.ErrConflict)
			return
		}
		if in.Context != nil {
			if !checkLocalCanvas(in.Context, v.SheetID) || (len(in.SelectedIDs) > 0 && !slices.Equal(in.SelectedIDs, in.Context.SelectedIDs)) {
				aiBad(c)
				return
			}
			nodes = in.Context.Nodes
			in.SelectedIDs = in.Context.SelectedIDs
		}
		for _, uid := range in.SelectedIDs {
			if !slices.ContainsFunc(nodes, func(n ai.EditNode) bool { return n.ID == uid }) {
				aiBad(c)
				return
			}
		}
	} else if in.ExpectedMapVersion != 0 || len(in.SelectedIDs) > 0 || in.Context != nil || in.AllowEdits != nil {
		aiBad(c)
		return
	}
	history, e := h.history.History(ctx, sid, owner, math.MaxInt64, 6)
	if e != nil {
		aiFail(c, e)
		return
	}
	turn, fresh, e := h.history.Reserve(ctx, v, in.ExpectedVersion, store.Turn{RequestID: in.RequestID, Digest: digest, Prompt: in.Prompt, MapVersion: in.ExpectedMapVersion, Model: cfg.Model})
	if e != nil {
		aiFail(c, e)
		return
	}
	if !fresh {
		aiOK(c, viewTurn(turn))
		return
	}
	ctx, stop := context.WithTimeout(ctx, 110*time.Second)
	defer stop()
	var result any
	turn.Status = "ready"
	if v.Kind == "edit" {
		var messages []ai.ChatMessage
		for i := len(history) - 1; i >= 0; i-- {
			prev := history[i]
			if prev.Status == "running" || prev.Status == "failed" || prev.Status == "cancelled" {
				continue
			}
			messages = append(messages, ai.ChatMessage{Role: "user", Content: prev.Prompt})
			var oldReply struct {
				Reply string `json:"reply"`
			}
			if json.Unmarshal(prev.Payload, &oldReply) == nil && oldReply.Reply != "" {
				messages = append(messages, ai.ChatMessage{Role: "assistant", Content: oldReply.Reply})
			}
			if prev.Status == "applied" {
				messages = append(messages, ai.ChatMessage{Role: "assistant", Content: "Prior suggested changes were applied by the client. The supplied canvas is the current truth."})
			}
		}
		messages = append(messages, ai.ChatMessage{Role: "user", Content: in.Prompt})
		var p ai.EditPlan
		p, e = h.ai.Edit(ctx, cfg, nodes, in.SelectedIDs, messages, in.AllowEdits == nil || *in.AllowEdits)
		result = p
		if e == nil && in.Context != nil && in.Context.Truncated &&
			slices.ContainsFunc(p.Operations, func(op ai.EditStep) bool { return op.Op == "delete" || op.Op == "move" }) {
			e = apperr.New(apperr.CodeAIOutputInvalid, "")
		}
		if e == nil {
			var latest *domain.Map
			latest, e = h.maps.GetByUID(ctx, v.MapUID, owner)
			if e == nil && (latest.IsTrashed() || latest.Version != turn.MapVersion) {
				e = store.ErrConflict
			}
			if slices.ContainsFunc(p.Operations, func(x ai.EditStep) bool { return x.Op == "delete" }) {
				turn.Status = "pending_confirmation"
			}
		}
	} else {
		var prior []string
		total := 0
		for i := len(history) - 1; i >= 0; i-- {
			if history[i].Status == "failed" || history[i].Status == "cancelled" || history[i].Status == "running" {
				continue
			}
			total += len(history[i].Prompt)
			if total > 20000 {
				break
			}
			prior = append(prior, history[i].Prompt)
		}
		sources := []ai.Source{}
		if len(prior) > 0 {
			sources = append(sources, ai.Source{Name: "Earlier user instructions", Text: strings.Join(prior, "\n")})
		}
		for _, p := range history {
			if (p.Status == "ready" || p.Status == "applied") && len(p.Payload) <= 24000 && json.Valid(p.Payload) {
				sources = append(sources, ai.Source{Name: "Previous generated outline", Text: string(p.Payload)})
				break
			}
		}
		result, e = h.ai.Generate(ctx, ai.GenerateInput{Prompt: in.Prompt, Sources: sources})
	}
	if e == nil {
		turn.Payload, _ = json.Marshal(result)
	} else {
		turn.Status = "failed"
		if ctx.Err() != nil {
			turn.Status = "cancelled"
		}
	}
	persist, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	saved, err := h.history.Complete(persist, sid, owner, turn)
	if err != nil {
		aiFail(c, err)
		return
	}
	if !saved {
		aiFail(c, store.ErrConflict)
		return
	}
	if e != nil {
		aiFail(c, e)
		return
	}
	aiOK(c, viewTurn(turn))
}

func (h *AISessionHandler) Resolve(c *gin.Context) {
	owner, ok := ownerID(c)
	if !ok {
		return
	}
	var in struct {
		Status string `json:"status"`
	}
	if !decodeAIRequest(c, &in, 512) {
		return
	}
	if in.Status != "applied" && in.Status != "cancelled" {
		aiBad(c)
		return
	}
	ctx := c.Request.Context()
	sid, reqID := c.Param("uid"), c.Param("requestId")
	if !aiUID.MatchString(reqID) {
		aiBad(c)
		return
	}
	v, e := h.history.Resolve(ctx, sid, owner, reqID, in.Status)
	if e != nil {
		aiFail(c, e)
		return
	}
	aiOK(c, viewTurn(v))
}

func (h *AISessionHandler) Archive(ctx context.Context, owner int64, in ai.GenerateInput, root *ai.Node) {
	title := []rune(root.Title)
	if len(title) > 200 {
		title = title[:200]
	}
	prompt := []rune(in.Prompt)
	if len(prompt) > 4000 {
		prompt = prompt[:4000]
	}
	cfg, _ := h.ai.Configuration(ctx)
	v, e := h.history.Create(ctx, store.Session{UID: id.Random(), Owner: owner, Kind: "create", Title: string(title)})
	if e != nil {
		return
	}
	t, fresh, e := h.history.Reserve(ctx, v, 0, store.Turn{RequestID: id.Random(), Prompt: string(prompt), Model: cfg.Model})
	if e != nil || !fresh {
		return
	}
	t.Payload, _ = json.Marshal(root)
	t.Status = "ready"
	_, _ = h.history.Complete(ctx, v.UID, owner, t)
}
