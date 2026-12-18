package service

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"time"

	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

type documentScenario struct {
	scenario *api.DocumentScenario
	sources  []*api.DocumentSource
}

func source(key, label, kind string, example any, fallback bool) *api.DocumentSource {
	value, err := structpb.NewValue(example)
	if err != nil {
		panic(err)
	}
	return &api.DocumentSource{Key: key, Label: label, Type: kind, Example: value, AllowFallback: fallback}
}

func systemSources() []*api.DocumentSource {
	return []*api.DocumentSource{
		source("system.today", "Система · Текущая дата", "date", nil, false),
		source("system.year", "Система · Текущий год", "number", nil, false),
	}
}

func profileSources() []*api.DocumentSource {
	return append(systemSources(),
		source("mdm.full_name", "Получатель · ФИО", "text", "Иванов Иван Иванович", false),
		source("mdm.last_name", "Получатель · Фамилия", "text", "Иванов", false),
		source("mdm.first_name", "Получатель · Имя", "text", "Иван", false),
		source("mdm.middle_name", "Получатель · Отчество", "text", "Иванович", false),
		source("mdm.birthday", "Получатель · Дата рождения", "date", "2004-02-20", false),
		source("mdm.group", "Получатель · Группа", "text", "301", false),
		source("mdm.record_book", "Получатель · Зачётная книжка", "text", "1024001", false),
	)
}

func studySources() []*api.DocumentSource {
	funding := source("study.funding", "Обучение · Финансирование", "choice", "budget", false)
	funding.Options = []*api.DocumentOption{{Code: "budget", Label: "Бюджет"}, {Code: "contract", Label: "Договор"}}
	return append(profileSources(),
		funding,
		source("study.course", "Обучение · Курс", "number", 3, true),
		source("study.specialty", "Обучение · Специальность", "text", "31.05.01 Лечебное дело", false),
		source("study.attendanceForm", "Обучение · Форма обучения", "text", "очной", false),
		source("study.attendanceFormAccusative", "Обучение · Форма в винительном падеже", "text", "очную", false),
		source("study.startDate", "Обучение · Начало обучения", "date", "2024-09-01", false),
		source("study.endDate", "Обучение · Окончание обучения", "date", "2030-06-30", false),
		source("study.normativeTerm", "Обучение · Нормативный срок", "text", "6 лет", false),
		source("study.fundingSource", "Обучение · Источник финансирования", "text", "федерального бюджета", false),
		source("study.signature", "Обучение · Должность подписанта", "text", "Декан лечебного факультета", true),
		source("study.dean", "Обучение · Декан", "text", "Петров П. П.", true),
	)
}

func certificateSources() []*api.DocumentSource {
	return append(studySources(),
		source("certificate.certificateNumber", "Справка · Номер", "text", "123/01", true),
		source("certificate.certificateDate", "Справка · Дата", "date", "2026-09-02", true),
		source("certificate.incomingNumber", "Справка · Номер запроса", "text", "107", true),
		source("certificate.incomingDate", "Справка · Дата запроса", "date", "2026-09-01", true),
		source("certificate.orderNumber", "Справка · Номер приказа", "text", "42", true),
		source("certificate.orderDate", "Справка · Дата приказа", "date", "2024-08-25", true),
		source("certificate.basis", "Справка · Основание выдачи", "multiline", "Зачисление в число студентов", true),
		source("certificate.scholarship", "Справка · Стипендия", "boolean", true, true),
	)
}

func documentCatalog() ([]documentScenario, error) {
	var catalog []documentScenario
	add := func(module, moduleLabel, scenario, scenarioLabel, purpose, purposeLabel string, sources []*api.DocumentSource) {
		target := &api.DocumentTarget{Module: module, Scenario: scenario, Purpose: purpose}
		catalog = append(catalog, documentScenario{&api.DocumentScenario{Target: target, ModuleLabel: moduleLabel, ScenarioLabel: scenarioLabel, PurposeLabel: purposeLabel}, sources})
	}
	add("certificates", "Справки", "study", "Справка об обучении", "main", "Основной документ", certificateSources())
	kind := source("form.kind", "Форма заявки · Виды документов", "multi", []any{"copy"}, false)
	kind.Options = []*api.DocumentOption{{Code: "copy", Label: "Копия"}, {Code: "original", Label: "Оригинал"}}
	task := append(studySources(),
		source("task.number", "Заявка · Номер", "text", "З-123", false),
		source("task.registered", "Заявка · Дата регистрации", "date", "2026-09-01", false),
		source("form.reason", "Форма заявки · Причина", "text", "Для предъявления по месту требования", false), kind)
	add("tasks", "Заявки", "example", "Пример заявки", "application", "Заявление", task)
	add("tasks", "Заявки", "example", "Пример заявки", "letter", "Сопроводительное письмо", task)
	dormitory := append(profileSources(),
		source("dormitory.room", "Заселение · Комната", "text", "205", false),
		source("dormitory.address", "Заселение · Адрес", "text", "ул. Примерная, 1", false),
		source("dormitory.start", "Заселение · Начало проживания", "date", "2026-09-01", false),
		source("dormitory.end", "Заселение · Окончание проживания", "date", "2027-06-30", false))
	add("dormitory", "Общежитие", "checkin", "Заселение", "contract", "Договор", dormitory)
	add("dormitory", "Общежитие", "checkin", "Заселение", "application", "Заявление", dormitory)
	return extendDocumentCatalog(catalog, os.Getenv("TASKS_DOCUMENT_CATALOG"))
}

