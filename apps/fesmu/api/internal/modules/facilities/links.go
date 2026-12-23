package facilities

import (
	"context"
	"errors"
	"net/http"

	"connectrpc.com/connect"
	api "fesmu/contract/facilities/service/serviceconnect"
	pb "fesmu/contract/fesmu/service/v1"
	rpc "fesmu/contract/fesmu/service/v1/servicev1connect"
	"gorm.io/gorm"
)

type roomLinks struct{ db *gorm.DB }

func (m *Module) WithRoomLinks(db *gorm.DB) *Module {
	m.links = &roomLinks{db}
	return m
}

func (m *Module) mountLinks(mux *http.ServeMux) []string {
	path, handler := rpc.NewRoomLinkServiceHandler(m.links)
	mux.Handle(path, m.auth.HTTPMiddleware(authorize(handler)))
	return []string{api.RoomServiceName, rpc.RoomLinkServiceName}
}

func (s *roomLinks) RoomLinkByID(ctx context.Context, req *connect.Request[pb.RoomLinkByIDRequest]) (*connect.Response[pb.RoomLinkByIDResponse], error) {
	var id string
	result := s.db.WithContext(ctx).Table("room_links").Select("room_id").Where("legacy_id = ?", req.Msg.LegacyId).Scan(&id)
	if result.Error != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("справочник ссылок недоступен"))
	}
	if result.RowsAffected == 0 {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("помещение не сопоставлено"))
	}
	return connect.NewResponse(&pb.RoomLinkByIDResponse{RoomId: id}), nil
}
