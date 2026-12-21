package grpc_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	rc "fesmu/contract/roomcalendar"
)

func TestPortalBookingPriority(t *testing.T) {
	db := newWorkloadFixture(t).db
	s := storage.New(db)
	ctx := storage.WithDepartments(t.Context(), []int32{21})
	if err := db.Exec("INSERT INTO department_rooms(department_id,room_id) VALUES(21,'a214')").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO events
 (id,revision,status,term_id,subject_id,type,audiences,date,start_minute,duration_minutes,room_id,department_id,author_id,created_at,updated_at)
 VALUES ('lesson',1,1,'term','subject',1,'[{"Group":"301","Course":3}]','2026-12-07',540,45,'a214',21,'scheduler',now(),now())`).Error; err != nil {
		t.Fatal(err)
	}
	const day = "2026-12-07"
	var delivered, fail, pending atomic.Bool
	portal := http.NewServeMux()
	rc.Handle(portal, rc.Bookings, "test", func(ctx context.Context, in rc.Request) ([]rc.Slot, error) {
		return []rc.Slot{{Room: "a214", Date: day, Start: 580, End: 610, BookingID: 42, Pending: pending.Load()}}, nil
	})
	rc.Handle(portal, rc.Cancel, "test", func(ctx context.Context, in rc.Request) ([]rc.Slot, error) {
		if fail.Load() {
			return nil, errors.New("offline")
		}
		if len(in.IDs) != 1 || in.IDs[0] != 42 {
			t.Error(in)
		}
		delivered.Store(true)
		return nil, nil
	})
	server := httptest.NewServer(portal)
	defer server.Close()
	mux := http.NewServeMux()
	s.ConnectPortal(ctx, mux, server.URL, "test")
	host := httptest.NewServer(mux)
	defer host.Close()
	client := rc.Client{URL: host.URL, Token: "test"}
	read := func(want int) {
		t.Helper()
		rows, err := client.Call(ctx, rc.Published, rc.Request{Rooms: []string{"a214"}, From: day, To: day, Guard: true})
		if err != nil || len(rows) != want {
			t.Fatal(rows, err)
		}
		if want > 0 && (rows[0].Start != 540 || rows[0].End != 585 || rows[0].Date != day) {
			t.Fatal(rows)
		}
	}
	read(0)
	lock := db.Begin()
	if lock.Error != nil {
		t.Fatal(lock.Error)
	}
	defer lock.Rollback()
	if err := lock.Exec("SELECT pg_advisory_xact_lock(731445254)").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := client.Call(ctx, rc.Published, rc.Request{Rooms: []string{"a214"}, Guard: true}); err == nil {
		t.Fatal("write allowed during publication")
	}
	if err := lock.Rollback().Error; err != nil {
		t.Fatal(err)
	}
	d, _ := time.Parse(time.DateOnly, day)
	c, err := s.Availability(ctx, []time.Time{d})
	if err != nil || len(c.Bookings) != 1 || c.Bookings[0].PriorityDepartment != 21 {
		t.Fatal(c.Bookings, err)
	}
	publish := func(ctx context.Context) error {
		return s.Write(ctx, func(tx *storage.Storage) error {
			return tx.PublishEvents(ctx, []models.Event{{ID: "lesson", ExpectedAttendance: 15}})
		})
	}
	if err := publish(storage.WithDepartments(ctx, []int32{22})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal("foreign department", err)
	}
	pending.Store(true)
	if err := publish(ctx); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal("protected hold", err)
	}
	read(0)
	if delivered.Load() {
		t.Fatal("cancelled after rollback")
	}
	pending.Store(false)
	fail.Store(true)
	if err := publish(ctx); err != nil {
		t.Fatal(err)
	}
	read(1)
	var count int64
	if err := db.Table("hall_displacements").Count(&count).Error; err != nil || count != 1 {
		t.Fatal("lost delivery", err, count)
	}
	fail.Store(false)
	s.DeliverHallCancellations(ctx)
	if err := db.Table("hall_displacements").Count(&count).Error; err != nil || count != 0 || !delivered.Load() {
		t.Fatal("retry failed", err, count)
	}
	if err := db.Exec("INSERT INTO rooms (id,name,site_id,capacity,opens_at,closes_at) VALUES ('b215','215','main',30,480,1140)").Error; err != nil {
		t.Fatal(err)
	}
	if err := s.Write(ctx, func(tx *storage.Storage) error {
		e, err := tx.Event(ctx, "lesson")
		if err != nil {
			return err
		}
		room := "b215"
		e.RoomID = &room
		return tx.UpdateEvent(ctx, &e)
	}); err != nil {
		t.Fatal(err)
	}
	read(0)
	moved, err := client.Call(ctx, rc.Published, rc.Request{Rooms: []string{"b215"}, From: day, To: day})
	if err != nil || len(moved) != 1 {
		t.Fatal("missing move", err, moved)
	}
	bad := rc.Client{URL: host.URL, Token: "wrong"}
	if _, err = bad.Call(ctx, rc.Published, rc.Request{Rooms: []string{"b215"}}); err == nil {
		t.Fatal("unprotected endpoint")
	}
	if err := db.Exec("UPDATE events SET status=3 WHERE id='lesson'").Error; err != nil {
		t.Fatal(err)
	}
	moved, err = client.Call(ctx, rc.Published, rc.Request{Rooms: []string{"b215"}})
	if err != nil || len(moved) != 0 {
		t.Fatal("cancelled lesson", err, moved)
	}
}
