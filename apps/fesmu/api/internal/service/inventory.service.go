package service

import (
	"context"
	"errors"
	"log/slog"
	"slices"

	"connectrpc.com/connect"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/utils"
	pb "fesmu/contract/fesmu/service/v1"
)

type InventorySaver interface {
	InventoryCreate(ctx context.Context, inventory *models.Inventory) (int64, error)
	InventoryUpdate(ctx context.Context, inventory *models.Inventory, paths []string) error
	InventoryDelete(ctx context.Context, id int64) error
}

type InventoryProvider interface {
	InventoryFetch(ctx context.Context, roomID *string, unmapped bool) ([]*models.Inventory, error)
	InventoryByID(ctx context.Context, id int64) (*models.Inventory, error)
}

type InventoryRooms interface {
	InventoryRoomFetch(context.Context) ([]*pb.InventoryRoom, error)
	ValidateRoom(context.Context, string) error
}

type InventoryService struct {
	rooms     InventoryRooms
	directory InventoryDirectory
	log       *slog.Logger
	saver     InventorySaver
	provider  InventoryProvider
}

func NewInventoryService(log *slog.Logger, saver InventorySaver, provider InventoryProvider, rooms InventoryRooms, directory InventoryDirectory) *InventoryService {
	return &InventoryService{log: log, saver: saver, provider: provider, rooms: rooms, directory: directory}
}

func (s *InventoryService) InventoryRoomFetch(ctx context.Context) ([]*pb.InventoryRoom, error) {
	return s.rooms.InventoryRoomFetch(ctx)
}

func (s *InventoryService) InventoryFetch(ctx context.Context, roomID *string, unmapped bool) ([]*models.Inventory, error) {
	const op = "Inventory.InventoryFetch"
	log := s.log.With(slog.String("op", op))

	list, err := s.provider.InventoryFetch(ctx, roomID, unmapped)
	if err != nil {
		log.Error(utils.MSGFetchError("inventory", err))
		return nil, err
	}

	s.fillResponsibleNames(ctx, list)
	log.Info(utils.MSGFetchSuccess("inventory", len(list)))
	return list, nil
}

func (s *InventoryService) InventoryByID(ctx context.Context, id int64) (*models.Inventory, error) {
	const op = "Inventory.InventoryByID"
	log := s.log.With(slog.String("op", op), slog.Int64("inventory_id", id))

	item, err := s.provider.InventoryByID(ctx, id)
	if err != nil {
		if errors.Is(err, models.ErrInventoryNotFound) {
			log.Warn(utils.MSGNotFoundError("inventory", id))
			return nil, err
		}
		log.Error(utils.MSGDBFetchByIDError("inventory", id, err))
		return nil, err
	}

	s.fillResponsibleNames(ctx, []*models.Inventory{item})
	return item, nil
}

func (s *InventoryService) InventoryCreate(ctx context.Context, params models.InventoryCreateParams) (int64, error) {
	const op = "Inventory.InventoryCreate"
	log := s.log.With(slog.String("op", op))

	inventory, err := models.NewInventory(params)
	if err != nil {
		log.Error(utils.MSGValidateFailed("inventory", err))
		return 0, err
	}

	if inventory.RoomID == nil {
		return 0, connect.NewError(connect.CodeInvalidArgument, errors.New("выберите помещение"))
	}
	if err := s.rooms.ValidateRoom(ctx, *inventory.RoomID); err != nil {
		return 0, err
	}

	if err := s.validateResponsible(ctx, inventory.ResponsibleUserID); err != nil {
		return 0, err
	}

	id, err := s.saver.InventoryCreate(ctx, inventory)
	if err != nil {
		log.Error(utils.MSGCreateError("inventory", err))
		return 0, err
	}

	log.Info(utils.MSGCreateSuccess("inventory", id))
	return id, nil
}

func (s *InventoryService) InventoryUpdate(ctx context.Context, id int64, params models.InventoryCreateParams, paths []string) error {
	const op = "Inventory.InventoryUpdate"
	log := s.log.With(slog.String("op", op), slog.Int64("inventory_id", id))

	current, err := s.provider.InventoryByID(ctx, id)
	if err != nil {
		if errors.Is(err, models.ErrInventoryNotFound) {
			log.Warn(utils.MSGNotFoundError("inventory", id))
			return err
		}
		log.Error(utils.MSGDBFetchByIDError("inventory", id, err))
		return err
	}

	if len(paths) > 0 {
		if !slices.Contains(paths, "title") {
			params.Title = current.Title
		}
		if !slices.Contains(paths, "inventory_number") {
			params.InventoryNumber = current.InventoryNumber
		}
	}
	inventory, err := models.NewInventory(params)
	if err != nil {
		log.Error(utils.MSGValidateFailed("inventory", err))
		return err
	}
	inventory.ID = id
	if inventory.RoomID != nil {
		if err := s.rooms.ValidateRoom(ctx, *inventory.RoomID); err != nil {
			return err
		}
	}

	if len(paths) == 0 || slices.Contains(paths, "responsible_user_id") {
		if err := s.validateResponsible(ctx, inventory.ResponsibleUserID); err != nil {
			return err
		}
	}

	if err := s.saver.InventoryUpdate(ctx, inventory, paths); err != nil {
		log.Error(utils.MSGDBUpdateError("inventory", id, err))
		return err
	}

	log.Info(utils.MSGUpdateSuccess("inventory", id))
	return nil
}

func (s *InventoryService) InventoryDelete(ctx context.Context, id int64) error {
	const op = "Inventory.InventoryDelete"
	log := s.log.With(slog.String("op", op), slog.Int64("inventory_id", id))

	if err := s.saver.InventoryDelete(ctx, id); err != nil {
		if errors.Is(err, models.ErrInventoryNotFound) {
			log.Warn(utils.MSGNotFoundError("inventory", id))
			return err
		}
		log.Error(utils.MSGDBDeleteError("inventory", id, err))
		return err
	}

	log.Info(utils.MSGDeleteSuccess("inventory", id))
	return nil
}
