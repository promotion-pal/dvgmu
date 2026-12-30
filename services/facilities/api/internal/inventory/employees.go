package inventory

import (
	"context"
	"errors"
	"math"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/service/v1"
	mdm "fesmu/contract/mdm/service"
)

type EmployeeDirectoryClient interface {
	EmployeeDirectoryFetch(context.Context, *connect.Request[mdm.EmployeeDirectoryFetchRequest]) (*connect.Response[mdm.EmployeeDirectoryFetchResponse], error)
}

type employeeEntry struct {
	userID int64
	name   string
}

type InventoryDirectory struct {
	client EmployeeDirectoryClient
	mu     sync.Mutex
	items  []employeeEntry
	loaded time.Time
}

func NewInventoryDirectory(client EmployeeDirectoryClient) *InventoryDirectory {
	return &InventoryDirectory{client: client}
}

func (d *InventoryDirectory) employees(ctx context.Context) ([]employeeEntry, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if time.Since(d.loaded) < time.Minute && d.items != nil {
		return d.items, nil
	}
	if d.client == nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("справочник сотрудников недоступен"))
	}

	items := make([]employeeEntry, 0)
	var after int64
	for {
		request := connect.NewRequest(&mdm.EmployeeDirectoryFetchRequest{AfterUserId: after, Limit: 200})
		response, err := d.client.EmployeeDirectoryFetch(ctx, request)
		if err != nil || response == nil || len(response.Msg.GetEmployees()) > 200 {
			return nil, connect.NewError(connect.CodeUnavailable, errors.New("справочник сотрудников недоступен"))
		}
		for _, employee := range response.Msg.GetEmployees() {
			if employee == nil || employee.GetUserId() <= after || strings.TrimSpace(employee.GetFullName()) == "" {
				return nil, connect.NewError(connect.CodeUnavailable, errors.New("справочник сотрудников недоступен"))
			}
			items = append(items, employeeEntry{userID: employee.GetUserId(), name: employee.GetFullName()})
		}
		next := response.Msg.GetNextAfterUserId()
		if next == 0 {
			break
		}
		if next <= after || len(response.Msg.GetEmployees()) == 0 || next != response.Msg.GetEmployees()[len(response.Msg.GetEmployees())-1].GetUserId() {
			return nil, connect.NewError(connect.CodeUnavailable, errors.New("справочник сотрудников недоступен"))
		}
		after = next
	}
	d.items = items
	d.loaded = time.Now()
	return d.items, nil
}

func (s *InventoryService) InventoryEmployeeSearch(ctx context.Context, query string, offset int32) (*pb.InventoryEmployeeSearchResponse, error) {
	const pageSize = 50
	if offset < 0 || int64(offset) > math.MaxInt32-pageSize || utf8.RuneCountInString(query) > 100 || strings.ContainsRune(query, 0) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("некорректные параметры поиска сотрудника"))
	}
	items, err := s.directory.employees(ctx)
	if err != nil {
		return nil, err
	}
	needle := strings.ToLower(strings.Join(strings.Fields(query), " "))
	matches := make([]employeeEntry, 0)
	for _, employee := range items {
		if needle == "" || strings.Contains(strings.ToLower(employee.name), needle) {
			matches = append(matches, employee)
		}
	}
	start := min(int(offset), len(matches))
	end := min(start+pageSize, len(matches))
	response := &pb.InventoryEmployeeSearchResponse{}
	for _, employee := range matches[start:end] {
		response.Employees = append(response.Employees, &pb.InventoryEmployee{UserId: employee.userID, FullName: employee.name})
	}
	if end < len(matches) {
		response.NextOffset = int32(end)
	}
	return response, nil
}

func (s *InventoryService) validateResponsible(ctx context.Context, id int64) error {
	if id == 0 {
		return nil
	}
	if id < 0 {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("ответственный не найден в справочнике сотрудников"))
	}
	items, err := s.directory.employees(ctx)
	if err != nil {
		return err
	}
	if index := slices.IndexFunc(items, func(item employeeEntry) bool { return item.userID == id }); index >= 0 {
		return nil
	}
	return connect.NewError(connect.CodeInvalidArgument, errors.New("ответственный не найден в справочнике сотрудников"))
}

func (s *InventoryService) fillResponsibleNames(ctx context.Context, items []*Inventory) {
	directory, err := s.directory.employees(ctx)
	if err != nil {
		s.log.Warn("inventory employee directory unavailable")
		return
	}
	names := make(map[int64]string, len(directory))
	for _, employee := range directory {
		names[employee.userID] = employee.name
	}
	for _, item := range items {
		item.ResponsibleFullName = names[item.ResponsibleUserID]
	}
}
