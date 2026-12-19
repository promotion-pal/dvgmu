package storage

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"time"
)

// Claim a pending order with a short lease. A crash after Tasks commits is
// safe because Tasks deduplicates by author and journal order ID.
func (s *CertificateStorage) RunDelivery(ctx context.Context, url, token string, log *slog.Logger) {
	if url == "" || token == "" {
		log.Warn("certificate task delivery disabled: configure PACKAGE_REQUESTS and CERTIFICATE_TASK_TOKEN")
		return
	}
	client := &http.Client{Timeout: 8 * time.Second}
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		for i := 0; i < 20 && ctx.Err() == nil; i++ {
			var order struct {
				ReadyAt, IssuedAt, RefusedAt  *time.Time
				PickupActor, CancelReason     string
				PickupPending                 bool
				ID                            int64
				TaskUUID                      string
				Type, Copies, Destination     int32
				DeliveryMethod, Author, Label string
			}
			err := s.db.WithContext(ctx).Raw(`WITH pending AS (
 SELECT order_id FROM certificate_tasks
 WHERE (task_uuid IS NULL OR pickup_pending OR ready_pending OR refusal_pending_at IS NOT NULL) AND retry_at<=now()
 ORDER BY retry_at,order_id LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE certificate_tasks c SET retry_at=now()+interval '30 seconds'
 FROM pending p,certificate_orders o WHERE c.order_id=p.order_id AND o.id=p.order_id
 RETURNING c.task_uuid,c.pickup_pending,COALESCE(c.pickup_actor,c.author) AS pickup_actor,
 c.refusal_pending_at AS refused_at,o.cancel_reason,o.ready_at,o.issued_at,o.id,o.type,o.copies,o.delivery_method,c.author,c.label,
 CASE WHEN o.destination=-1 THEN o.faculty_code ELSE o.destination END AS destination`).Scan(&order).Error
			if err != nil {
				log.Error("claim certificate order", "error", err)
				break
			}
			if order.ID == 0 {
				break
			}
			body, err := json.Marshal(order)
			if err == nil {
				err = s.deliver(ctx, client, url, token, order.ID, order.TaskUUID, order.PickupPending, order.RefusedAt != nil, body)
			}
			if err != nil {
				log.Error("certificate task pending retry", "order", order.ID, "error", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *CertificateStorage) deliver(ctx context.Context, client *http.Client, url, token string, id int64, taskUUID string, pickup, refusal bool, body []byte) error {
	endpoint := url + "/internal/certificate-orders"
	if taskUUID != "" {
		switch {
		case refusal:
			endpoint += "/refusal"
		case pickup:
			endpoint += "/pickup"
		default:
			endpoint += "/ready"
		}
	}
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if taskUUID != "" {
		if res.StatusCode != http.StatusNoContent {
			return fmt.Errorf("Tasks certificate progress returned %d", res.StatusCode)
		}
		if refusal {
			return s.db.WithContext(ctx).Exec("UPDATE certificate_tasks SET refusal_pending_at=NULL WHERE order_id=? AND task_uuid=?", id, taskUUID).Error
		}
		// A late readiness acknowledgement must not erase a concurrent receipt.
		if !pickup {
			return s.db.WithContext(ctx).Exec("UPDATE certificate_tasks SET ready_pending=false WHERE order_id=? AND task_uuid=?", id, taskUUID).Error
		}
		return s.db.WithContext(ctx).Exec("UPDATE certificate_tasks SET ready_pending=false,pickup_pending=false WHERE order_id=? AND task_uuid=?", id, taskUUID).Error
	}
	if res.StatusCode != 200 {
		return fmt.Errorf("Tasks returned %d", res.StatusCode)
	}
	var task struct{ UUID, Number string }
	if err = json.NewDecoder(res.Body).Decode(&task); err != nil {
		return err
	}
	if task.UUID == "" || task.Number == "" {
		return fmt.Errorf("incomplete Tasks response")
	}
	return s.db.WithContext(ctx).Exec("UPDATE certificate_tasks SET task_uuid=?,task_number=?,retry_at=now() WHERE order_id=? AND task_uuid IS NULL", task.UUID, task.Number, id).Error
}
