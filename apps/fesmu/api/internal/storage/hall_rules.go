package storage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	pb "fesmu/contract/fesmu/service/v1"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
)

type hallMember func(context.Context, int64, string) (bool, error)

func (s *HallStorage) ConfigureGroups(url, token string) {
	client := &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	s.canModerate = hallModeratorLookup(client, url)
	s.member = func(ctx context.Context, id int64, user string) (bool, error) {
		users, err := s.members(ctx, id)
		return slices.Contains(users, user), err
	}
	s.members = func(ctx context.Context, id int64) ([]string, error) {
		if url == "" || token == "" {
			return nil, errors.New("groups not configured")
		}
		req, err := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("%s/internal/v1/groups/%d/members", strings.TrimRight(url, "/"), id), nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		var members struct{ UserUuids []string }
		if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&members) != nil || members.UserUuids == nil {
			return nil, errors.New("MDM group unavailable")
		}
		return members.UserUuids, nil
	}
}

func readHallSettings(db *gorm.DB, lock bool) (*pb.HallSettings, error) {
	query := "SELECT version,rules::text AS data FROM hall_settings WHERE id=1"
	if lock {
		query += " FOR SHARE"
	}
	var row struct {
		Version int64
		Data    string
	}
	if err := db.Raw(query).Scan(&row).Error; err != nil {
		return nil, err
	}
	cfg := &pb.HallSettings{}
	if err := protojson.Unmarshal([]byte(row.Data), cfg); err != nil {
		return nil, err
	}
	cfg.Version = row.Version
	return cfg, nil
}

func (s *HallStorage) Settings(ctx context.Context) (*pb.HallSettings, error) {
	return readHallSettings(s.db.WithContext(ctx), false)
}
func (s *HallStorage) SaveSettings(ctx context.Context, cfg *pb.HallSettings) error {
	invalid := connect.NewError(connect.CodeInvalidArgument, errors.New("Проверьте роли, группы, помещения и сроки"))
	validate := func(r *pb.HallRules) bool {
		if r == nil || r.ReviewHours < 0 || r.CancelHours < 0 || r.ReviewHours > 87600 || r.CancelHours > 87600 {
			return false
		}
		for _, role := range r.ApplicantRoles {
			if !slices.Contains([]string{auth.RoleTeacher, auth.RoleStudent, auth.RoleStaff, auth.RoleAdmin}, role) {
				return false
			}
		}
		for _, id := range r.Reviewers {
			if uuid.Validate(id) != nil {
				return false
			}
		}
		for _, ids := range [][]int64{r.ApplicantGroups, r.ReviewerGroups} {
			if len(ids) > 32 {
				return false
			}
			for _, id := range ids {
				if id <= 0 {
					return false
				}
			}
		}
		return true
	}
	if !validate(cfg.Defaults) {
		return invalid
	}
	ids := []int64{}
	for id, r := range cfg.Overrides {
		if id <= 0 || !validate(r) {
			return invalid
		}
		ids = append(ids, id)
	}
	db := s.db.WithContext(ctx)
	if len(ids) > 0 {
		var count int64
		if err := db.Model(&models.Hall{}).Where("id IN ?", ids).Count(&count).Error; err != nil {
			return err
		}
		if count != int64(len(ids)) {
			return invalid
		}
	}
	data, err := protojson.Marshal(cfg)
	if err != nil {
		return err
	}
	res := db.Exec("UPDATE hall_settings SET rules=?::jsonb,version=version+1 WHERE id=1 AND version=?", string(data), cfg.Version)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return connect.NewError(connect.CodeAborted, errors.New("Настройки изменились. Обновите страницу"))
	}
	cfg.Version++
	return nil
}

func HallRulesFor(cfg *pb.HallSettings, id int64) *pb.HallRules {
	if r := cfg.GetOverrides()[id]; r != nil {
		return r
	}
	if cfg.GetDefaults() != nil {
		return cfg.Defaults
	}
	return &pb.HallRules{}
}

func (s *HallStorage) Allowed(ctx context.Context, r *pb.HallRules, review bool) (bool, error) {
	user, ok := auth.UserFromContext(ctx)
	groups := r.ApplicantGroups
	if review {
		if len(r.Reviewers) == 0 && len(r.ReviewerGroups) == 0 {
			return true, nil
		}
		if !ok {
			return false, nil
		}
		if slices.Contains(r.Reviewers, user.UUID) {
			return true, nil
		}
		groups = r.ReviewerGroups
	} else {
		if !ok {
			return !r.LoginRequired && len(groups) == 0 && len(r.ApplicantRoles) == 0, nil
		}
		if len(r.ApplicantRoles) == 0 && len(groups) == 0 {
			return true, nil
		}
		for _, role := range user.Roles {
			if slices.Contains(r.ApplicantRoles, role) {
				return true, nil
			}
		}
	}
	for _, id := range groups {
		if s.member == nil {
			return false, groupUnavailable()
		}
		yes, err := s.member(ctx, id, user.UUID)
		if err != nil {
			return false, groupUnavailable()
		}
		if yes {
			return true, nil
		}
	}
	return false, nil
}
func groupUnavailable() error {
	return connect.NewError(connect.CodeUnavailable, errors.New("Не удалось проверить группу МДМ"))
}
func (s *HallStorage) authorizeHall(tx *gorm.DB, id int64, review bool) (*pb.HallRules, error) {
	cfg, err := readHallSettings(tx, true)
	if err != nil {
		return nil, err
	}
	r := HallRulesFor(cfg, id)
	ok, err := s.Allowed(tx.Statement.Context, r, review)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("Нет доступа к этому помещению"))
	}
	return r, nil
}

func CanCancelHall(r *pb.HallRules, b *models.HallBooking, owner bool, now time.Time) bool {
	if b.Status != "PENDING" && b.Status != "APPROVED" && b.Status != "" {
		return false
	}
	if owner && !r.OwnerCancel || !owner && r.DisableStaffCancel {
		return false
	}
	if r.CancelHours == 0 && !owner {
		return true
	}
	start, err := time.ParseInLocation("2006-01-02 15:04", b.Date+" "+b.TimeStart, time.FixedZone("Vladivostok", 10*3600))
	return err == nil && now.Before(start.Add(-time.Duration(r.CancelHours)*time.Hour))
}
