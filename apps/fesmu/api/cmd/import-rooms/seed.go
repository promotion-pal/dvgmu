package main

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5"
)

const seedSiteID = "building-1-legacy"

func (m *manifest) prepareSeed(links map[int64]string) error {
	sites := m.firstBuildings()
	if len(sites) == 1 && sites[0].ID == seedSiteID {
		return nil
	}
	if len(m.Sites)+len(m.Rooms)+len(links) != 0 {
		return errors.New("seed requires an empty directory or a previous seed; review live migration with -create-missing")
	}
	// The historical SQL and the plan confirm these floors, but supply no address.
	m.CreateSite = &site{ID: seedSiteID, Name: "Учебный корпус № 1", Floors: []int{1, 2, 3, 4, 5}}
	m.Sites = append(m.Sites, *m.CreateSite)
	return nil
}

func (m *manifest) checkSeed() error {
	want := []struct{ keys, contours int }{{39, 39}, {49, 50}, {57, 57}, {33, 33}, {29, 29}}
	if len(m.Links) != 207 || len(m.OrphanLinks) != 0 || len(m.Floors) != len(want) || len(m.Contours) != 341 {
		return errors.New("expected the complete building 1 seed and plan; check portal migrations and -plan")
	}
	contours := make(map[int64]int)
	for _, c := range m.Contours {
		if c.Status == "linked" {
			contours[c.LegacyID]++
		}
	}
	doubleContour := key(2, "205")
	for _, l := range m.Links {
		if l.Issue != "" {
			return fmt.Errorf("cannot bootstrap legacy ID %d: %s", l.LegacyID, l.Issue)
		}
		if l.RoomID != fmt.Sprintf("%s-%d", seedSiteID, l.LegacyID) || (l.Create != nil) != (m.CreateSite != nil) {
			return fmt.Errorf("unexpected seed room for legacy ID %d: %q", l.LegacyID, l.RoomID)
		}
		expected := 1
		if l.Key == doubleContour {
			expected = 2
		}
		if contours[l.LegacyID] != expected {
			return fmt.Errorf("expected %d seed contours for %s, got %d", expected, l.Key, contours[l.LegacyID])
		}
	}
	for i, f := range m.Floors {
		if f.Floor != i+1 || f.Keys != want[i].keys || f.LinkedKeys != f.Keys || f.Eligible != want[i].contours || f.Linked != f.Eligible {
			return fmt.Errorf("incomplete seed coverage: %+v", f)
		}
	}
	return nil
}

func (m *manifest) checkTypes(ctx context.Context, f pgx.Tx) error {
	var codes []string
	if err := f.QueryRow(ctx, "SELECT array_agg(code) FROM room_types").Scan(&codes); err != nil {
		return err
	}
	for i, l := range m.Links {
		code := typeCodes[m.Sources[i].Location]
		if l.Create != nil && code != "" && !slices.Contains(codes, code) {
			return fmt.Errorf("missing Facilities room type: %s", code)
		}
	}
	return nil
}
