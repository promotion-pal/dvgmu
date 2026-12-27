// Package certificate — справки студентов: заказ, журнал деканата, печать и
// выдача. Профиль студента берётся из MDM, PDF — из опубликованной версии в Tasks;
// каждый заказ — строка журнала (certificate_orders).
//
// Путь справки: студент заказывает (ORDERED) → деканат его факультета печатает
// (READY) → студент расписывается и забирает (ISSUED); деканат может отклонить
// (CANCELLED). Документ для печати получает только уполномоченный сотрудник.
package certificate

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/faculty"
	pb "fesmu/contract/fesmu/service/v1"
	entity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdmpb "fesmu/contract/mdm/service"
	tasks "fesmu/contract/tasks/service"
)

const (
	maxCopies       = 10
	maxReasonLength = 500
)

const (
	statusOrdered   = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_ORDERED
	statusReady     = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY
	statusIssued    = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_ISSUED
	statusCancelled = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_CANCELLED
)

// Profiles is the slice of mdm's UserService the journal needs.
type Profiles interface {
	UserFetchByID(context.Context, *connect.Request[mdmpb.UserFetchByIDRequest]) (*connect.Response[mdmpb.UserFetchByIDResponse], error)
	UserFetchByUUID(context.Context, *connect.Request[mdmpb.UserFetchByUUIDRequest]) (*connect.Response[mdmpb.UserFetchByUUIDResponse], error)
}

type EmployeeDirectory interface {
	Fetch(context.Context, *mdmpb.UserDirectoryFetchRequest) (*mdmpb.UserDirectoryFetchResponse, error)
}

type Store interface {
	CertificateRegistryNumberLength(ctx context.Context) (int32, error)
	CertificateOrderPrint(ctx context.Context, order *models.CertificateOrder, by string, at time.Time, render func(*models.CertificateOrder) ([]byte, error)) ([]byte, error)
	CertificateOrderCreate(ctx context.Context, o *models.CertificateOrder) error
	CertificateOrderFetch(ctx context.Context, status pb.CertificateOrderStatus, taskNumber string) ([]*models.CertificateOrder, error)
	CertificateOrderFetchByStudent(ctx context.Context, studentID int64) ([]*models.CertificateOrder, error)
	CertificateOrderByID(ctx context.Context, id int64) (*models.CertificateOrder, error)
	ConfirmPaperPickup(ctx context.Context, id, studentID int64, by string, at time.Time) error
	CertificateOrderMarkIssued(ctx context.Context, id int64, by, actorID string, at time.Time) error
	CertificateOrderCancel(ctx context.Context, id int64, reason, by string) error
}

type Service struct {
	log       *slog.Logger
	directory EmployeeDirectory
	profiles  Profiles
	documents *Documents
	store     Store // nil — journal unavailable (database down)
	now       func() time.Time
}

func NewService(log *slog.Logger, profiles Profiles, store Store, documents *Documents, directory EmployeeDirectory) *Service {
	return &Service{directory: directory, log: log, profiles: profiles, store: store, documents: documents, now: time.Now}
}

var (
	errTemplatesUnavailable = connect.NewError(connect.CodeUnavailable, errors.New("сервис шаблонов справок недоступен"))
	errJournalUnavailable   = connect.NewError(connect.CodeUnavailable, errors.New("журнал справок недоступен"))
	errNotYourFaculty       = connect.NewError(connect.CodePermissionDenied, errors.New("заказ студента другого факультета"))
)

// actor — кто вошёл: его запись в MDM (id, ФИО, подразделения) и токен.
type actor struct {
	id          int64
	name        string
	user        *entity.User
	departments []mdmenum.UserEmployeeDepartment
	token       *auth.User
}

func (s *Service) caller(ctx context.Context) (*actor, error) {
	user, ok := auth.UserFromContext(ctx)
	if !ok {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("not signed in"))
	}
	resp, err := s.profiles.UserFetchByUUID(ctx, connect.NewRequest(&mdmpb.UserFetchByUUIDRequest{Uuid: user.UUID}))
	if err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось найти вас в MDM"))
	}
	u := resp.Msg.GetUser()
	if u.GetId() <= 0 || u.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("нет активной записи в МДМ"))
	}
	name := strings.TrimSpace(u.GetLastName() + " " + u.GetFirstName())
	if name == "" {
		name = user.Username
	}
	return &actor{user: u, id: u.GetId(), name: name, departments: resp.Msg.GetDepartments(), token: user}, nil
}

