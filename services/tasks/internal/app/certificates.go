package app

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"unicode/utf8"

	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

func certificateIntake(db *gorm.DB, tasks *service.TaskService, resolver *access.ApplicantResolver, token string, log *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(403)
			return
		}
		var order struct {
			storage.CertificateProgress
			Type, Copies, Destination int32
			DeliveryMethod, Label     string
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&order) != nil || order.ID <= 0 || order.Copies < 1 || order.Copies > 10 || uuid.Validate(order.Author) != nil {
			w.WriteHeader(400)
			return
		}
		if r.URL.Path != "/internal/certificate-orders" {
			pickup := r.URL.Path == "/internal/certificate-orders/pickup"
			refusal := r.URL.Path == "/internal/certificate-orders/refusal"
			valid := uuid.Validate(order.TaskUUID) == nil
			if refusal {
				valid = valid && order.RefusedAt != nil && order.IssuedAt == nil &&
					strings.TrimSpace(order.CancelReason) != "" && utf8.RuneCountInString(order.CancelReason) <= 500
			} else {
				valid = valid && order.RefusedAt == nil && order.DeliveryMethod == "paper" &&
					((pickup && order.IssuedAt != nil && uuid.Validate(order.PickupActor) == nil) ||
						(!pickup && order.ReadyAt != nil && order.IssuedAt == nil))
			}
			if !valid {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if err := storage.NewTaskStorage(db).ApplyCertificateProgress(r.Context(), order.CertificateProgress); err != nil {
				log.Error("certificate progress", "order", order.ID, "error", err)
				w.WriteHeader(503)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		delivery := fmt.Sprintf("Бумажная копия, %d экз.", order.Copies)
		switch order.DeliveryMethod {
		case "", "paper":
		case "electronic":
			delivery = "Электронная справка."
		default:
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		var entry struct {
			ServiceID     int64
			ApplicantRole string
		}
		if err := db.WithContext(r.Context()).Table("certificate_services").Joins("JOIN services ON services.id = certificate_services.service_id").Select("service_id, services.applicant_role").Where("type_id=?", order.Type).Take(&entry).Error; err != nil {
			log.Error("certificate service lookup", "error", err)
			w.WriteHeader(503)
			return
		}
		route := ""
		if order.Destination > 0 {
			route = fmt.Sprintf("faculty:%d", order.Destination)
		}
		ctx := r.Context()
		if entry.ApplicantRole != "all" {
			if resolver == nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			applicant, err := resolver.ResolveApplicant(ctx, order.Author)
			if err != nil {
				log.Error("certificate applicant lookup", "order", order.ID, "error", err)
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			ctx = access.WithApplicant(ctx, applicant)
		}
		task, err := tasks.CreateFromOrder(ctx, service.TaskRegistration{
			ServiceID: entry.ServiceID, Title: order.Label,
			Description:      fmt.Sprintf("Заказ справки №%d. %s", order.ID, delivery),
			IdempotencyKey:   fmt.Sprintf("fesmu-certificate:%d", order.ID),
			CertificateRoute: route,
		}, order.Author)
		if err != nil {
			log.Error("certificate registration", "order", order.ID, "error", err)
			w.WriteHeader(503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"uuid": task.UUID, "number": task.Number})
	}
}
