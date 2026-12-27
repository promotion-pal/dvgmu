package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"dvgmu/tasks/internal/access"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type groupAccess struct {
	active     func(context.Context, string) error
	db         *gorm.DB
	url, token string
	resolve    func(context.Context, http.Header) (access.Applicant, error)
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

type GrantTarget struct {
	GroupID  int64  `json:"groupId,string,omitempty"`
	UserUUID string `json:"userUuid,omitempty"`
	Scope    string `json:"scope"`
	Role     string `json:"role"`
}

type accessChange struct {
	GrantTarget
	Reason    string     `json:"reason"`
	ExpiresAt *time.Time `json:"expiresAt"`
	Remove    bool       `json:"remove"`
}

type accessGrant struct {
	GrantTarget
	Reason    string     `json:"reason"`
	ExpiresAt *time.Time `json:"expiresAt"`
	GrantedBy string     `json:"grantedBy,omitempty"`
	GrantedAt *time.Time `json:"grantedAt,omitempty"`
	Source    string     `json:"source"`
	Synced    bool       `json:"synced"`
	Expired   bool       `json:"expired"`
}

type accessDetails struct {
	Groups     []accessGrant `json:"groups"`
	Exceptions []accessGrant `json:"exceptions"`
	Effective  []GrantTarget `json:"effective"`
}

func (c *accessChange) valid(now time.Time) bool {
	c.Reason = strings.TrimSpace(c.Reason)
	if c.GroupID < 0 || (c.GroupID > 0) == (c.UserUUID != "") || utf8.RuneCountInString(c.Reason) > 500 {
		return false
	}
	if c.UserUUID != "" {
		id, err := uuid.Parse(c.UserUUID)
		if err != nil || id == uuid.Nil || (!c.Remove && c.Reason == "") {
			return false
		}
		c.UserUUID = id.String()
	}
	if !c.Remove && c.ExpiresAt != nil && !c.ExpiresAt.After(now) {
		return false
	}
	switch c.Role {
	case "view":
		return c.Scope != "" && len(c.Scope) <= 64
	case "assigner", "executor", "registrar", "priority_editor", "deadline_editor", "registry_reader", "registry_export":
		id, err := strconv.ParseInt(c.Scope, 10, 64)
		return err == nil && id > 0 && strconv.FormatInt(id, 10) == c.Scope
	}
	return false
}

func (g *groupAccess) groupExists(ctx context.Context, id int64) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.url+"/internal/v1/groups", nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bearer "+g.token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return false, err
	}
	defer res.Body.Close()
	var list struct {
		Groups []struct {
			ID int64 `json:"id,string"`
		}
	}
	if res.StatusCode != http.StatusOK || json.NewDecoder(res.Body).Decode(&list) != nil || list.Groups == nil {
		return false, fmt.Errorf("MDM groups unavailable")
	}
	for _, group := range list.Groups {
		if group.ID == id {
			return true, nil
		}
	}
	return false, nil
}

func listAccess(db *gorm.DB, details bool) (any, error) {
	data := accessDetails{Groups: []accessGrant{}, Exceptions: []accessGrant{}, Effective: []GrantTarget{}}
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Raw(`SELECT g.*, 'group' AS source, coalesce(g.expires_at <= now(), false) AS expired, coalesce(s.valid_until > now(), false) AS synced
			FROM task_group_grants g LEFT JOIN task_group_sync s USING(group_id) ORDER BY scope, role, group_id`).
			Scan(&data.Groups).Error; err != nil || !details {
			return err
		}
		if err := tx.Raw(`SELECT *, coalesce(expires_at <= now(), false) AS expired, CASE WHEN granted_by IS NULL THEN 'legacy' ELSE 'individual' END AS source
			FROM task_individual_grants ORDER BY scope, role, user_uuid`).Scan(&data.Exceptions).Error; err != nil {
			return err
		}
		return tx.Table("task_access_sources").Order("scope, role, user_uuid, group_id").Find(&data.Effective).Error
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if !details {
		return data.Groups, err
	}
	return data, err
}