// scope — чьи заказы видит и обрабатывает сотрудник: факультеты его
// деканатов. ADMIN и сотрудник без подразделения-деканата — все факультеты.
type scope struct {
	all       bool
	faculties map[int32]bool
}

func (a *actor) scope() scope {
	if a.token.HasRole(auth.RoleAdmin) {
		return scope{all: true}
	}
	f := faculty.OfDepartments(a.departments)
	if len(f) == 0 {
		return scope{all: true}
	}
	return scope{faculties: f}
}

func (sc scope) allows(faculty int32) bool { return sc.all || sc.faculties[faculty] }

func (sc scope) labels() []string {
	var out []string
	for _, code := range faculty.All {
		if sc.faculties[code] {
			out = append(out, faculty.Label(code))
		}
	}
	return out
}

func (s *Service) CertificateCatalog(ctx context.Context) (*pb.CertificateCatalogResponse, error) {
	if err := auth.RequireCan(ctx, auth.SectionCertificate, auth.ActionPost); err != nil {
		return nil, err
	}
	if s.documents == nil {
		return nil, errTemplatesUnavailable
	}
	response, err := s.documents.catalog(ctx)
	if err != nil {
		s.log.Error("certificate catalog lookup failed", "error", err)
		return nil, errTemplatesUnavailable
	}
	return response, nil
}

func (s *Service) fields(ctx context.Context, serviceID, versionID int64, destination *int32) (*tasks.DocumentPrintFields, error) {
	if s.documents == nil {
		return nil, errTemplatesUnavailable
	}
	fields, err := s.documents.fields(ctx, serviceID, versionID, destination)
	if err != nil && connect.CodeOf(err) != connect.CodeFailedPrecondition {
		s.log.Error("certificate fields lookup failed", "error", err)
		return nil, errTemplatesUnavailable
	}
	return fields, err
}

