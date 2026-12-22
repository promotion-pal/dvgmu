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

	fileenum "fesmu/contract/file/enum"
	mdm "fesmu/contract/mdm/entity"
	tasks "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

var errStudyRequisites = errors.New("проверьте реквизиты")

type StudyDocuments struct {
	endpoint string
	token    string
	client   *http.Client
}

func NewStudyDocuments(tasksURL, token string) *StudyDocuments {
	if tasksURL == "" || token == "" {
		return nil
	}
	return &StudyDocuments{
		endpoint: strings.TrimRight(tasksURL, "/") + "/internal/certificate-orders/",
		token:    token,
		client:   &http.Client{Timeout: 20 * time.Second},
	}
}

func (s *StudyDocuments) documentURL(kind fileenum.FileGenerateType) string {
	if kind == enrollmentType {
		return s.endpoint + "enrollment-document"
	}
	return s.endpoint + "study-document"
}

func (s *StudyDocuments) fields(ctx context.Context, kind fileenum.FileGenerateType) (*tasks.DocumentPrintFields, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.documentURL(kind), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.token)
	res, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	fields := &tasks.DocumentPrintFields{}
	switch res.StatusCode {
	case http.StatusNoContent:
		return fields, nil
	case http.StatusOK:
	default:
		return nil, fmt.Errorf("Tasks study document fields returned %d", res.StatusCode)
	}
	const maxFieldsSize = 512 << 10
	data, err := io.ReadAll(io.LimitReader(res.Body, maxFieldsSize+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxFieldsSize || proto.Unmarshal(data, fields) != nil || fields.VersionId <= 0 {
		return nil, errors.New("некорректное описание полей печати")
	}
	return fields, nil
}

type printValues struct {
	Context    map[string]string `json:"context,omitempty"`
	Manual     *structpb.Struct  `json:"manual,omitempty"`
	VersionID  int64             `json:"versionId,omitempty"`
	Requisites map[string]string `json:"requisites,omitempty"`
}

func (v printValues) empty() bool {
	return len(v.Manual.GetFields()) == 0 && v.VersionID == 0 && len(v.Requisites) == 0
}

func (s *StudyDocuments) render(ctx context.Context, kind fileenum.FileGenerateType, profile *mdm.UserFull, values printValues) (*renderedDoc, error) {
	user, student := profile.GetUser(), profile.GetStudent()
	if user == nil || student == nil {
		return nil, errors.New("не удалось найти данные студента")
	}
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
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.documentURL(kind), bytes.NewReader(data))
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
	case http.StatusNoContent, http.StatusNotFound:
		if !values.empty() {
			return nil, fmt.Errorf("%w: для услуги нет опубликованного шаблона", errStudyRequisites)
		}
		return nil, nil
	case http.StatusBadRequest:
		detail, err := io.ReadAll(io.LimitReader(res.Body, 2048))
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("%w: %s", errStudyRequisites, strings.TrimPrefix(strings.TrimSpace(string(detail)), "invalid_argument: "))
	case http.StatusOK:
	default:
		return nil, fmt.Errorf("Tasks study document returned %d", res.StatusCode)
	}
	const maxPDF = 4 << 20
	pdf, err := io.ReadAll(io.LimitReader(res.Body, maxPDF+1))
	if err != nil {
		return nil, err
	}
	if len(pdf) > maxPDF || !bytes.HasPrefix(pdf, []byte("%PDF-")) {
		return nil, errors.New("некорректный PDF")
	}
	name := "Справка_об_обучении.pdf"
	if kind == enrollmentType {
		name = "Справка_о_зачислении.pdf"
	}
	return &renderedDoc{template: true, fileName: name, content: pdf}, nil
}
