package app

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"

	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

func certificateIntake(db *gorm.DB, tasks *service.TaskService, token string, log *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(403)
			return
		}
		var order struct {
			TaskUUID                      string
			ID                            int64
			Type, Copies, Destination     int32
			DeliveryMethod, Author, Label string
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&order) != nil || order.ID <= 0 || order.Copies < 1 || order.Copies > 10 || uuid.Validate(order.Author) != nil {
			w.WriteHeader(400)
			return
		}
		if r.URL.Path == "/internal/certificate-orders/pickup" {
			if order.DeliveryMethod != "paper" || uuid.Validate(order.TaskUUID) != nil {
				w.WriteHeader(400)
				return
			}
			if err := storage.NewTaskStorage(db).ConfirmCertificatePickup(r.Context(), order.TaskUUID, order.Author, order.ID); err != nil {
				log.Error("certificate pickup", "order", order.ID, "error", err)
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
		var serviceID int64
		if err := db.WithContext(r.Context()).Table("certificate_services").Select("service_id").Where("type_id=?", order.Type).Take(&serviceID).Error; err != nil {
			log.Error("certificate service lookup", "error", err)
			w.WriteHeader(503)
			return
		}
		route := ""
		if order.Destination > 0 {
			route = fmt.Sprintf("faculty:%d", order.Destination)
		}
		task, err := tasks.Create(r.Context(), service.TaskRegistration{
			ServiceID: serviceID, Title: order.Label,
			Description:      fmt.Sprintf("Заказ справки №%d. %s", order.ID, delivery),
			IdempotencyKey:   fmt.Sprintf("fesmu-certificate:%d", order.ID),
			CertificateRoute: route,
		}, order.Author, "")
		if err != nil {
			log.Error("certificate registration", "order", order.ID, "error", err)
			w.WriteHeader(503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"uuid": task.UUID, "number": task.Number})
	}
}