// CertificateOrder: на себя — заказ без файла, ждёт деканат. С certificate.post
// за студента своего факультета — сразу выдана, файл в ответе.
func (s *Service) CertificateOrder(ctx context.Context, req *pb.CertificateOrderRequest) (*pb.CertificateOrderResponse, error) {
	const op = "Certificate.CertificateOrder"
	log := s.log.With(slog.String("op", op), slog.Int64("user_id", req.GetUserId()), slog.Int("copies", int(req.GetCopies())))

	if req.GetServiceId() <= 0 || req.GetUserId() < 0 || req.GetVersionId() < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("проверьте услугу, студента и версию шаблона"))
	}
	copies := req.GetCopies()
	method := req.GetDeliveryMethod()
	switch method {
	case "":
		method = "paper"
	case "paper":
	case "electronic":
		if copies != 1 {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("электронная справка оформляется в одном экземпляре"))
		}
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("неизвестный способ получения справки"))
	}
	if copies < 1 || copies > maxCopies {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("число экземпляров — от 1 до 10"))
	}
	if s.store == nil {
		return nil, errJournalUnavailable
	}

	me, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	studentID := req.GetUserId()
	if studentID == 0 {
		studentID = me.id
	}
	onBehalf := studentID != me.id
	if !onBehalf && req.GetManual() != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("поля печати доступны только при оформлении за студента"))
	}
	if onBehalf && !me.token.Can(auth.SectionCertificate, auth.ActionPost) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("справку можно заказать только на себя"))
	}

	order := &models.CertificateOrder{
		StudentMdmID:   studentID,
		ServiceID:      req.GetServiceId(),
		Copies:         copies,
		DeliveryMethod: method,
		Status:         statusOrdered,
		OrderedBy:      me.name,
	}

	profile, err := s.profile(ctx, studentID)
	if err != nil {
		log.Error("mdm profile lookup failed", slog.Any("error", err))
		return &pb.CertificateOrderResponse{Message: "не удалось найти данные студента"}, nil
	}
	if !slices.Contains(profile.GetUser().GetRoles(), mdmenum.UserRole_USER_ROLE_STUDENT) || profile.GetUser().GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("услуга доступна только студентам"))
	}
	fillStudent(order, profile)
	var destination *int32
	if onBehalf {
		if !me.scope().allows(order.FacultyCode) {
			return nil, errNotYourFaculty
		}
		if method == "electronic" {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("для выдачи электронной справки нужен подписанный PDF"))
		}
	} else {
		destination = &order.FacultyCode
	}
	fields, err := s.fields(ctx, order.ServiceID, 0, destination)
	if err != nil {
		return nil, err
	}
	if (method == "paper" && !fields.Paper) || (method == "electronic" && !fields.Electronic) {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("выбранный способ получения недоступен"))
	}
	if (req.GetVersionId() != 0 || req.GetManual() != nil) && req.GetVersionId() != fields.VersionId {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("шаблон изменился, откройте форму заново"))
	}
	order.ServiceName, order.VersionID = fields.ServiceName, fields.VersionId
	if fields.RegistryNumberMaxLength > 0 {
		length, err := s.store.CertificateRegistryNumberLength(ctx)
		if err != nil {
			log.Error("registry number lookup failed", slog.Any("error", err))
			return nil, errJournalUnavailable
		}
		if length > fields.RegistryNumberMaxLength {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("поле номера регистрации в шаблоне слишком короткое, обратитесь к администратору"))
		}
	}
	response := &pb.CertificateOrderResponse{}
	if onBehalf {
		now := s.now()
		order.Status = statusIssued
		order.IssuedBy, order.IssuedAt = me.name, &now
		response.Content, err = s.renderAndSave(ctx, profile, me, order, req.GetManual())
		if err != nil {
			return nil, err
		}
		response.FileName = certificateFileName(order)
	} else {
		order.TaskAuthor = me.token.UUID
		if err := s.store.CertificateOrderCreate(ctx, order); err != nil {
			log.Error("journal write failed", slog.String("error", err.Error()))
			return nil, errJournalUnavailable
		}
	}

	log.Info("certificate ordered", slog.Int64("order_id", order.ID), slog.Bool("on_behalf", onBehalf), slog.Int("faculty", int(order.FacultyCode)))
	response.Success = true
	response.Order = order.ToProto(faculty.Label)
	return response, nil
}

// CertificateMyFetch — свои заказы студента, новые сверху.
func (s *Service) CertificateMyFetch(ctx context.Context, _ *pb.CertificateMyFetchRequest) (*pb.CertificateFetchResponse, error) {
	if s.store == nil {
		return nil, errJournalUnavailable
	}
	me, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	orders, err := s.store.CertificateOrderFetchByStudent(ctx, me.id)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	resp := &pb.CertificateFetchResponse{}
	for _, o := range orders {
		resp.Orders = append(resp.Orders, o.ToProto(faculty.Label))
	}
	return resp, nil
}

// CertificateFetch — журнал деканата: только заказы своих факультетов.
func (s *Service) CertificateFetch(ctx context.Context, req *pb.CertificateFetchRequest) (*pb.CertificateFetchResponse, error) {
	if err := auth.RequireCan(ctx, auth.SectionCertificate, auth.ActionFetch); err != nil {
		return nil, err
	}
	if s.store == nil {
		return nil, errJournalUnavailable
	}
	me, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	sc := me.scope()

	orders, err := s.store.CertificateOrderFetch(ctx, req.GetStatus(), req.GetTaskNumber())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	resp := &pb.CertificateFetchResponse{AllFaculties: sc.all, Faculties: sc.labels()}
	for _, o := range orders {
		if sc.allows(o.FacultyCode) {
			resp.Orders = append(resp.Orders, o.ToProto(faculty.Label))
		}
	}
	return resp, nil
}

func (s *Service) CertificatePrintFields(ctx context.Context, req *pb.CertificatePrintFieldsRequest) (*tasks.DocumentPrintFields, error) {
	if err := auth.RequireCan(ctx, auth.SectionCertificate, auth.ActionPost); err != nil {
		return nil, err
	}
	if req.GetOrderId() > 0 && req.GetServiceId() == 0 {
		order, _, err := s.ownOrder(ctx, req.GetOrderId())
		if err != nil {
			return nil, err
		}
		if order.Status != statusOrdered {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("заказ уже обработан"))
		}
		return s.fields(ctx, order.ServiceID, order.VersionID, nil)
	}
	if req.GetServiceId() <= 0 || req.GetOrderId() != 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("укажите услугу или заказ"))
	}
	fields, err := s.fields(ctx, req.GetServiceId(), 0, nil)
	if err != nil {
		return nil, err
	}
	if !fields.Paper {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("оформление за студента доступно только для бумажной справки"))
	}
	return fields, nil
}

