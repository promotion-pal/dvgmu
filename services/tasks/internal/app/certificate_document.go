package app

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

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
		if r.URL.Path == "/internal/certificate-orders/study-document" || r.URL.Path == "/internal/certificate-orders/enrollment-document" {
			data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			profile := &mdm.UserFull{}
			var manual *structpb.Struct
			var versionID int64
			var attributes map[string]string
			if strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				input := struct {
					Profile    *mdm.UserFull
					Requisites map[string]string
					Manual     *structpb.Struct
					VersionID  int64
					Context    map[string]string
				}{}
				err = json.Unmarshal(data, &input)
				attributes = input.Context
				profile, manual, versionID = input.Profile, input.Manual, input.VersionID
				if len(input.Requisites) > 0 {
					if manual != nil {
						w.WriteHeader(http.StatusBadRequest)
						return
					}
					manual = &structpb.Struct{Fields: make(map[string]*structpb.Value)}
					for key, value := range input.Requisites {
						manual.Fields[key] = structpb.NewStringValue(strings.TrimSpace(value))
					}
				}
			} else if r.Method == http.MethodPost {
				err = proto.Unmarshal(data, profile)
			}
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			ctx := r.Context()
			kind := 6
			if r.URL.Path == "/internal/certificate-orders/enrollment-document" {
				kind = 7
			}

			var id int64
			if err := templates.DB.WithContext(ctx).Table("legacy_certificate_services").Select("service_id").Where("type_id=?", kind).Row().Scan(&id); err != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			entry, err := templates.CertificateVersion(ctx, id, versionID)
			if errors.Is(err, gorm.ErrRecordNotFound) {
				if r.Method == http.MethodGet || versionID == 0 {
					w.WriteHeader(http.StatusNoContent)
				} else {
					w.WriteHeader(http.StatusBadRequest)
				}
				return
			}
			if err != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			if r.Method == http.MethodPost && (profile.GetUser() == nil || profile.GetStudent() == nil) {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if r.Method == http.MethodGet {
				fields, err := templates.PrintFields(ctx, entry)
				if err != nil {
					w.WriteHeader(http.StatusServiceUnavailable)
					return
				}
				encoded, err := proto.Marshal(fields)
				if err != nil {
					w.WriteHeader(http.StatusInternalServerError)
					return
				}
				w.Header().Set("Content-Type", "application/protobuf")
				w.Write(encoded)
				return
			}
			if versionID <= 0 {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			pdf, err := templates.GenerateCertificate(ctx, id, versionID, profile, manual, attributes, false)
			if connect.CodeOf(err) == connect.CodeInvalidArgument {
				http.Error(w, err.Error(), 400)
				return
			}
			if err != nil {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Type", "application/pdf")
			w.Write(pdf)
			return
		}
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
		if err != nil || json.Unmarshal(data, &input) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if input.ServiceID == 0 && input.VersionID == 0 {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if input.ServiceID <= 0 || input.VersionID <= 0 || input.Profile.GetUser() == nil || input.Profile.GetStudent() == nil {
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
