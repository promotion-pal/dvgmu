package service

import (
	"context"
	"log/slog"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"dvgmu/api/internal/domain/models"
	mdm "fesmu/contract/mdm/service"
)

type inventoryDirectoryFunc func(*mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse

func (f inventoryDirectoryFunc) Fetch(_ context.Context, q *mdm.UserDirectoryFetchRequest) (*mdm.UserDirectoryFetchResponse, error) {
	return f(q), nil
}

func TestInventoryEmployeeSearch(t *testing.T) {
	s := &InventoryService{directory: inventoryDirectoryFunc(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		if q.ProfileKind != "employee" || q.Role != 0 || q.UserStatus != 0 || q.Query != "Имя" || q.Offset != 50 || q.Limit != 50 {
			t.Fatal("incorrect directory query", q)
		}
		page := &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind, NextOffset: 100}
		for id := int64(51); id <= 100; id++ {
			page.Users = append(page.Users, &mdm.UserDirectoryEntry{
				UserId: id, FullName: "Имя", Employees: []*mdm.UserDirectoryEmployee{{}}, Students: []*mdm.UserDirectoryStudent{{}},
			})
		}
		return page
	})}
	page, err := s.InventoryEmployeeSearch(t.Context(), "Имя", 50)
	if err != nil || len(page.Employees) != 50 || page.NextOffset != 100 || page.Employees[49].UserId != 100 || page.Employees[49].FullName != "Имя" {
		t.Fatal(page, err)
	}
	if _, err := s.InventoryEmployeeSearch(t.Context(), "", -1); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("negative offset", err)
	}
	if _, err := s.InventoryEmployeeSearch(t.Context(), strings.Repeat("я", 101), 0); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("oversized search", err)
	}
}

func TestInventoryResponsibleRequiresExactEmployee(t *testing.T) {
	entry := &mdm.UserDirectoryEntry{UserId: 10, Employees: []*mdm.UserDirectoryEmployee{{}}}
	for _, page := range []*mdm.UserDirectoryFetchResponse{
		{Users: []*mdm.UserDirectoryEntry{entry}},
		{ProfileKind: "employee", Users: []*mdm.UserDirectoryEntry{{Employees: entry.Employees}}},
		{ProfileKind: "employee", Users: []*mdm.UserDirectoryEntry{{UserId: 10, Students: []*mdm.UserDirectoryStudent{{}}}}},
		{ProfileKind: "employee", Users: []*mdm.UserDirectoryEntry{{UserId: 11, Employees: entry.Employees}}},
	} {
		s := &InventoryService{directory: inventoryDirectoryFunc(func(*mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse { return page })}
		if err := s.validateResponsible(t.Context(), 10); connect.CodeOf(err) != connect.CodeUnavailable {
			t.Fatal("accepted incompatible directory response", page, err)
		}
	}
}

func TestInventoryResponsibleNamesBatch(t *testing.T) {
	items := []*models.Inventory{{ResponsibleUserID: 1}, {}}
	for id := int64(1); id <= 201; id++ {
		items = append(items, &models.Inventory{ResponsibleUserID: id})
	}
	calls := 0
	s := &InventoryService{log: slog.Default(), directory: inventoryDirectoryFunc(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		calls++
		if len(q.UserIds) > 200 || len(q.UserIds) != int(q.Limit) {
			t.Fatal("unbounded directory lookup", q)
		}
		page := &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind}
		for _, id := range q.UserIds {
			page.Users = append(page.Users, &mdm.UserDirectoryEntry{UserId: id, FullName: "Имя", Employees: []*mdm.UserDirectoryEmployee{{}}})
		}
		return page
	})}
	s.fillResponsibleNames(t.Context(), items)
	if calls != 2 || items[0].ResponsibleFullName != "Имя" || items[1].ResponsibleFullName != "" || items[202].ResponsibleFullName != "Имя" {
		t.Fatal("failed to populate batched names", calls)
	}
}