// CertificatePrint — документ для печати; «заказана» → «готова к выдаче».
// Перепечатка готовой или выданной статус не меняет.
func (s *Service) CertificatePrint(ctx context.Context, req *pb.CertificatePrintRequest) (*pb.CertificatePrintResponse, error) {
	return s.printOrder(ctx, req, false)
}
func (s *Service) CertificatePreview(ctx context.Context, req *pb.CertificatePrintRequest) (*pb.CertificatePrintResponse, error) {
	return s.printOrder(ctx, req, true)
}
func (s *Service) printOrder(ctx context.Context, req *pb.CertificatePrintRequest, preview bool) (*pb.CertificatePrintResponse, error) {
	const op = "Certificate.CertificatePrint"
	log := s.log.With(slog.String("op", op), slog.Int64("order_id", req.GetId()))

	order, me, err := s.ownOrder(ctx, req.GetId())
	if err != nil {
		return nil, err
	}
	if order.Status == statusCancelled {
		return nil, connect.NewError(connect.CodeFailedPrecondition, models.ErrCertificateCancelled)
	}
	if order.VersionID <= 0 || req.GetVersionId() != order.VersionID {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("откройте форму печати для этого заказа заново"))
	}
	var profile *entity.UserFull
	if order.RegistryNumber == "" {
		profile, err = s.profile(ctx, order.StudentMdmID)
		if err != nil {
			return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось найти данные студента"))
		}
	} else if preview {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("справка уже оформлена, воспользуйтесь повторной печатью"))
	}
	if preview {
		// Preview never reserves a number or transitions the order to READY.
		sample := *order
		now := s.now()
		sample.RegisteredAt = &now
		pdf, err := s.render(ctx, profile, &sample, s.employeeValues(ctx, me), req.GetManual())
		if err != nil {
			return nil, err
		}
		return &pb.CertificatePrintResponse{Content: pdf, FileName: "preview.pdf"}, nil
	}
	pdf, err := s.renderAndSave(ctx, profile, me, order, req.GetManual())
	if err != nil {
		return nil, err
	}
	if order, err = s.store.CertificateOrderByID(ctx, order.ID); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	log.Info("certificate printed", slog.String("by", me.name))
	return &pb.CertificatePrintResponse{Order: order.ToProto(faculty.Label), FileName: certificateFileName(order), Content: pdf}, nil
}

// CertificateIssue — студент расписался и забрал справку.
func (s *Service) CertificateIssue(ctx context.Context, req *pb.CertificateIssueRequest) (*pb.CertificateIssueResponse, error) {
	order, me, err := s.ownOrder(ctx, req.GetId())
	if err != nil {
		return nil, err
	}
	if order.Status == statusCancelled {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("заказ отклонён"))
	}
	if order.DeliveryMethod == "electronic" && order.Status != statusIssued {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("для выдачи электронной справки нужен подписанный PDF"))
	}
	if order.Status != statusReady && order.Status != statusIssued {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("сначала оформите справку"))
	}
	if err := s.store.CertificateOrderMarkIssued(ctx, order.ID, me.name, me.token.UUID, s.now()); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if order, err = s.store.CertificateOrderByID(ctx, order.ID); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if order.Status != statusIssued {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("заказ уже обработан, обновите журнал"))
	}
	s.log.Info("certificate issued", slog.Int64("order_id", order.ID), slog.String("by", me.name))
	return &pb.CertificateIssueResponse{Order: order.ToProto(faculty.Label)}, nil
}

