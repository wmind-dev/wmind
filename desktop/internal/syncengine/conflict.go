package syncengine

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/woliubang256/wmind/backend/desktop/internal/cloud"
	"github.com/woliubang256/wmind/backend/desktop/internal/syncstate"
	"github.com/woliubang256/wmind/backend/internal/domain"
)

var (
	ErrDifferentServer = errors.New("syncengine: map belongs to another server")
	ErrConflictChanged = errors.New("syncengine: conflict has changed")
)

// ConflictPreview 只向界面发送元信息。Token 标识用户实际看到的这对版本，
// 不作为凭证；确认时仍需重查账号、同步状态、双端版本和内容。
type ConflictPreview struct {
	Local  ConflictSide `json:"local"`
	Remote ConflictSide `json:"remote"`
	Token  string       `json:"token"`
}

type ConflictSide struct {
	Title     string `json:"title"`
	Version   int    `json:"version"`
	NodeCount int    `json:"nodeCount"`
	UpdatedAt string `json:"updatedAt"`
}

type conflictPair struct {
	remote  Remote
	record  *syncstate.Record
	local   *domain.Map
	current *cloud.Map
	preview ConflictPreview
}

// readConflict 由调用方持有 operations；预览期间不跨请求持锁。
func (e *Engine) readConflict(ctx context.Context, uid string) (*conflictPair, error) {
	e.mu.Lock()
	remote, server := e.remote, e.serverURL
	e.mu.Unlock()
	if remote == nil {
		return nil, ErrNotConnected
	}
	record, err := e.store.Get(ctx, uid)
	if err != nil {
		return nil, err
	}
	if record.State != syncstate.StateConflict || record.Deleted || record.RemoteUID == "" {
		return nil, ErrConflictChanged
	}
	if record.RemoteURL != server {
		return nil, ErrDifferentServer
	}
	local, err := e.local.GetByUID(ctx, uid, e.ownerID)
	if err != nil {
		return nil, err
	}
	current, err := remote.GetMap(ctx, record.RemoteUID)
	if err != nil {
		return nil, err
	}
	if !validCloudMap(current, record.RemoteUID) || !json.Valid(current.Document) || current.Document[0] != '{' {
		return nil, cloud.ErrUnavailable
	}
	preview := ConflictPreview{
		Local:  ConflictSide{local.Title, local.Version, local.NodeCount, local.UpdatedAt.UTC().Format(time.RFC3339Nano)},
		Remote: ConflictSide{current.Title, current.Version, current.NodeCount, current.UpdatedAt},
	}
	owner := ""
	if client, ok := remote.(*cloud.Client); ok {
		owner = client.Session().UserUID
	}
	// 单独重命名不增加版本号；只校验两个整数不足以保护刚刚改过的标题。
	identity, err := json.Marshal([]any{server, owner, uid, current.UID, preview, hashBytes(local.Document), hashBytes(current.Document)})
	if err != nil {
		return nil, err
	}
	preview.Token = domain.RawMapDocumentHash(identity)
	return &conflictPair{remote, record, local, current, preview}, nil
}

func (e *Engine) PreviewConflict(ctx context.Context, uid string) (*ConflictPreview, error) {
	e.operations.Lock()
	defer e.operations.Unlock()
	pair, err := e.readConflict(ctx, uid)
	if err != nil {
		return nil, err
	}
	return &pair.preview, nil
}

// ResolveConflict 另存时由界面先复制到本机，复制成功后才采用云端版本。
func (e *Engine) ResolveConflict(ctx context.Context, uid string, keepLocal bool, token string) error {
	e.operations.Lock()
	defer e.operations.Unlock()
	pair, err := e.readConflict(ctx, uid)
	if err != nil {
		return err
	}
	if pair.preview.Token != token {
		return ErrConflictChanged
	}
	if keepLocal {
		document, err := e.transferImages(ctx, pair.remote, pair.local.Document, true)
		if err != nil {
			return err
		}
		saved, err := pair.remote.Save(ctx, pair.current.UID, pair.current.Version, pair.local.Title, document)
		if err != nil {
			return err
		}
		return e.recordSynced(ctx, pair.record, saved, pair.local.Document)
	}
	updated, err := e.savePulledMap(ctx, pair.remote, pair.current, pair.local, e.now())
	if errors.Is(err, domain.ErrVersionConflict) {
		return ErrConflictChanged
	}
	if err != nil {
		return err
	}
	return e.recordSynced(ctx, pair.record, pair.current, updated.Document)
}
