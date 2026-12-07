package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/control/internal/domain/models"
	"dvgmu/control/internal/service"
	entity "fesmu/contract/control/entity"
	servicepb "fesmu/contract/control/service"
	"gorm.io/gorm"
)

const managePermission = "USER_PERMISSION_CLINIC_CONTENT_MANAGE"

type ContentController struct {
	service      *service.ContentService
	sharedSecret string
}

func NewContentController(contentService *service.ContentService, sharedSecret string) *ContentController {
	return &ContentController{service: contentService, sharedSecret: sharedSecret}
}

func (c *ContentController) PublicContentList(ctx context.Context, req *connect.Request[servicepb.PublicContentListRequest]) (*connect.Response[servicepb.PublicContentListResponse], error) {
	entries, err := c.service.List(ctx, req.Msg.GetCollection(), true)
	if err != nil {
		return nil, internalError(err)
	}
	response := &servicepb.PublicContentListResponse{Entries: make([]*entity.ContentEntry, 0, len(entries))}
	for i := range entries {
		response.Entries = append(response.Entries, toProto(&entries[i]))
	}
	return connect.NewResponse(response), nil
}

func (c *ContentController) PublicContentFetchBySlug(ctx context.Context, req *connect.Request[servicepb.PublicContentFetchBySlugRequest]) (*connect.Response[servicepb.PublicContentFetchBySlugResponse], error) {
	entry, err := c.service.FetchPublished(ctx, req.Msg.GetCollection(), req.Msg.GetSlug())
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, err)
	}
	if err != nil {
		return nil, internalError(err)
	}
	return connect.NewResponse(&servicepb.PublicContentFetchBySlugResponse{Entry: toProto(entry)}), nil
}

func (c *ContentController) ContentList(ctx context.Context, req *connect.Request[servicepb.ContentListRequest]) (*connect.Response[servicepb.ContentListResponse], error) {
	if err := c.authorize(req.Header()); err != nil {
		return nil, err
	}
	entries, err := c.service.List(ctx, req.Msg.GetCollection(), false)
	if err != nil {
		return nil, internalError(err)
	}
	response := &servicepb.ContentListResponse{Entries: make([]*entity.ContentEntry, 0, len(entries))}
	for i := range entries {
		response.Entries = append(response.Entries, toProto(&entries[i]))
	}
	return connect.NewResponse(response), nil
}

func (c *ContentController) ContentSave(ctx context.Context, req *connect.Request[servicepb.ContentSaveRequest]) (*connect.Response[servicepb.ContentSaveResponse], error) {
	if err := c.authorize(req.Header()); err != nil {
		return nil, err
	}
	entry, err := c.service.Save(ctx, models.ContentEntry{ID: req.Msg.GetId(), Collection: req.Msg.GetCollection(), Slug: req.Msg.GetSlug(), Title: req.Msg.GetTitle(), DataJSON: req.Msg.GetDataJson(), SortOrder: int(req.Msg.GetSortOrder())})
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	return connect.NewResponse(&servicepb.ContentSaveResponse{Entry: toProto(entry)}), nil
}

func (c *ContentController) ContentPublish(ctx context.Context, req *connect.Request[servicepb.ContentPublishRequest]) (*connect.Response[servicepb.ContentPublishResponse], error) {
	if err := c.authorize(req.Header()); err != nil {
		return nil, err
	}
	entry, err := c.service.Publish(ctx, req.Msg.GetId(), req.Msg.GetPublished())
	if err != nil {
		return nil, mapError(err)
	}
	return connect.NewResponse(&servicepb.ContentPublishResponse{Entry: toProto(entry)}), nil
}

func (c *ContentController) ContentDelete(ctx context.Context, req *connect.Request[servicepb.ContentDeleteRequest]) (*connect.Response[servicepb.ContentDeleteResponse], error) {
	if err := c.authorize(req.Header()); err != nil {
		return nil, err
	}
	if err := c.service.Delete(ctx, req.Msg.GetId()); err != nil {
		return nil, mapError(err)
	}
	return connect.NewResponse(&servicepb.ContentDeleteResponse{}), nil
}

func (c *ContentController) authorize(header http.Header) error {
	if c.sharedSecret == "" || subtle.ConstantTimeCompare([]byte(header.Get("X-Gateway-Secret")), []byte(c.sharedSecret)) != 1 {
		return connect.NewError(connect.CodeUnauthenticated, errors.New("trusted gateway identity required"))
	}
	userID, err := strconv.ParseInt(header.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || userID <= 0 {
		return connect.NewError(connect.CodeUnauthenticated, errors.New("authenticated user required"))
	}
	for _, permission := range strings.Split(header.Get("X-Authenticated-Permissions"), ",") {
		if strings.TrimSpace(permission) == managePermission {
			return nil
		}
	}
	return connect.NewError(connect.CodePermissionDenied, errors.New("clinic content management permission required"))
}

func toProto(entry *models.ContentEntry) *entity.ContentEntry {
	result := &entity.ContentEntry{Id: entry.ID, Collection: entry.Collection, Slug: entry.Slug, Title: entry.Title, DataJson: entry.DataJSON, SortOrder: int32(entry.SortOrder), CreatedAt: entry.CreatedAt.Unix(), UpdatedAt: entry.UpdatedAt.Unix()}
	if entry.Status == "published" {
		result.Status = entity.ContentStatus_CONTENT_STATUS_PUBLISHED
	} else {
		result.Status = entity.ContentStatus_CONTENT_STATUS_DRAFT
	}
	if entry.PublishedAt != nil {
		result.PublishedAt = entry.PublishedAt.Unix()
	}
	return result
}

func mapError(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return connect.NewError(connect.CodeNotFound, err)
	}
	return connect.NewError(connect.CodeInternal, err)
}

func internalError(err error) error { return connect.NewError(connect.CodeInternal, err) }
