package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/modules/campus/control/domain/models"
	"dvgmu/api/internal/modules/campus/control/service"
	entity "fesmu/contract/fesmu/campus/control/entity"
	servicepb "fesmu/contract/fesmu/campus/control/service"
)

type ContentController struct {
	service *service.ContentService
}

func NewContentController(contentService *service.ContentService) *ContentController {
	return &ContentController{service: contentService}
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
	if err := c.authorize(ctx); err != nil {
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
	if err := c.authorize(ctx); err != nil {
		return nil, err
	}
	entry, err := c.service.Save(ctx, models.ContentEntry{ID: req.Msg.GetId(), Collection: req.Msg.GetCollection(), Slug: req.Msg.GetSlug(), Title: req.Msg.GetTitle(), DataJSON: req.Msg.GetDataJson(), SortOrder: int(req.Msg.GetSortOrder())})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, mapError(err)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	return connect.NewResponse(&servicepb.ContentSaveResponse{Entry: toProto(entry)}), nil
}

func (c *ContentController) ContentPublish(ctx context.Context, req *connect.Request[servicepb.ContentPublishRequest]) (*connect.Response[servicepb.ContentPublishResponse], error) {
	if err := c.authorize(ctx); err != nil {
		return nil, err
	}
	entry, err := c.service.Publish(ctx, req.Msg.GetId(), req.Msg.GetPublished())
	if err != nil {
		return nil, mapError(err)
	}
	return connect.NewResponse(&servicepb.ContentPublishResponse{Entry: toProto(entry)}), nil
}

func (c *ContentController) ContentDelete(ctx context.Context, req *connect.Request[servicepb.ContentDeleteRequest]) (*connect.Response[servicepb.ContentDeleteResponse], error) {
	if err := c.authorize(ctx); err != nil {
		return nil, err
	}
	if err := c.service.Delete(ctx, req.Msg.GetId()); err != nil {
		return nil, mapError(err)
	}
	return connect.NewResponse(&servicepb.ContentDeleteResponse{}), nil
}

func (c *ContentController) authorize(ctx context.Context) error {
	if u, ok := auth.UserFromContext(ctx); ok && u.HasPermission("clinic.content_manage") {
		return nil
	}
	return connect.NewError(connect.CodePermissionDenied, errors.New("нет доступа к управлению контентом"))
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
