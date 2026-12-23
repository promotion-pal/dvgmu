package main

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

func (m *manifest) reverse(ctx context.Context, p, f pgx.Tx, apply, archive bool) error {
	if !m.Apply || len(m.Sources) != len(m.Links) {
		return errors.New("need an apply manifest")
	}
	for _, a := range m.Assets {
		if !a.Changed {
			continue
		}
		var original, imported bool
		err := p.QueryRow(ctx, `SELECT to_jsonb(i)=$1::jsonb,
    to_jsonb(i)=($1::jsonb || jsonb_build_object('room_id',NULLIF($2::text,''),'room_mapping_issue',NULLIF($3::text,'')))
    FROM inventories i WHERE id=$4`, a.Raw, a.Target, a.Reason, a.ID).Scan(&original, &imported)
		if err != nil {
			return err
		}
		if !original && !imported {
			return fmt.Errorf("asset %d changed since import", a.ID)
		}
		if apply && imported {
			if _, err = p.Exec(ctx, "UPDATE inventories SET room_id=NULL,room_mapping_issue=$1 WHERE id=$2", a.Issue, a.ID); err != nil {
				return err
			}
		}
	}
	for i, l := range m.Links {
		if l.Existing || l.RoomID == "" {
			continue
		}
		var changed bool
		err := p.QueryRow(ctx, `SELECT EXISTS(SELECT FROM room_links WHERE (legacy_id=$1 OR room_id=$2)
   AND (room_id<>$2 OR legacy_id<>$1 OR source<>$3::jsonb))`, l.LegacyID, l.RoomID, m.Sources[i].Raw).Scan(&changed)
		if err != nil {
			return err
		}
		if changed {
			return fmt.Errorf("link %d changed since import", l.LegacyID)
		}
		if apply {
			if _, err = p.Exec(ctx, "DELETE FROM room_links WHERE legacy_id=$1 AND room_id=$2", l.LegacyID, l.RoomID); err != nil {
				return err
			}
		}
		if !archive || l.Create == nil {
			continue
		}
		var revision int64
		var archived, identical bool
		err = f.QueryRow(ctx, "SELECT revision,archived,details=$2::jsonb FROM current_rooms WHERE room_id=$1", l.RoomID, l.Create).Scan(&revision, &archived, &identical)
		if err != nil {
			return err
		}
		if archived {
			continue
		}
		if revision != l.Revision || !identical {
			return fmt.Errorf("room %s changed since import", l.RoomID)
		}
		var inUse bool
		if err = p.QueryRow(ctx, `SELECT EXISTS(SELECT FROM halls WHERE room_id=$1)
    OR EXISTS(SELECT FROM inventories WHERE room_id=$1 AND NOT(id=ANY($2::bigint[])))`, l.RoomID, m.assigned(l.RoomID)).Scan(&inUse); err != nil {
			return err
		}
		if inUse {
			return fmt.Errorf("room %s in use", l.RoomID)
		}
		if apply {
			if _, err = f.Exec(ctx, "INSERT INTO room_versions(room_id,details,archived) VALUES($1,$2,true)", l.RoomID, l.Create); err != nil {
				return err
			}
		}
	}
	return nil
}

func (m *manifest) assigned(room string) []int64 {
	ids := []int64{}
	for _, a := range m.Assets {
		if a.Target == room {
			ids = append(ids, a.ID)
		}
	}
	return ids
}
