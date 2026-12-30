package app

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"os"

	"dvgmu/facilities/internal/config"
)

type mapPlan struct {
	Building int             `json:"building"`
	Floors   json.RawMessage `json:"floors"`
}

func mapHandler(cfg config.Config) http.Handler {
	var data []byte
	var readErr error
	if cfg.PlanPath != "" {
		data, readErr = os.ReadFile(cfg.PlanPath)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if !hasMapReadAccess(r, cfg) {
			http.Error(w, "требуется служебный доступ", http.StatusUnauthorized)
			return
		}

		if cfg.PlanPath == "" || os.IsNotExist(readErr) {
			http.Error(w, "план корпуса не подключён", http.StatusNotFound)
			return
		}
		var plan mapPlan
		if readErr != nil || json.Unmarshal(data, &plan) != nil || plan.Floors == nil {
			http.Error(w, "не удалось загрузить план корпуса", http.StatusInternalServerError)
			return
		}
		plan.Building = 1

		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/map/plan" {
			_, _ = w.Write(data)
			return
		}
		_ = json.NewEncoder(w).Encode(plan)
	})
}

func hasMapReadAccess(r *http.Request, cfg config.Config) bool {
	provided := sha256.Sum256([]byte(r.Header.Get("Authorization")))
	read := sha256.Sum256([]byte("Bearer " + cfg.ReadToken))
	manage := sha256.Sum256([]byte("Bearer " + cfg.InternalToken))
	return subtle.ConstantTimeCompare(provided[:], read[:]) == 1 ||
		subtle.ConstantTimeCompare(provided[:], manage[:]) == 1
}
