package app

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/service"
	"dvgmu/tasks/internal/storage"
	mdm "fesmu/contract/mdm/entity"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
)

func certificateDocument(templates service.DocumentTemplates, token string, log *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		ctx := r.Context()
		if r.URL.Path == "/internal/certificate-orders/catalog" {
			entries, err := templates.PaperCertificates(ctx)
			if err != nil {
				log.Error("certificate catalog lookup failed", "error", err)
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(entries)
			return
		}
		if r.Method == http.MethodGet {
			q := r.URL.Query()
			id, err := strconv.ParseInt(q.Get("serviceId"), 10, 64)
			if err != nil || id <= 0 {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			var versionID, destination int64
			if q.Has("versionId") {
				versionID, err = strconv.ParseInt(q.Get("versionId"), 10, 64)
			}
			if err == nil && q.Has("destination") {
				destination, err = strconv.ParseInt(q.Get("destination"), 10, 32)
			}
			if err != nil || versionID < 0 || destination < 0 {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			entry, err := templates.CertificateVersion(ctx, id, versionID)
			if err == nil && versionID == 0 && q.Has("destination") {
				err = templates.CheckCertificateRoute(ctx, entry, facultyRoute(int32(destination)))
			}
			if errors.Is(err, gorm.ErrRecordNotFound) || errors.Is(err, storage.ErrRequiredRouteUnavailable) || errors.Is(err, storage.ErrJournalSettings) {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			if err != nil {
				log.Error("certificate service lookup failed", "error", err)
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			fields, err := templates.PrintFields(ctx, entry)
			if err != nil {
				log.Error("certificate fields lookup failed", "error", err)
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			data, err := proto.Marshal(fields)
			if err != nil {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			w.Header().Set("Content-Type", "application/protobuf")
			w.Write(data)
			return
		}

		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
		var input struct {
			ServiceID int64
			VersionID int64
			Profile   *mdm.UserFull
			Manual    *structpb.Struct
			Context   map[string]string
			Preview   bool
		}
		if err != nil || json.Unmarshal(data, &input) != nil || input.ServiceID <= 0 || input.VersionID <= 0 ||
			input.Profile.GetUser() == nil || input.Profile.GetStudent() == nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		pdf, err := templates.GenerateCertificate(ctx, input.ServiceID, input.VersionID, input.Profile, input.Manual, input.Context, input.Preview)
		if connect.CodeOf(err) == connect.CodeInvalidArgument {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err != nil {
			log.Error("certificate generation failed", "error", err)
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Write(pdf)
	}
}
