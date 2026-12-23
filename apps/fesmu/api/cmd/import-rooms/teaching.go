package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	pb "fesmu/contract/facilities/service"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"
)

// ЭКРАН осени 2026, корпус 1. Ключ — этаж плана и полный номер.
// Ноль означает учебную аудиторию без подтверждённой кафедры MDM.
var teachingRooms = map[string]int32{
	"3:332": 34, "3:336": 34, "3:338": 34, "3:341": 34, "3:343": 34, "3:345": 34, "3:335": 34, "3:353": 34, "3:354": 34, "3:356": 34,
	"3:331": 13, "3:347": 13, "3:349": 13,
	"3:313": 33, "3:322": 33, "3:326": 33,
	"3:325": 9, "3:323": 9, "3:316": 9,
	"1:125": 35, "1:126": 35, "1:127": 35, "1:129": 35, "1:132": 35, "1:134": 35, "1:137": 35, "1:138": 35, "1:139": 35,
	"4:417": 31, "4:421": 31, "4:425": 31,
	"5:511": 37, "5:515": 37, "5:505": 37,
	"4:424": 43, "4:427": 43, "4:436": 43,
	"5:506": 41, "5:507": 41, "5:509": 41,
	"3:301": 38, "3:307": 38, "3:308": 38, "3:314": 38, "3:312": 38,
	"4:406": 30, "4:411": 30, "4:412": 30, "4:402": 30,
	"5:504": 44, "5:517": 44, "5:519": 44, "5:523": 44, "5:524": 44, "5:525": 44,
	"2:241": 14, "1:100": 14, "2:214": 14,
	"3:330": 0, "5:512": 0,
	"1:107": 0, "1:111": 0, "5:522": 0,
}

func (m *manifest) seedTeaching(ctx context.Context, f pgx.Tx) error {
	original := map[string]json.RawMessage{}
	numbers := map[string]int{}
	for _, c := range m.Contours {
		_, label, _ := strings.Cut(c.Key, ":")
		numbers[label]++
	}
	matched := 0
	for i, l := range m.Links {
		if _, ok := teachingRooms[l.Key]; !ok {
			continue
		}
		_, label, _ := strings.Cut(l.Key, ":")
		if numbers[label] != 1 {
			return errors.New("ambiguous teaching room on plan: " + l.Key)
		}
		matched++
		if l.Existing {
			data, err := protojson.Marshal(m.Sources[i].details(l.RoomID, seedSiteID))
			if err != nil {
				return err
			}
			original[l.RoomID] = data
		}
	}
	if matched != len(teachingRooms) {
		return errors.New("incomplete teaching room coverage for building 1")
	}

	// An explicit removal or a later revision must never be treated as an empty seed.
	untouched := map[string]bool{}
	if len(original) > 0 {
		ids, err := f.Query(ctx, `SELECT v.room_id FROM jsonb_each($1::jsonb) seed
			JOIN room_versions v ON v.room_id=seed.key AND v.details=seed.value
			JOIN current_rooms c USING (room_id, revision, details, archived)
			WHERE NOT v.archived AND v.profile IS NULL AND NOT EXISTS
			(SELECT FROM room_versions other WHERE other.room_id=v.room_id AND other.revision<>v.revision)`, original)
		if err != nil {
			return err
		}
		var id string
		if _, err := pgx.ForEachRow(ids, []any{&id}, func() error {
			untouched[id] = true
			return nil
		}); err != nil {
			return err
		}
	}
	for i := range m.Links {
		l := &m.Links[i]
		department, ok := teachingRooms[l.Key]
		if !ok || l.Create == nil && !untouched[l.RoomID] {
			continue
		}
		details := m.Sources[i].details(l.RoomID, seedSiteID)
		details.Purpose = pb.RoomPurpose_ROOM_PURPOSE_TEACHING
		if department != 0 {
			details.Departments = &pb.RoomDepartments{Ids: []int32{department}}
		}
		data, err := protojson.Marshal(details)
		if err != nil {
			return err
		}
		if l.Create != nil {
			l.Create = data
		} else {
			l.Update = data
		}
	}
	return nil
}
