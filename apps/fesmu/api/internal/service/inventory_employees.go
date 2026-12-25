package service

import (
	"context"
	"errors"
	"math"
	"slices"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"

	"dvgmu/api/internal/domain/models"
	pb "fesmu/contract/fesmu/service/v1"
	mdm "fesmu/contract/mdm/service"
)

type InventoryDirectory interface {
	Fetch(context.Context, *mdm.UserDirectoryFetchRequest) (*mdm.UserDirectoryFetchResponse, error)
}

func (s *InventoryService) InventoryEmployeeSearch(ctx context.Context, query string, offset int32) (*pb.InventoryEmployeeSearchResponse, error) {
	const pageSize = 50
	if offset < 0 || offset > math.MaxInt32-pageSize || utf8.RuneCountInString(query) > 100 || strings.ContainsRune(query, 0) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("некорректные параметры поиска сотрудника"))
	}
	return s.employeePage(ctx, &mdm.UserDirectoryFetchRequest{Query: query, Offset: offset, Limit: pageSize})
}

func (s *InventoryService) employeePage(ctx context.Context, q *mdm.UserDirectoryFetchRequest) (*pb.InventoryEmployeeSearchResponse, error) {
	q.ProfileKind = "employee"
	page, err := s.directory.Fetch(ctx, q)
	unavailable := connect.NewError(connect.CodeUnavailable, errors.New("справочник сотрудников недоступен"))
	if err != nil || page.GetProfileKind() != q.ProfileKind || len(page.Users) > int(q.Limit) {
		return nil, unavailable
	}
	if page.NextOffset != 0 && (page.NextOffset <= q.Offset || page.NextOffset != q.Offset+int32(len(page.Users))) {
		return nil, unavailable
	}
	out := &pb.InventoryEmployeeSearchResponse{NextOffset: page.NextOffset}
	for _, user := range page.Users {
		if user.GetUserId() <= 0 || len(user.Employees) == 0 || (len(q.UserIds) > 0 && !slices.Contains(q.UserIds, user.UserId)) {
			return nil, unavailable
		}
		out.Employees = append(out.Employees, &pb.InventoryEmployee{UserId: user.UserId, FullName: user.FullName})
	}
	return out, nil
}

func (s *InventoryService) validateResponsible(ctx context.Context, id int64) error {
	if id == 0 {
		return nil
	}
	if id > 0 {
		page, err := s.employeePage(ctx, &mdm.UserDirectoryFetchRequest{UserIds: []int64{id}, Limit: 1})
		if err != nil {
			return err
		}
		if len(page.Employees) == 1 {
			return nil
		}
	}
	return connect.NewError(connect.CodeInvalidArgument, errors.New("ответственный не найден в справочнике сотрудников"))
}

func (s *InventoryService) fillResponsibleNames(ctx context.Context, items []*models.Inventory) {
	names := make(map[int64]string)
	var ids []int64
	for _, item := range items {
		id := item.ResponsibleUserID
		if _, seen := names[id]; !seen && id > 0 {
			names[id] = ""
			ids = append(ids, id)
		}
	}
	for batch := range slices.Chunk(ids, 200) {
		page, err := s.employeePage(ctx, &mdm.UserDirectoryFetchRequest{UserIds: batch, Limit: int32(len(batch))})
		if err != nil {
			s.log.Warn("inventory employee directory unavailable")
			break
		}
		for _, employee := range page.Employees {
			names[employee.UserId] = employee.FullName
		}
	}
	for _, item := range items {
		item.ResponsibleFullName = names[item.ResponsibleUserID]
	}
}
