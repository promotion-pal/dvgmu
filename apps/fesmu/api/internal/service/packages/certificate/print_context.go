package certificate

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	"dvgmu/api/internal/domain/models"
	"dvgmu/api/internal/faculty"
	pb "fesmu/contract/fesmu/service/v1"
	fileenum "fesmu/contract/file/enum"
	entity "fesmu/contract/mdm/entity"
	mdmpb "fesmu/contract/mdm/service"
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

func (s *Service) renderAndSave(ctx context.Context, log *slog.Logger, profile *entity.UserFull, me *actor, order *models.CertificateOrder, values printValues) (*renderedDoc, *pb.CertificateOrderResponse, error) {
	if s.study == nil || order.Type != fileenum.FileGenerateType_FILE_GENERATE_TYPE_WORD_GEN_STUDY_CERTIFICATE {
		doc, failed := s.render(ctx, log, profile, order.Type, values)
		if failed != nil {
			return nil, failed, nil
		}
		if order.ID == 0 {
			return doc, nil, s.store.CertificateOrderCreate(ctx, order)
		}
		return doc, nil, s.store.CertificateOrderMarkReady(ctx, order.ID, me.name, s.now())
	}
	values.Context = s.employeeValues(ctx, me)
	var doc *renderedDoc
	var failed *pb.CertificateOrderResponse
	err := s.store.CertificateOrderPrint(ctx, order, me.name, s.now(), func(current *models.CertificateOrder) (bool, error) {
		addOrderValues(values.Context, current)
		doc, failed = s.render(ctx, log, profile, current.Type, values)
		if failed != nil {
			return false, errors.New(failed.Message)
		}
		return doc.template, nil
	})
	return doc, failed, err
}