func (c accessChange) save(db *gorm.DB, actor string) error {
	if c.GroupID > 0 {
		if c.Remove {
			return db.Exec("DELETE FROM task_group_grants WHERE group_id=? AND scope=? AND role=?", c.GroupID, c.Scope, c.Role).Error
		}
		return db.Exec(`INSERT INTO task_group_grants(group_id,scope,role,reason,expires_at,granted_by,granted_at)
			VALUES(?,?,?,?,?,?,now()) ON CONFLICT(group_id,scope,role) DO UPDATE SET
			reason=excluded.reason, expires_at=excluded.expires_at, granted_by=excluded.granted_by, granted_at=now()`,
			c.GroupID, c.Scope, c.Role, c.Reason, c.ExpiresAt, actor).Error
	}
	if c.Role == "view" {
		if c.Remove {
			return db.Exec("DELETE FROM queue_view_access WHERE queue_code=? AND user_uuid=?", c.Scope, c.UserUUID).Error
		}
		return db.Exec(`INSERT INTO queue_view_access(queue_code,user_uuid,reason,expires_at,granted_by,granted_at)
			VALUES(?,?,?,?,?,now()) ON CONFLICT(queue_code,user_uuid) DO UPDATE SET
			reason=excluded.reason, expires_at=excluded.expires_at, granted_by=excluded.granted_by, granted_at=now()`,
			c.Scope, c.UserUUID, c.Reason, c.ExpiresAt, actor).Error
	}
	if c.Remove {
		return db.Exec("DELETE FROM direction_access WHERE direction_id=? AND role=? AND user_uuid=?", c.Scope, c.Role, c.UserUUID).Error
	}
	return db.Exec(`INSERT INTO direction_access(direction_id,role,user_uuid,reason,expires_at,granted_by,granted_at)
		VALUES(?,?,?,?,?,?,now()) ON CONFLICT(direction_id,role,user_uuid) DO UPDATE SET
		reason=excluded.reason, expires_at=excluded.expires_at, granted_by=excluded.granted_by, granted_at=now()`,
		c.Scope, c.Role, c.UserUUID, c.Reason, c.ExpiresAt, actor).Error
}

func (g *groupAccess) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	if g.resolve == nil {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	actor, err := g.resolve(ctx, r.Header)
	if err != nil || !actor.IsAdmin {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	db := g.db.WithContext(ctx)
	if r.Method == http.MethodGet {
		result, err := listAccess(db, r.URL.Query().Get("details") == "1")
		if err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(result)
		return
	}
	// Older clients post one grant. The access editor posts a delta for one person or group.
	var body struct {
		accessChange
		DirectionID string         `json:"directionId"`
		Changes     []accessChange `json:"changes"`
	}
	if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" ||
		json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10)).Decode(&body) != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	changes := body.Changes
	if changes == nil {
		changes = []accessChange{body.accessChange}
	}
	if len(changes) == 0 || len(changes) > 256 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	// A direction editor can change just queue grants. Older mixed batches
	// carry the direction in the role itself.
	if body.DirectionID == "" {
		for _, change := range changes {
			if change.Role != "view" {
				body.DirectionID = change.Scope
				break
			}
		}
	}
	now := time.Now()
	seen := make(map[GrantTarget]bool)
	var grant bool
	for i := range changes {
		input := &changes[i]
		if !input.valid(now) || input.UserUUID != changes[0].UserUUID || input.GroupID != changes[0].GroupID || seen[input.GrantTarget] {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		seen[input.GrantTarget] = true
		if input.Role != "view" && input.Scope != body.DirectionID {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if input.Remove && (input.Role != "view" || body.DirectionID == "") {
			continue
		}
		grant = grant || !input.Remove
		q := db.Table("directions").Where("id=?", input.Scope)
		if input.Role == "view" {
			q = db.Table("queues").Where("code=?", input.Scope)
			if body.DirectionID != "" {
				q = q.Where("direction_id::text=?", body.DirectionID)
			}
		}
		var count int64
		if q.Count(&count).Error != nil || count != 1 {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
	}
	if grant {
		input := changes[0]
		if input.GroupID > 0 {
			found, err := g.groupExists(ctx, input.GroupID)
			if err != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			if !found {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			if g.refresh(ctx, input.GroupID) != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
		} else if g.active == nil || g.active(ctx, input.UserUUID) != nil {
			w.WriteHeader(http.StatusUnprocessableEntity)
			return
		}
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		for _, change := range changes {
			if err := change.save(tx, actor.ID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
