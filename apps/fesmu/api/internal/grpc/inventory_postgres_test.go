package grpc

import (
	"context"
	"fmt"
	"log/slog"
	"math"
	"os"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/service"
	"dvgmu/api/internal/storage"
	pb "fesmu/contract/fesmu/service/v1"
	mdm "fesmu/contract/mdm/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

type inventoryTestDirectory struct {
	offline bool
}

func (d *inventoryTestDirectory) Fetch(_ context.Context, q *mdm.UserDirectoryFetchRequest) (*mdm.UserDirectoryFetchResponse, error) {
	if d.offline {
		return nil, connect.NewError(connect.CodeUnavailable, nil)
	}
	out := &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind}
	for _, id := range q.UserIds {
		if id == 3 || id == 4 {
			out.Users = append(out.Users, &mdm.UserDirectoryEntry{
				UserId: id, FullName: "Сотрудник", Employees: []*mdm.UserDirectoryEmployee{{}},
			})
		}
	}
	return out, nil
}

type inventoryTestRooms struct {
	offline bool
}

func (r *inventoryTestRooms) InventoryRoomFetch(context.Context) ([]*pb.InventoryRoom, error) {
	return nil, nil
}

func (r *inventoryTestRooms) ValidateRoom(_ context.Context, id string) error {
	if r.offline {
		return connect.NewError(connect.CodeUnavailable, nil)
	}
	if id != "a-205" && id != "b-205" {
		return connect.NewError(connect.CodeInvalidArgument, nil)
	}
	return nil
}

func TestInventoryPurchaseValidation(t *testing.T) {
	h := InventoryNewController(nil)
	for _, tc := range []struct {
		price float64
		date  *timestamppb.Timestamp
	}{
		{price: -1}, {price: math.NaN()}, {price: math.Inf(1)}, {date: &timestamppb.Timestamp{Nanos: -1}},
	} {
		create := &pb.InventoryCreateRequest{Title: "item", InventoryNumber: "1", RoomId: new("a-205"), PurchasePrice: &tc.price, PurchaseDate: tc.date}
		if _, err := h.InventoryCreate(t.Context(), connect.NewRequest(create)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatal("invalid purchase on create", err)
		}
		update := &pb.InventoryUpdateRequest{Id: 1, PurchasePrice: &tc.price, PurchaseDate: tc.date, UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"purchase_date", "purchase_price"}}}
		if _, err := h.InventoryUpdate(t.Context(), connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatal("invalid purchase on update", err)
		}
		if err := validatePurchase(tc.price, tc.date, []string{"room_id"}); err != nil {
			t.Fatal("validated unselected purchase fields", err)
		}
	}
}

func TestInventoryRejectsLegacyRequests(t *testing.T) {
	h := InventoryNewController(service.NewInventoryService(slog.Default(), nil, nil, &inventoryTestRooms{}, nil))
	ctx := t.Context()
	filter := &pb.InventoryFetchRequest{}
	if err := proto.Unmarshal([]byte("\x0a\x05a-205"), filter); err != nil {
		t.Fatal(err)
	}
	if _, err := h.InventoryFetch(ctx, connect.NewRequest(filter)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("ignored obsolete binary room filter", err)
	}
	for _, decode := range []func(proto.Message, byte) error{
		func(m proto.Message, tag byte) error {
			return proto.Unmarshal([]byte{tag << 3, 1}, m)
		},
		func(m proto.Message, _ byte) error {
			return protojson.Unmarshal([]byte(`{"infrastructureId":"1"}`), m)
		},
	} {
		fetch := &pb.InventoryFetchRequest{}
		if err := decode(fetch, 1); err != nil {
			t.Fatal(err)
		}
		if _, err := h.InventoryFetch(ctx, connect.NewRequest(fetch)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatal("accepted obsolete filter", err)
		}
		create := &pb.InventoryCreateRequest{}
		if err := decode(create, 7); err != nil {
			t.Fatal(err)
		}
		create.Title, create.InventoryNumber = "old", "001"
		for _, room := range []*string{nil, new("a-205")} {
			create.RoomId = room
			if _, err := h.InventoryCreate(ctx, connect.NewRequest(create)); connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatal("accepted obsolete assignment", err)
			}
		}
		update := &pb.InventoryUpdateRequest{}
		if err := decode(update, 8); err != nil {
			t.Fatal(err)
		}
		update.Id, update.Title, update.InventoryNumber = 1, "old", "001"
		if _, err := h.InventoryUpdate(ctx, connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatal("accepted obsolete update", err)
		}
	}
	create := &pb.InventoryCreateRequest{Title: "old", InventoryNumber: "001"}
	if _, err := h.InventoryCreate(ctx, connect.NewRequest(create)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("created an asset without a room", err)
	}
}

