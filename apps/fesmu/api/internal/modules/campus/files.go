package campus

import (
	"context"
	"embed"
	"errors"
	"net/http"

	"connectrpc.com/connect"

	"dvgmu/api/internal/modules/campus/identity"
	"dvgmu/api/internal/modules/campus/test/domain/models"
	fe "fesmu/contract/fesmu/campus/file/entity"
	en "fesmu/contract/fesmu/campus/file/enum"
	p "fesmu/contract/fesmu/campus/portal"
)

//go:embed *.docx
var templates embed.FS

func (m *Module) save(ctx context.Context, id int64, title, mime string, kind en.DocumentType, b []byte) (*fe.File, error) {
	actor, err := identity.ID(ctx)
	if err != nil || actor != id {
		return nil, denied
	}
	f := &fe.File{UserId: id, FileName: title, FileSize: int64(len(b)), MimeType: mime, Type: kind}
	err = m.db.WithContext(ctx).Raw("INSERT INTO campus_files(owner_id,mime,content) VALUES (?,?,?) RETURNING id", id, mime, b).Row().Scan(&f.Id)
	return f, err
}

func (m *Module) GenerateTemplateDocument(ctx context.Context, id int64, kind en.DocumentType, fields map[string]string, tables map[string][][]string) (*fe.File, error) {
	path, title, err := templateName(int32(kind))
	if err != nil {
		return nil, err
	}
	data, err := templates.ReadFile(path)
	if err != nil {
		return nil, err
	}
	b, err := renderDOCXWithTables(data, fields, tables)
	if err != nil {
		return nil, err
	}
	return m.save(ctx, id, title, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind, b)
}

func (m *Module) SaveTestImage(ctx context.Context, id int64, title string, b []byte) (*fe.File, error) {
	mime := http.DetectContentType(b)
	if len(b) > 10<<20 || mime != "image/jpeg" && mime != "image/png" && mime != "image/webp" {
		return nil, errors.New("недопустимый формат или размер изображения")
	}
	return m.save(ctx, id, safeName(title), mime, en.DocumentType_DOCUMENT_TYPE_TEST_IMAGE, b)
}

func (m *Module) FetchTestImages(ctx context.Context, ids []int64) ([]models.TestImage, error) {
	var out []models.TestImage
	err := m.db.WithContext(ctx).Raw("SELECT id AS file_id, owner_id AS owner_user_id, mime, content FROM campus_files WHERE id IN ? AND mime LIKE 'image/%'", ids).Scan(&out).Error
	return out, err
}

func (m *Module) Download(ctx context.Context, r *connect.Request[p.DownloadRequest]) (*connect.Response[p.DownloadResponse], error) {
	id, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	var b []byte
	if err = m.db.WithContext(ctx).Raw("SELECT content FROM campus_files WHERE id=? AND owner_id=?", r.Msg.Id, id).Row().Scan(&b); err != nil {
		return nil, denied
	}
	return connect.NewResponse(&p.DownloadResponse{Content: b}), nil
}
