package app

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/service"
	fileenum "fesmu/contract/file/enum"
	mdm "fesmu/contract/mdm/entity"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
)

func studyCertificateDocument(db *gorm.DB, templates service.DocumentTemplates, token string, log *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		profile := &mdm.UserFull{}
		var manual *structpb.Struct
		var versionID int64
		var attributes map[string]string
		if r.Header.Get("Content-Type") == "application/json" {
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
		if err != nil || (r.Method == http.MethodPost && (profile.GetUser() == nil || profile.GetStudent() == nil)) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		ctx := r.Context()
		kind := fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE
		if r.URL.Path == "/internal/certificate-orders/enrollment-document" {
			kind = fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_APPLICATION_CERTIFICATE_ENROLLMENT
		}
		var entry struct{ ServiceID int64 }
		if err := db.WithContext(ctx).Table("certificate_services").
			Where("type_id = ?", kind).
			Take(&entry).Error; err != nil {
			log.Error("certificate service lookup failed", "error", err)
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		if r.Method == http.MethodGet {
			fields, err := templates.PrintFields(ctx, entry.ServiceID)
			if errors.Is(err, gorm.ErrRecordNotFound) {
				w.WriteHeader(http.StatusNoContent)
				return
			}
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
		pdf, err := templates.GenerateCertificate(ctx, kind, entry.ServiceID, versionID, profile, manual, attributes)
		if connect.CodeOf(err) == connect.CodeInvalidArgument {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err != nil {
			log.Error("certificate generation failed", "error", err)
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		if len(pdf) == 0 {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Write(pdf)
	}
}
