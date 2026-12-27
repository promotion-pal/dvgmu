package certificate

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/service/v1"
	mdm "fesmu/contract/mdm/entity"
	tasks "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

type Documents struct {
	endpoint string
	token    string
	client   *http.Client
}

func NewDocuments(tasksURL, token string) *Documents {
	if tasksURL == "" || token == "" {
		return nil
	}
	return &Documents{
		endpoint: strings.TrimRight(tasksURL, "/") + "/internal/certificate-orders/",
		token:    token,
		client:   &http.Client{Timeout: 20 * time.Second},
	}
}

func (s *Documents) get(ctx context.Context, path string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.endpoint+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.token)
	return s.client.Do(req)
}

func (s *Documents) catalog(ctx context.Context) (*pb.CertificateCatalogResponse, error) {
	res, err := s.get(ctx, "catalog")
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Tasks certificate catalog returned %d", res.StatusCode)
	}
	var entries []struct {
		ServiceID   int64  `json:"serviceId,string"`
		ServiceName string `json:"serviceName"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&entries); err != nil {
		return nil, err
	}
	response := &pb.CertificateCatalogResponse{}
	for _, entry := range entries {
		if entry.ServiceID <= 0 || strings.TrimSpace(entry.ServiceName) == "" {
			return nil, errors.New("некорректная услуга в каталоге справок")
		}
		response.Services = append(response.Services, &pb.CertificateCatalogEntry{ServiceId: entry.ServiceID, ServiceName: entry.ServiceName})
	}
	return response, nil
}

func (s *Documents) fields(ctx context.Context, serviceID, versionID int64, destination *int32) (*tasks.DocumentPrintFields, error) {
	path := fmt.Sprintf("document?serviceId=%d&versionId=%d", serviceID, versionID)
	if destination != nil {
		path += fmt.Sprintf("&destination=%d", *destination)
	}
	res, err := s.get(ctx, path)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusNotFound, http.StatusNoContent, http.StatusBadRequest, http.StatusConflict:
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("услуга недоступна или нет опубликованного шаблона"))
	case http.StatusOK:
	default:
		return nil, fmt.Errorf("Tasks certificate fields returned %d", res.StatusCode)
	}
	const maxFieldsSize = 512 << 10
	data, err := io.ReadAll(io.LimitReader(res.Body, maxFieldsSize+1))
	if err != nil {
		return nil, err
	}
	fields := &tasks.DocumentPrintFields{}
	if len(data) > maxFieldsSize || proto.Unmarshal(data, fields) != nil || fields.VersionId <= 0 ||
		(versionID > 0 && fields.VersionId != versionID) || (versionID == 0 && strings.TrimSpace(fields.ServiceName) == "") {
		return nil, errors.New("некорректное описание полей печати")
	}
	return fields, nil
}

type printValues struct {
	Preview   bool              `json:"preview,omitempty"`
	Context   map[string]string `json:"context"`
	Manual    *structpb.Struct  `json:"manual,omitempty"`
	ServiceID int64             `json:"serviceId"`
	VersionID int64             `json:"versionId"`
}

func (s *Documents) render(ctx context.Context, profile *mdm.UserFull, values printValues) ([]byte, error) {
	user, student := profile.GetUser(), profile.GetStudent()
	projected := &mdm.UserFull{
		User: &mdm.User{
			LastName: user.GetLastName(), FirstName: user.GetFirstName(), Patronymic: user.Patronymic,
			Birthday: user.GetBirthday(),
		},
		Student: &mdm.Student{
			RecordBook: student.GetRecordBook(), Group: student.GetGroup(), Course: student.GetCourse(), Faculty: student.GetFaculty(),
			AdmissionYear: student.GetAdmissionYear(), EducationForm: student.GetEducationForm(), Dean: student.GetDean(),
		},
	}
	data, err := json.Marshal(struct {
		Profile *mdm.UserFull `json:"profile"`
		printValues
	}{projected, values})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint+"document", bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusNoContent, http.StatusNotFound, http.StatusConflict:
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("для услуги нет опубликованного шаблона"))
	case http.StatusBadRequest:
		detail, err := io.ReadAll(io.LimitReader(res.Body, 2048))
		if err != nil {
			return nil, err
		}
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("проверьте реквизиты: %s", strings.TrimSpace(string(detail))))
	case http.StatusOK:
	default:
		return nil, fmt.Errorf("Tasks certificate document returned %d", res.StatusCode)
	}
	const maxPDF = 4 << 20
	pdf, err := io.ReadAll(io.LimitReader(res.Body, maxPDF+1))
	if err != nil {
		return nil, err
	}
	if len(pdf) > maxPDF || !bytes.HasPrefix(pdf, []byte("%PDF-")) {
		return nil, errors.New("некорректный PDF")
	}
	return pdf, nil
}
