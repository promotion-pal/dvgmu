package certificate

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/faculty"
	entity "fesmu/contract/mdm/entity"
	mdmpb "fesmu/contract/mdm/service"
	"google.golang.org/protobuf/types/known/structpb"
)

var printLocation = time.FixedZone("VLAT", 10*60*60)

func (s *Service) employeeValues(ctx context.Context, me *actor) map[string]string {
	var departments []string
	for _, code := range me.departments {
		if label := departmentLabels[code]; label != "" {
			departments = append(departments, label)
		}
	}
	slices.Sort(departments)
	values := map[string]string{
		"employee.full_name":  fullName(me.user),
		"employee.last_name":  me.user.GetLastName(),
		"employee.first_name": me.user.GetFirstName(),
		"employee.patronymic": me.user.GetPatronymic(),
		"employee.department": strings.Join(slices.Compact(departments), ", "),
	}
	if s.directory != nil {
		result, err := s.directory.Fetch(ctx, &mdmpb.UserDirectoryFetchRequest{
			UserUuids: []string{me.token.UUID}, ProfileKind: "employee", Limit: 1,
		})
		if err != nil {
			s.log.Warn("certificate: employee position unavailable", "error", err)
		} else if len(result.GetUsers()) == 1 && result.Users[0].GetUuid() == me.token.UUID {
			for _, employee := range result.Users[0].Employees {
				if position := strings.TrimSpace(employee.GetPosition()); position != "" {
					values["employee.position"] = position
					break
				}
			}
		}
	}
	return values
}

func addOrderValues(values map[string]string, o *models.CertificateOrder) {
	values["order.id"] = strconv.FormatInt(o.ID, 10)
	values["order.date"] = o.CreatedAt.In(printLocation).Format("02.01.2006")
	values["order.copies"] = strconv.Itoa(int(o.Copies))
	values["order.delivery"] = "Бумажная"
	if o.DeliveryMethod == "electronic" {
		values["order.delivery"] = "Электронная"
	}
	values["order.author"] = o.OrderedBy
	values["order.task_number"] = o.TaskNumber
	values["order.group"] = o.Group
	values["order.record_book"] = o.RecordBook
	values["order.faculty"] = faculty.Label(o.FacultyCode)
	values["registry.number"] = o.RegistryNumber
	values["registry.date"] = o.RegisteredAt.In(printLocation).Format("02.01.2006")
}

func certificateFileName(order *models.CertificateOrder) string {
	return "Справка_" + order.RegistryNumber + ".pdf"
}

func (s *Service) render(ctx context.Context, profile *entity.UserFull, order *models.CertificateOrder, attributes map[string]string, manual *structpb.Struct) ([]byte, error) {
	if s.documents == nil {
		return nil, errTemplatesUnavailable
	}
	addOrderValues(attributes, order)
	pdf, err := s.documents.render(ctx, profile, printValues{
		Preview:   order.RegistryNumber == "",
		ServiceID: order.ServiceID, VersionID: order.VersionID, Context: attributes, Manual: manual,
	})
	if err != nil && connect.CodeOf(err) == connect.CodeUnknown {
		s.log.Error("certificate generation failed", "error", err)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("не удалось сформировать документ"))
	}
	return pdf, err
}

func (s *Service) renderAndSave(ctx context.Context, profile *entity.UserFull, me *actor, order *models.CertificateOrder, manual *structpb.Struct) ([]byte, error) {
	var attributes map[string]string
	if order.RegistryNumber == "" {
		attributes = s.employeeValues(ctx, me)
	}
	pdf, err := s.store.CertificateOrderPrint(ctx, order, me.name, s.now(), func(current *models.CertificateOrder) ([]byte, error) {
		return s.render(ctx, profile, current, attributes, manual)
	})
	if errors.Is(err, models.ErrCertificateCancelled) {
		return nil, connect.NewError(connect.CodeFailedPrecondition, err)
	}
	if err != nil && connect.CodeOf(err) == connect.CodeUnknown {
		s.log.Error("certificate registration failed", "error", err)
		return nil, errJournalUnavailable
	}
	return pdf, err
}
