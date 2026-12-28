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

func facultyRoute(destination int32) string {
	if destination > 0 {
		return fmt.Sprintf("faculty:%d", destination)
	}
	return ""
}

func certificateIntake(db *gorm.DB, tasks *service.TaskService, resolver *access.ApplicantResolver, token string, log *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(403)
			return
		}
		var order struct {
			storage.CertificateProgress
			Type, Copies, Destination int32
			Label                     string
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&order) != nil {
			w.WriteHeader(400)
			return
		}
		if order.Type > 0 && order.ServiceID == 0 && order.VersionID == 0 {
			if order.DeliveryMethod == "" {
				order.DeliveryMethod = "paper"
			}
			err := db.WithContext(r.Context()).Table("legacy_certificate_services").Select("service_id").Where("type_id=?", order.Type).Row().Scan(&order.ServiceID)
			if err != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			if r.URL.Path == "/internal/certificate-orders" {
				entry, err := (storage.DocumentTemplates{DB: db}).CertificateVersion(r.Context(), order.ServiceID, 0)
				if err != nil {
					w.WriteHeader(http.StatusServiceUnavailable)
					return
				}
				order.VersionID = entry.PublishedVersionID
			} else if err := db.WithContext(r.Context()).Table("tasks").Select("certificate_version_id").Where("uuid=? AND service_id=? AND author_id=?", order.TaskUUID, order.ServiceID, order.Author).Row().Scan(&order.VersionID); err != nil {
				w.WriteHeader(http.StatusConflict)
				return
			}
		}
		if order.ID <= 0 || order.ServiceID <= 0 || order.VersionID <= 0 || uuid.Validate(order.Author) != nil ||
			order.Copies < 1 || order.Copies > 10 || (order.DeliveryMethod != "paper" && (order.DeliveryMethod != "electronic" || order.Copies != 1)) {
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
				valid = valid && order.RefusedAt == nil &&
					((pickup && order.DeliveryMethod == "paper" && order.IssuedAt != nil && uuid.Validate(order.PickupActor) == nil) ||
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
		if order.DeliveryMethod == "electronic" {
			delivery = "Электронная справка."
		}
		if resolver == nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		ctx := r.Context()
		applicant, err := resolver.ResolveApplicant(ctx, order.Author)
		if err != nil {
			log.Error("certificate applicant lookup", "order", order.ID, "error", err)
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		ctx = access.WithApplicant(ctx, applicant)
		task, err := tasks.CreateFromOrder(ctx, service.TaskRegistration{
			ServiceID: order.ServiceID, Title: order.Label,
			Description:               fmt.Sprintf("Заказ справки №%d. %s", order.ID, delivery),
			IdempotencyKey:            fmt.Sprintf("fesmu-certificate:%d", order.ID),
			CertificateRoute:          facultyRoute(order.Destination),
			CertificateVersionID:      order.VersionID,
			CertificateDeliveryMethod: order.DeliveryMethod,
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
