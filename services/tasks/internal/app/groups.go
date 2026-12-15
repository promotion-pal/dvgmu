package app

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"gorm.io/gorm"
)

type groupAccess struct {
	active     func(context.Context, string) error
	db         *gorm.DB
	url, token string
	admin      func(context.Context, http.Header) error
}

type groupGrant struct {
	GroupID   int64      `json:"groupId,string"`
	Scope     string     `json:"scope"`
	Role      string     `json:"role"`
	ExpiresAt *time.Time `json:"expiresAt"`
}

func (g *groupAccess) refresh(ctx context.Context, id int64) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("%s/internal/v1/groups/%d/members", g.url, id), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+g.token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	var members struct{ UserUuids []string }
	if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&members) != nil || members.UserUuids == nil {
		return fmt.Errorf("MDM group unavailable")
	}
	return g.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", id).Error; err != nil {
			return err
		}
		if err := tx.Exec("DELETE FROM task_group_members WHERE group_id=?", id).Error; err != nil {
			return err
		}
		if err := tx.Exec("INSERT INTO task_group_sync VALUES (?, now()+interval '60 seconds') ON CONFLICT(group_id) DO UPDATE SET valid_until=excluded.valid_until", id).Error; err != nil {
			return err
		}
		return tx.Exec("INSERT INTO task_group_members SELECT ?, value::uuid, now()+interval '60 seconds' FROM jsonb_array_elements_text(?::jsonb)", id, encodeMembers(members.UserUuids)).Error
	})
}

func encodeMembers(ids []string) string {
	data, _ := json.Marshal(ids)
	return string(data)
}

func (g *groupAccess) run(ctx context.Context) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		var ids []int64
		err := g.db.WithContext(ctx).Table("task_group_grants").Where("expires_at IS NULL OR expires_at>now()").Distinct().Pluck("group_id", &ids).Error
		for _, id := range ids {
			if refreshErr := g.refresh(ctx, id); refreshErr != nil {
				err = refreshErr
			}
		}
		if err == nil {
			err = g.reconcile(ctx)
		}
		if err != nil {
			slog.Error("task access sync", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (g *groupAccess) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if g.admin == nil || g.admin(ctx, r.Header) != nil {
		w.WriteHeader(403)
		return
	}
	db := g.db.WithContext(ctx).Table("task_group_grants")
	if r.Method == "GET" {
		list := []groupGrant{}
		if db.Find(&list).Error != nil {
			w.WriteHeader(500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(list)
		return
	}
	var input struct {
		groupGrant
		Remove bool `json:"remove"`
	}
	if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(&input) != nil || input.GroupID <= 0 {
		w.WriteHeader(400)
		return
	}
	if input.Remove {
		if db.Exec("DELETE FROM task_group_grants WHERE group_id=? AND scope=? AND role=?", input.GroupID, input.Scope, input.Role).Error != nil {
			w.WriteHeader(500)
			return
		}
	} else {
		var count int64
		q := g.db.WithContext(ctx)
		switch input.Role {
		case "view":
			q = q.Table("queues").Where("code=?", input.Scope)
		case "assigner", "executor":
			id, err := strconv.ParseInt(input.Scope, 10, 64)
			if err != nil || id <= 0 {
				w.WriteHeader(400)
				return
			}
			q = q.Table("directions").Where("id=?", id)
		default:
			w.WriteHeader(400)
			return
		}
		if q.Count(&count).Error != nil || count != 1 {
			w.WriteHeader(400)
			return
		}
		if g.refresh(ctx, input.GroupID) != nil {
			w.WriteHeader(503)
			return
		}
		if db.Exec("INSERT INTO task_group_grants VALUES(?,?,?,?) ON CONFLICT(group_id,scope,role) DO UPDATE SET expires_at=excluded.expires_at", input.GroupID, input.Scope, input.Role, input.ExpiresAt).Error != nil {
			w.WriteHeader(500)
			return
		}
	}
	w.WriteHeader(204)
}
