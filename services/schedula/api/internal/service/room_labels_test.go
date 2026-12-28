package service

import (
	"testing"
	"time"

	"dvgmu/schedula/internal/domain/models"
)

func TestRoomDisplayAcrossScheduleProjections(t *testing.T) {
	first := models.Room{ID: "second-201", Name: "Аудитория №201", RoomNumber: "201", Site: models.Site{Name: "Корпус №2", Address: "Адрес корпуса №2"}}
	second := models.Room{ID: "third-201", Name: "Лекционный зал", RoomNumber: "201", Site: models.Site{Name: "Корпус №3"}}
	partner := models.Room{ID: "partner", Name: "Аудитория №201", RoomNumber: "201", Location: "Улица, 1"}
	for _, tt := range []struct {
		room models.Room
		want string
	}{
		{first, "Корпус №2 · ауд. 201"},
		{second, "Корпус №3 · ауд. 201 · Лекционный зал"},
		{partner, "Улица, 1 · ауд. 201"},
		{models.Room{Name: "Лекционный зал"}, "Корпус не указан · Лекционный зал"},
		{models.Room{ID: models.RemoteRoomID, Name: "Дистанционно"}, "Дистанционно"},
		{models.Room{}, ""},
	} {
		if got := roomLabel(tt.room); got != tt.want {
			t.Errorf("room label: got %q, want %q", got, tt.want)
		}
	}
	if got := calendarRoomProto(first); got.RoomNumber != "201" || got.GetSite().GetName() != "Корпус №2" || got.GetSite().GetAddress() != "" {
		t.Fatalf("compact room projection: %v", got)
	}
	if got := calendarRoomProto(partner); got.RoomNumber != "201" || got.GetSite().GetAddress() != "Улица, 1" {
		t.Fatalf("compact room with its own address: %v", got)
	}
	if got := roomProto(second); got.Id != second.ID || got.RoomNumber != "201" || got.GetSite().GetName() != "Корпус №3" {
		t.Fatalf("complete room projection: %v", got)
	}
	date, start := time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC), int32(600)
	public := publicEventProto(models.Event{Date: &date, StartMinute: &start, Allocations: []models.EventRoom{{Room: first}, {Room: second}}})
	if public.RoomLabel != "Корпус №2 · ауд. 201, Корпус №3 · ауд. 201 · Лекционный зал" {
		t.Fatalf("public event: %v", public)
	}
}