func TestInventoryPostgres(t *testing.T) {
	dsn := os.Getenv("INVENTORY_TEST_DSN")
	if dsn == "" {
		t.Skip("set INVENTORY_TEST_DSN for isolated PostgreSQL")
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	db, err := gorm.Open(postgres.Open(dsn))
	must(err)
	pool, err := db.DB()
	must(err)
	defer pool.Close()
	tx := db.Begin()
	must(tx.Error)
	defer tx.Rollback()
	schema := fmt.Sprintf("inventory_test_%d", time.Now().UnixNano())
	must(tx.Exec("CREATE SCHEMA " + schema).Error)
	must(tx.Exec("SET LOCAL search_path TO " + schema).Error)
	up := func(name string) {
		t.Helper()
		raw, err := os.ReadFile("../../migrations/infrastructure/" + name)
		must(err)
		sql, _, _ := strings.Cut(string(raw), "-- +goose Down")
		must(tx.Exec(sql).Error)
	}
	up("20260912063019_init.sql")
	must(tx.Exec(`INSERT INTO inventories (title,inventory_number,infrastructure_id,created_at)
		VALUES ('old','001',205,'2020-01-01'),('other','002',NULL,NULL)`).Error)
	must(tx.Exec(`UPDATE inventories SET title=' Old ', inventory_number='001 ', description='details',
		serial_number='SN', purchase_date='2026-03-14T00:00:00+10:00', purchase_price=123.45,
		responsible_user_id=42, status=1, type=1 WHERE id=1`).Error)
	must(tx.Exec("UPDATE inventories SET inventory_number='001' WHERE id=2").Error)
	up("20261223100000_inventory_room.sql")
	up("20261223110000_room_mapping.sql")
	must(tx.Exec("UPDATE inventories SET room_mapping_issue = 'ambiguous'").Error)

	store := storage.InventoryStorageNew(tx)
	rooms := &inventoryTestRooms{}
	directory := &inventoryTestDirectory{}
	h := InventoryNewController(service.NewInventoryService(slog.Default(), store, store, rooms, directory))
	ctx := t.Context()
	fetch := func(id *string, unmapped bool, want ...string) {
		t.Helper()
		res, err := h.InventoryFetch(ctx, connect.NewRequest(&pb.InventoryFetchRequest{RoomId: id, Unmapped: unmapped}))
		must(err)
		if len(res.Msg.List) != len(want) {
			t.Fatalf("unexpected inventory: %v", res.Msg)
		}
		for i, item := range res.Msg.List {
			if item.InventoryNumber != want[i] || id != nil && item.GetRoomId() != *id || unmapped && item.RoomId != nil {
				t.Fatalf("wrong asset or room: %v", item)
			}
		}
	}
	byID := func(id int64) *pb.InventoryByIDResponse {
		t.Helper()
		res, err := h.InventoryByID(ctx, connect.NewRequest(&pb.InventoryByIDRequest{Id: id}))
		must(err)
		return res.Msg
	}
	a, b := new("a-205"), new("b-205")
	fetch(nil, true, "001 ", "001")
	fetch(a, false)
	before := byID(1).Entity
	other := byID(2).Entity
	if before.InfrastructureId != 205 || before.RoomMappingIssue != "ambiguous" || other.InventoryNumber != "001" {
		t.Fatal("migration changed existing assets")
	}
	if before.CreatedAt == nil || before.UpdatedAt != nil || other.CreatedAt != nil || other.UpdatedAt != nil {
		t.Fatal("incorrect legacy timestamps", before, other)
	}
	for _, req := range []*pb.InventoryFetchRequest{{RoomId: new("")}, {RoomId: new(" ")}, {RoomId: a, Unmapped: true}} {
		if _, err := h.InventoryFetch(ctx, connect.NewRequest(req)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatal("invalid filter", req, err)
		}
	}
	update := &pb.InventoryUpdateRequest{Id: 1, Title: before.Title, InventoryNumber: before.InventoryNumber, RoomId: a, InfrastructureId: 999}
	if _, err = h.InventoryUpdate(ctx, connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeInvalidArgument || !proto.Equal(before, byID(1).Entity) {
		t.Fatal("mixed assignment was not rejected atomically", err)
	}
	update.InfrastructureId = 0
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	after := byID(1).Entity
	before.RoomMappingIssue = ""
	before.RoomId, before.UpdatedAt = a, after.UpdatedAt
	if !proto.Equal(before, after) {
		t.Fatal("partial assignment changed legacy fields", before, after)
	}
	for _, path := range []string{"id", "created_at", "infrastructure_id", "*", "unknown"} {
		update.UpdateMask = &fieldmaskpb.FieldMask{Paths: []string{path}}
		if _, err := h.InventoryUpdate(ctx, connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatal("accepted invalid field", path, err)
		}
	}
	update = &pb.InventoryUpdateRequest{Id: 1, RoomId: b, Title: "Old", InventoryNumber: "001", UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"room_id"}}}
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	after = byID(1).Entity
	before.RoomId, before.UpdatedAt = b, after.UpdatedAt
	if !proto.Equal(before, after) {
		t.Fatal("masked move changed legacy fields", before, after)
	}
	update.RoomId = a
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	create := &pb.InventoryCreateRequest{Title: "new", InventoryNumber: "003", RoomId: new("missing"), Description: "test", SerialNumber: "SN", PurchasePrice: new(10.0), PurchaseDate: timestamppb.Now(), ResponsibleUserId: 3, Status: 1, Type: 1}
	if _, err := h.InventoryCreate(ctx, connect.NewRequest(create)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("accepted unknown room", err)
	}
	create.RoomId = b
	create.ResponsibleUserId = 42
	if _, err := h.InventoryCreate(ctx, connect.NewRequest(create)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("accepted a non-employee", err)
	}
	create.ResponsibleUserId = 3
	res, err := h.InventoryCreate(ctx, connect.NewRequest(create))
	must(err)
	id := res.Msg.InventoryId
	if asset := byID(id).Entity; asset.ResponsibleUserId != 3 || asset.ResponsibleFullName != "Сотрудник" {
		t.Fatal("incorrect responsible employee", asset)
	}
	change := &pb.InventoryUpdateRequest{Id: id, Title: "new", InventoryNumber: "003", ResponsibleUserId: 42}
	if _, err := h.InventoryUpdate(ctx, connect.NewRequest(change)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("unmasked update accepted a non-employee", err)
	}
	change.UpdateMask = &fieldmaskpb.FieldMask{Paths: []string{"responsible_user_id"}}
	if _, err := h.InventoryUpdate(ctx, connect.NewRequest(change)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal("masked update accepted a non-employee", err)
	}
	change.ResponsibleUserId = 4
	directory.offline = true
	if _, err := h.InventoryUpdate(ctx, connect.NewRequest(change)); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatal("accepted unchecked employee", err)
	}
	if asset := byID(id).Entity; asset.ResponsibleUserId != 3 || asset.ResponsibleFullName != "" {
		t.Fatal("missing directory must preserve ID", asset)
	}
	directory.offline = false
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(change))
	must(err)
	if asset := byID(id).Entity; asset.ResponsibleUserId != 4 || asset.ResponsibleFullName != "Сотрудник" {
		t.Fatal("same-name employees confused", asset)
	}
	change.ResponsibleUserId = 3
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(change))
	must(err)
	var hasLegacy bool
	must(tx.Raw("SELECT infrastructure_id IS NOT NULL FROM inventories WHERE id = ?", id).Scan(&hasLegacy).Error)
	if hasLegacy {
		t.Fatal("new asset has a legacy ID")
	}
	fetch(nil, false, "001 ", "001", "003")
	fetch(nil, true, "001")
	fetch(a, false, "001 ")
	fetch(b, false, "003")
	fetch(new("unknown"), false)
	must(tx.SavePoint("duplicate_number").Error)
	_, err = h.InventoryCreate(ctx, connect.NewRequest(create))
	must(tx.RollbackTo("duplicate_number").Error)
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatal("duplicate inventory number", err)
	}
	rooms.offline = true
	update = &pb.InventoryUpdateRequest{Id: id, Title: "changed", InventoryNumber: "003", RoomId: a}
	if _, err := h.InventoryUpdate(ctx, connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatal("accepted unchecked move", err)
	}
	fetch(b, false, "003")
	update.RoomId = b
	if _, err := h.InventoryUpdate(ctx, connect.NewRequest(update)); connect.CodeOf(err) != connect.CodeUnavailable || byID(id).Entity.Title != create.Title {
		t.Fatal("accepted explicit room assignment without validation", err)
	}
	update.RoomId = nil
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	item := byID(id).Entity
	if item.GetRoomId() != *b || item.Title != "changed" || item.Description != "test" || item.SerialNumber != "SN" || item.PurchaseDate == nil || item.GetPurchasePrice() != 10 || item.ResponsibleUserId != 3 || item.Status != 1 || item.Type != 1 {
		t.Fatal("partial update lost attributes", item)
	}
	update.PurchasePrice = new(0.0)
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	if price := byID(id).Entity.PurchasePrice; price == nil || *price != 0 {
		t.Fatal("unmasked update ignored explicit zero purchase price")
	}
	update.PurchasePrice = nil
	update.RoomId = a
	update.UpdateMask = &fieldmaskpb.FieldMask{Paths: []string{"description", "serial_number", "purchase_price", "purchase_date", "responsible_user_id", "status", "type"}}
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	update.UpdateMask = nil
	item = byID(id).Entity
	if item.SerialNumber != "" || item.GetRoomId() != *b || item.Title != "changed" || item.Description != "" || item.PurchaseDate != nil || item.PurchasePrice != nil || item.ResponsibleUserId != 0 || item.Status != 0 || item.Type != 0 {
		t.Fatal("lost room or failed to clear fields", item)
	}
	rooms.offline = false
	update.RoomId = a
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	fetch(a, false, "001 ", "003")
	fetch(b, false)
	_, err = h.InventoryDelete(ctx, connect.NewRequest(&pb.InventoryDeleteRequest{Id: id}))
	must(err)
	fetch(nil, false, "001 ", "001")
	update = &pb.InventoryUpdateRequest{Id: 2, RoomId: a, UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"room_id"}}}
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	var unresolved int
	must(tx.Raw("SELECT count(*) FROM inventories WHERE room_mapping_issue IS NOT NULL").Scan(&unresolved).Error)
	assigned := byID(2).Entity
	if unresolved != 0 || assigned.GetRoomId() != *a {
		t.Fatal("manual assignment did not clear mapping issue")
	}
	if assigned.CreatedAt != nil || assigned.PurchaseDate != nil || assigned.PurchasePrice != nil || assigned.UpdatedAt == nil {
		t.Fatal("manual assignment should only set the update timestamp", assigned)
	}
	update = &pb.InventoryUpdateRequest{Id: 2, Title: "edited", RoomId: b, UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"title", "room_id"}}}
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	var preserved bool
	must(tx.Raw(`SELECT title='edited' AND room_id=? AND created_at IS NULL AND updated_at IS NOT NULL
		AND purchase_date IS NULL AND purchase_price IS NULL AND responsible_user_id IS NULL
		FROM inventories WHERE id=2`, *b).Scan(&preserved).Error)
	if !preserved {
		t.Fatal("editing and moving an asset changed unknown legacy fields")
	}
	created, err := h.InventoryCreate(ctx, connect.NewRequest(&pb.InventoryCreateRequest{Title: "unpriced", InventoryNumber: "004", RoomId: a}))
	must(err)
	unpriced := created.Msg.InventoryId
	if byID(unpriced).Entity.PurchasePrice != nil {
		t.Fatal("invented a purchase price")
	}
	update = &pb.InventoryUpdateRequest{Id: unpriced, PurchasePrice: new(0.0), UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"purchase_price"}}}
	_, err = h.InventoryUpdate(ctx, connect.NewRequest(update))
	must(err)
	if price := byID(unpriced).Entity.PurchasePrice; price == nil || *price != 0 {
		t.Fatal("lost explicit zero purchase price")
	}
	if _, err := h.InventoryByID(ctx, connect.NewRequest(&pb.InventoryByIDRequest{Id: id})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatal("deleted asset still visible", err)
	}
}
