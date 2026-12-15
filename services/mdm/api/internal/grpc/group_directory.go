package grpc

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"

	"github.com/google/uuid"

	"dvgmu/api/internal/domain/models"
)

type GroupReader interface {
	Groups(context.Context, string) ([]models.GroupSummary, error)
	Members(context.Context, int64) ([]string, error)
}

func GroupDirectory(reader GroupReader, token string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /internal/v1/groups", func(w http.ResponseWriter, r *http.Request) {
		params, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || len(params) > 1 || (len(params) == 1 && !params.Has("userUuid")) {
			http.Error(w, "invalid query", http.StatusBadRequest)
			return
		}
		user := params.Get("userUuid")
		if params.Has("userUuid") {
			id, err := uuid.Parse(user)
			if err != nil || len(params["userUuid"]) != 1 {
				http.Error(w, "invalid userUuid", http.StatusBadRequest)
				return
			}
			user = id.String()
		}
		groups, err := reader.Groups(r.Context(), user)
		if err != nil {
			http.Error(w, "directory unavailable", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"groups": groups})
	})
	mux.HandleFunc("GET /internal/v1/groups/{id}/members", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			http.Error(w, "invalid group id", http.StatusBadRequest)
			return
		}
		members, err := reader.Members(r.Context(), id)
		if err != nil {
			http.Error(w, "directory unavailable", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"userUuids": members})
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	})
}
