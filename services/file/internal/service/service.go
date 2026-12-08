package service

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"dvgmu/file/internal/domain/models"
	"dvgmu/file/internal/storage"
	fileenum "fesmu/contract/file/enum"
	"fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
)

type MDM interface {
	UserFull(context.Context, int64) (*entity.UserFull, error)
}
type Service struct {
	repo      *storage.Repository
	mdm       MDM
	templates fs.FS
	root      string
}

func New(repo *storage.Repository, mdm MDM, templates fs.FS, root string) *Service {
	return &Service{repo: repo, mdm: mdm, templates: templates, root: root}
}

func (s *Service) Generate(ctx context.Context, userID int64, kind fileenum.DocumentType) (*models.File, error) {
	if userID <= 0 {
		return nil, fmt.Errorf("invalid MDM user_id")
	}
	if kind != fileenum.DocumentType_DOCUMENT_TYPE_STUDY_CERTIFICATE && kind != fileenum.DocumentType_DOCUMENT_TYPE_ENROLLMENT_APPLICATION {
		return nil, fmt.Errorf("unsupported public document type: %d", kind)
	}
	profile, err := s.mdm.UserFull(ctx, userID)
	if err != nil {
		return nil, err
	}
	if profile.GetUser() == nil || profile.GetStudent() == nil {
		return nil, fmt.Errorf("пользователь не имеет профиля студента в MDM")
	}
	template, filename, err := templateName(int32(kind))
	if err != nil {
		return nil, err
	}
	data, err := fs.ReadFile(s.templates, "docs/"+template)
	if err != nil {
		return nil, err
	}
	u, st := profile.GetUser(), profile.GetStudent()
	patronymic := u.GetPatronymic()
	birthday := ""
	if u.GetBirthday() != nil {
		birthday = u.GetBirthday().AsTime().In(time.FixedZone("VLAT", 10*60*60)).Format("02.01.2006")
	}
	course := st.GetCourse()
	if course == 0 {
		course = 1
	}
	admissionYear := st.GetAdmissionYear()
	code := ""
	if len(st.GetRecordBook()) >= 2 {
		code = st.GetRecordBook()[:2]
	}
	specialty, years, facultyAdjective := "", 0, ""
	switch code {
	case "10":
		specialty, years, facultyAdjective = "31.05.01 Лечебное дело", 6, "Лечебного"
	case "20":
		specialty, years, facultyAdjective = "31.05.02 Педиатрия", 6, "Педиатрического ф."
	case "30":
		specialty, years, facultyAdjective = "31.05.03 Стоматология", 5, "Стоматологического ф."
	case "40":
		specialty, years, facultyAdjective = "33.05.01 Фармация", 5, "Фармацевтического ф."
	case "71":
		facultyAdjective = "МГФ"
	}
	startDate, endDate, normativeTerm := "", "", ""
	if admissionYear > 0 && years > 0 {
		startDate = fmt.Sprintf("01.09.%d", admissionYear)
		endDate = fmt.Sprintf("30.06.%d", admissionYear+int32(years))
		normativeTerm = fmt.Sprintf("%d %s", years, yearsWord(int32(years)))
	}
	fundingSource, scholarship := "", ""
	switch st.GetEducationForm() {
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET:
		fundingSource, scholarship = "федерального бюджета", "получает"
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET:
		fundingSource, scholarship = "целевого обучения", "получает"
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT:
		fundingSource, scholarship = "договора об оказании платных образовательных услуг", "не получает"
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_SPECIAL_QUOTA:
		fundingSource, scholarship = "специальной квоты", "получает"
	}
	values := map[string]string{
		"first_name": u.GetFirstName(), "last_name": u.GetLastName(), "patronymic": patronymic,
		"birthday": birthday, "course": fmt.Sprint(course), "specialty": specialty,
		"startDate": startDate, "endDate": endDate, "normativeTerm": normativeTerm,
		"fundingSource": fundingSource, "facultyAbj": facultyAdjective, "dean": st.GetDean(),
		"scholarship": scholarship,
	}
	content, err := renderDOCX(data, values)
	if err != nil {
		return nil, fmt.Errorf("render certificate: %w", err)
	}
	return s.save(ctx, userID, kind, filename, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", content)
}

func (s *Service) GenerateTemplateDocument(ctx context.Context, userID int64, kind fileenum.DocumentType, fields map[string]string, tables map[string][][]string) (*models.File, error) {
	if userID <= 0 {
		return nil, fmt.Errorf("invalid user_id")
	}
	if kind < fileenum.DocumentType_DOCUMENT_TYPE_TEST_QUESTION_SHEET || kind > fileenum.DocumentType_DOCUMENT_TYPE_EXAM_SESSION_STATEMENT {
		return nil, fmt.Errorf("unsupported template document type: %d", kind)
	}
	templateFile, filename, err := templateName(int32(kind))
	if err != nil {
		return nil, err
	}
	template, err := fs.ReadFile(s.templates, "docs/"+templateFile)
	if err != nil {
		return nil, fmt.Errorf("read document template: %w", err)
	}
	content, err := renderDOCXWithTables(template, fields, tables)
	if err != nil {
		return nil, fmt.Errorf("render template document: %w", err)
	}
	return s.save(ctx, userID, kind, filename, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", content)
}

func (s *Service) save(ctx context.Context, userID int64, kind fileenum.DocumentType, name, mime string, content []byte) (*models.File, error) {
	rel := filepath.Join(fmt.Sprint(userID), time.Now().Format("2006/01/02"), fmt.Sprintf("%d-%s", time.Now().UnixNano(), safeName(name)))
	full := filepath.Join(s.root, rel)
	if err := os.MkdirAll(filepath.Dir(full), 0750); err != nil {
		return nil, err
	}
	if err := os.WriteFile(full, content, 0600); err != nil {
		return nil, err
	}
	item := &models.File{UserID: userID, FileName: name, RelativePath: rel, MimeType: mime, FileSize: int64(len(content)), Type: kind, CreatedAt: time.Now()}
	if err := s.repo.Create(ctx, item); err != nil {
		_ = os.Remove(full)
		return nil, err
	}
	return item, nil
}
func (s *Service) Fetch(ctx context.Context, id int64) ([]models.File, error) {
	return s.repo.FetchByUser(ctx, id)
}
func (s *Service) Download(ctx context.Context, id int64) (*models.File, []byte, error) {
	item, err := s.repo.FetchByID(ctx, id)
	if err != nil || item == nil {
		return item, nil, err
	}
	path := filepath.Join(s.root, item.RelativePath)
	if !strings.HasPrefix(path, filepath.Clean(s.root)+string(os.PathSeparator)) {
		return nil, nil, fmt.Errorf("invalid stored file path")
	}
	data, err := os.ReadFile(path)
	return item, data, err
}

func yearsWord(n int32) string {
	if n%100 >= 11 && n%100 <= 14 {
		return "лет"
	}
	switch n % 10 {
	case 1:
		return "год"
	case 2, 3, 4:
		return "года"
	default:
		return "лет"
	}
}

func (s *Service) CreateDocumentRequest(ctx context.Context, userID int64, kind fileenum.DocumentType, quantity int32) (*models.DocumentRequest, error) {
	if userID <= 0 {
		return nil, fmt.Errorf("invalid MDM user_id")
	}
	if kind != fileenum.DocumentType_DOCUMENT_TYPE_STUDY_CERTIFICATE && kind != fileenum.DocumentType_DOCUMENT_TYPE_ENROLLMENT_APPLICATION {
		return nil, fmt.Errorf("unsupported document type: %d", kind)
	}
	if quantity < 1 || quantity > 50 {
		return nil, fmt.Errorf("количество экземпляров должно быть от 1 до 50")
	}
	profile, err := s.mdm.UserFull(ctx, userID)
	if err != nil {
		return nil, err
	}
	if profile.GetUser() == nil || profile.GetStudent() == nil {
		return nil, fmt.Errorf("запрос справки доступен только студентам с профилем в MDM")
	}
	request := &models.DocumentRequest{UserID: userID, Type: kind, Quantity: quantity, Status: fileenum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_NEW, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}
	if err := s.repo.CreateDocumentRequest(ctx, request); err != nil {
		return nil, err
	}
	return request, nil
}

func (s *Service) FetchDocumentRequests(ctx context.Context, userID int64) ([]models.DocumentRequest, error) {
	return s.repo.FetchDocumentRequests(ctx, userID)
}

func (s *Service) SetDocumentRequestStatus(ctx context.Context, id int64, status fileenum.DocumentRequestStatus) (*models.DocumentRequest, error) {
	if id <= 0 {
		return nil, fmt.Errorf("invalid request id")
	}
	if status < fileenum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_NEW || status > fileenum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_REJECTED {
		return nil, fmt.Errorf("invalid document request status: %d", status)
	}
	return s.repo.UpdateDocumentRequestStatus(ctx, id, status)
}

func (s *Service) ValidateDocumentRequest(ctx context.Context, id, userID int64, kind fileenum.DocumentType) error {
	request, err := s.repo.FetchDocumentRequest(ctx, id)
	if err != nil {
		return err
	}
	if request == nil {
		return fmt.Errorf("заявка не найдена")
	}
	if request.UserID != userID || request.Type != kind {
		return fmt.Errorf("тип справки или студент не совпадает с заявкой")
	}
	if request.Status == fileenum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_REJECTED {
		return fmt.Errorf("отклонённую заявку нельзя выполнить")
	}
	return nil
}

func (s *Service) CompleteDocumentRequest(ctx context.Context, id, userID int64, kind fileenum.DocumentType) error {
	request, err := s.repo.FetchDocumentRequest(ctx, id)
	if err != nil {
		return err
	}
	if request == nil {
		return fmt.Errorf("заявка не найдена")
	}
	if request.UserID != userID || request.Type != kind {
		return fmt.Errorf("тип справки или студент не совпадает с заявкой")
	}
	if request.Status == fileenum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_REJECTED {
		return fmt.Errorf("отклонённую заявку нельзя выполнить")
	}
	if request.Status == fileenum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_COMPLETED {
		return nil
	}
	updated, err := s.repo.UpdateDocumentRequestStatus(ctx, id, fileenum.DocumentRequestStatus_DOCUMENT_REQUEST_STATUS_COMPLETED)
	if err != nil {
		return err
	}
	if updated == nil {
		return fmt.Errorf("заявка не найдена")
	}
	return nil
}
