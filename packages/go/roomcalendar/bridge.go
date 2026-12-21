// Package roomcalendar contains the internal protocol between Schedula and halls.
// Neither side sends personal information or class titles.
package roomcalendar

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

const (
	Published = "/internal/v1/calendar/published"
	Bookings  = "/internal/v1/calendar/bookings"
)

type Slot struct {
	Room, Date string
	Start, End int32
	BookingID  int64
	Pending    bool
	Kept       bool
}
type Lesson struct {
	EventID, Room, Date string
	Start, End          int32
}
type Request struct {
	Rooms    []string
	From, To string
	Guard    bool
	Lessons  []Lesson
}
type Client struct{ URL, Token string }

func (c Client) Call(ctx context.Context, path string, in Request) ([]Slot, error) {
	data, err := json.Marshal(in)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", strings.TrimRight(c.URL, "/")+path, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.Token)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, errors.New("room calendar unavailable: " + res.Status)
	}
	var out struct{ Slots []Slot }
	if err = json.NewDecoder(res.Body).Decode(&out); err != nil {
		return nil, err
	}
	if out.Slots == nil {
		return nil, errors.New("incomplete calendar response")
	}
	return out.Slots, nil
}

func Handle(mux *http.ServeMux, path, token string, fn func(context.Context, Request) ([]Slot, error)) {
	mux.HandleFunc("POST "+path, func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			http.Error(w, "forbidden", 403)
			return
		}
		var in Request
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&in) != nil {
			http.Error(w, "invalid request", 400)
			return
		}
		slots, err := fn(r.Context(), in)
		if err != nil {
			http.Error(w, "calendar unavailable", 503)
			return
		}
		if slots == nil {
			slots = []Slot{}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(struct{ Slots []Slot }{slots})
	})
}