func extendDocumentCatalog(catalog []documentScenario, raw string) ([]documentScenario, error) {
	if raw == "" {
		return catalog, nil
	}
	var extra api.ListDocumentScenariosResponse
	if err := protojson.Unmarshal([]byte(raw), &extra); err != nil {
		return nil, fmt.Errorf("TASKS_DOCUMENT_CATALOG: %w", err)
	}
	for _, item := range extra.Scenarios {
		t := item.Target
		if t == nil || !documentFieldName.MatchString(t.Module) || strings.ToLower(t.Module) != t.Module || strings.HasPrefix(t.Module, "_") ||
			!catalogCodePattern.MatchString(t.Scenario) || !catalogCodePattern.MatchString(t.Purpose) ||
			!validCatalogName(item.ModuleLabel) || !validCatalogName(item.ScenarioLabel) || !validCatalogName(item.PurposeLabel) {
			return nil, fmt.Errorf("TASKS_DOCUMENT_CATALOG: invalid scenario")
		}
		if _, err := findSources(catalog, t); err == nil {
			return nil, fmt.Errorf("TASKS_DOCUMENT_CATALOG: duplicate target %v", t)
		}
		keys := map[string]bool{}
		for _, src := range item.Sources {
			group, code, ok := strings.Cut(src.Key, ".")
			if !ok || !documentFieldName.MatchString(group) || !documentOptionCode.MatchString(code) || group == "system" || keys[src.Key] {
				return nil, fmt.Errorf("TASKS_DOCUMENT_CATALOG: invalid source %q", src.Key)
			}
			keys[src.Key] = true
			f := &api.DocumentField{Name: "example", Label: src.Label, Source: src.Key, Type: src.Type, Options: src.Options, Example: src.Example}
			if err := validateDocumentFields([]*api.DocumentField{f}, []*api.DocumentSource{src}); err != nil {
				return nil, fmt.Errorf("TASKS_DOCUMENT_CATALOG: %w", err)
			}
		}
		sources := append(systemSources(), item.Sources...)
		item.Sources = nil
		catalog = append(catalog, documentScenario{item, sources})
	}
	return catalog, nil
}

func (DocumentTemplates) ListScenarios() (*api.ListDocumentScenariosResponse, error) {
	catalog, err := documentCatalog()
	if err != nil {
		return nil, err
	}
	out := &api.ListDocumentScenariosResponse{}
	for _, entry := range catalog {
		out.Scenarios = append(out.Scenarios, entry.scenario)
	}
	return out, nil
}

func findSources(catalog []documentScenario, target *api.DocumentTarget) ([]*api.DocumentSource, error) {
	for _, entry := range catalog {
		if proto.Equal(entry.scenario.Target, target) {
			return entry.sources, nil
		}
	}
	return nil, invalidDocument("выберите доступный сценарий и назначение документа")
}

func (DocumentTemplates) Sources(target *api.DocumentTarget) ([]*api.DocumentSource, error) {
	if target == nil || proto.Equal(target, &api.DocumentTarget{}) {
		return systemSources(), nil
	}
	catalog, err := documentCatalog()
	if err != nil {
		return nil, err
	}
	return findSources(catalog, target)
}

func scenarioFields(draft *api.DocumentDraft, binding *api.ScenarioBinding, sources []*api.DocumentSource) ([]*api.DocumentField, error) {
	fields := make([]*api.DocumentField, 0, len(draft.Fields))
	used := 0
	for _, original := range draft.Fields {
		if original == nil {
			return nil, invalidDocument("поле не задано")
		}
		f := proto.CloneOf(original)
		if key, ok := binding.Sources[f.Name]; ok {
			if key != f.Source {
				f.DefaultValue = nil
				if key == "manual" {
					f.Fallback = false
				}
			}
			f.Source = key
			used++
		}
		fields = append(fields, f)
	}
	if used != len(binding.Sources) {
		return nil, invalidDocument("есть привязка неизвестного поля")
	}
	if err := validateDocumentFields(fields, sources); err != nil {
		return nil, err
	}
	return fields, nil
}

func freezeScenarios(draft *api.DocumentDraft) error {
	if len(draft.Scenarios) == 0 {
		return validateDocumentFields(draft.Fields, systemSources())
	}
	catalog, err := documentCatalog()
	if err != nil {
		return err
	}
	seen := map[[3]string]bool{}
	for _, b := range draft.Scenarios {
		t := b.GetTarget()
		key := [3]string{t.GetModule(), t.GetScenario(), t.GetPurpose()}
		if seen[key] {
			return invalidDocument("сценарий повторяется")
		}
		seen[key] = true
		sources, err := findSources(catalog, t)
		if err != nil {
			return err
		}
		fields, err := scenarioFields(draft, b, sources)
		if err != nil {
			return invalidDocument(fmt.Sprintf("%s / %s / %s — %v", key[0], key[1], key[2], err))
		}
		b.Snapshot = nil
		for _, src := range sources {
			if slices.ContainsFunc(fields, func(f *api.DocumentField) bool { return f.Source == src.Key }) {
				b.Snapshot = append(b.Snapshot, src)
			}
		}
	}
	return nil
}

func supplySystemValues(fields []*api.DocumentField, input *structpb.Struct, now time.Time) (*structpb.Struct, error) {
	values := &structpb.Struct{Fields: map[string]*structpb.Value{}}
	for key, value := range input.GetFields() {
		if key == "system.today" || key == "system.year" {
			return nil, invalidDocument("системные поля заполняет сервер")
		}
		values.Fields[key] = value
	}
	for _, f := range fields {
		switch f.Source {
		case "system.today":
			values.Fields[f.Source] = structpb.NewStringValue(now.Format(time.DateOnly))
		case "system.year":
			values.Fields[f.Source] = structpb.NewNumberValue(float64(now.Year()))
		}
	}
	return values, nil
}