// CertificateCancel — отклонить заказ; причину видит студент.
func (s *Service) CertificateCancel(ctx context.Context, req *pb.CertificateCancelRequest) (*pb.CertificateCancelResponse, error) {
	reason := strings.TrimSpace(req.GetReason())
	if reason == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("укажите причину — её увидит студент"))
	}
	if len([]rune(reason)) > maxReasonLength {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("причина — не длиннее 500 символов"))
	}
	order, me, err := s.ownOrder(ctx, req.GetId())
	if err != nil {
		return nil, err
	}
	if order.Status == statusIssued {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("справка уже выдана"))
	}
	if err := s.store.CertificateOrderCancel(ctx, order.ID, reason, me.name); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if order, err = s.store.CertificateOrderByID(ctx, order.ID); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if order.Status != statusCancelled {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("заказ уже обработан, обновите журнал"))
	}
	s.log.Info("certificate cancelled", slog.Int64("order_id", order.ID), slog.String("by", me.name))
	return &pb.CertificateCancelResponse{Order: order.ToProto(faculty.Label)}, nil
}

// ownOrder — заказ, который сотрудник с certificate.post вправе обрабатывать:
// студент его факультета (или все факультеты).
func (s *Service) ownOrder(ctx context.Context, id int64) (*models.CertificateOrder, *actor, error) {
	if err := auth.RequireCan(ctx, auth.SectionCertificate, auth.ActionPost); err != nil {
		return nil, nil, err
	}
	if s.store == nil {
		return nil, nil, errJournalUnavailable
	}
	order, err := s.store.CertificateOrderByID(ctx, id)
	if errors.Is(err, models.ErrCertificateOrderNotFound) {
		return nil, nil, connect.NewError(connect.CodeNotFound, err)
	}
	if err != nil {
		return nil, nil, connect.NewError(connect.CodeInternal, err)
	}
	me, err := s.caller(ctx)
	if err != nil {
		return nil, nil, err
	}
	if order.StudentMdmID == me.id {
		return nil, nil, connect.NewError(connect.CodePermissionDenied, errors.New("нельзя обрабатывать собственную справку"))
	}
	if !me.scope().allows(order.FacultyCode) {
		return nil, nil, errNotYourFaculty
	}
	return order, me, nil
}

// fillStudent — ФИО, группа, зачётка и факультет студента в заказ.
func fillStudent(o *models.CertificateOrder, profile *entity.UserFull) {
	o.StudentName = fullName(profile.GetUser())
	st := profile.GetStudent()
	o.Group = st.GetGroup()
	o.RecordBook = st.GetRecordBook()
	o.FacultyCode = faculty.FromRecordBook(o.RecordBook)
}

func (s *Service) profile(ctx context.Context, studentID int64) (*entity.UserFull, error) {
	resp, err := s.profiles.UserFetchByID(ctx, connect.NewRequest(&mdmpb.UserFetchByIDRequest{Id: studentID}))
	if err != nil {
		return nil, err
	}
	if resp.Msg.GetProfile().GetUser().GetId() != studentID || resp.Msg.GetProfile().GetStudent() == nil {
		return nil, errors.New("empty profile")
	}
	return resp.Msg.GetProfile(), nil
}

func fullName(u *entity.User) string {
	return strings.TrimSpace(u.GetLastName() + " " + u.GetFirstName() + " " + u.GetPatronymic())
}

// CertificateConfirmPickup is independent of the staff-only issue action.
func (s *Service) CertificateConfirmPickup(ctx context.Context, req *pb.CertificateIssueRequest) (*pb.CertificateIssueResponse, error) {
	if s.store == nil {
		return nil, errJournalUnavailable
	}
	me, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	if me.id <= 0 || req.GetId() <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("не удалось определить студента или заказ"))
	}
	if err = s.store.ConfirmPaperPickup(ctx, req.GetId(), me.id, me.name, s.now()); err != nil {
		return nil, connect.NewError(connect.CodeInternal, errors.New("не удалось подтвердить получение"))
	}
	order, err := s.store.CertificateOrderByID(ctx, req.GetId())
	if errors.Is(err, models.ErrCertificateOrderNotFound) || (err == nil && order.StudentMdmID != me.id) {
		return nil, connect.NewError(connect.CodeNotFound, models.ErrCertificateOrderNotFound)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if order.DeliveryMethod != "paper" || order.Status != statusIssued {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("подтвердить можно только получение готовой бумажной справки"))
	}
	return &pb.CertificateIssueResponse{Order: order.ToProto(faculty.Label)}, nil
}
