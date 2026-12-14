package storage

import (
	"context"
	"errors"
	"fmt"

	"dvgmu/tasks/internal/domain/models"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrInvalidAutoPriority = errors.New("проверьте условия и приоритеты правил")

func (s *ServiceSettingsStorage) GetAutoPriorityRules(ctx context.Context, serviceID int64) (*api.AutoPriorityRules, error) {
	var service models.Service
	if err := s.db.WithContext(ctx).Select("auto_priority_rules").Take(&service, serviceID).Error; err != nil {
		return nil, err
	}
	config := &api.AutoPriorityRules{}
	if err := protojson.Unmarshal([]byte(service.AutoPriorityRules), config); err != nil {
		return nil, fmt.Errorf("decode auto-priority rules: %w", err)
	}
	return config, nil
}

func (s *ServiceSettingsStorage) UpdateAutoPriorityRules(ctx context.Context, serviceID int64, config *api.AutoPriorityRules) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&service, serviceID).Error; err != nil {
			return err
		}
		if len(config.GetRules()) > 20 {
			return ErrInvalidAutoPriority
		}
		if len(config.GetRules()) > 0 {
			form, err := readServiceForm(tx, serviceID)
			if err != nil {
				return err
			}
			fields, err := autoPriorityFields(form.Schema)
			if err != nil {
				return err
			}
			for _, rule := range config.Rules {
				if !validAutoPriorityRule(rule, fields) {
					return ErrInvalidAutoPriority
				}
				active, err := lockAutoPriority(tx, rule.PriorityId)
				if err != nil {
					return err
				}
				if !active {
					return ErrInvalidAutoPriority
				}
			}
		}
		data, err := protojson.Marshal(config)
		if err != nil {
			return err
		}
		return tx.Model(&service).Update("auto_priority_rules", string(data)).Error
	})
}

func autoPriorityFields(schema string) (map[string]*entity.FormField, error) {
	form := &entity.ServiceFormSchema{}
	if err := protojson.Unmarshal([]byte(schema), form); err != nil {
		return nil, fmt.Errorf("decode form for auto-priority: %w", err)
	}
	fields := make(map[string]*entity.FormField, len(form.Fields))
	for _, field := range form.Fields {
		fields[field.Code] = field
	}
	return fields, nil
}

func validAutoPriorityRule(rule *api.AutoPriorityRule, fields map[string]*entity.FormField) bool {
	if rule.GetPriorityId() <= 0 || len(rule.GetConditions()) == 0 || len(rule.GetConditions()) > 8 {
		return false
	}
	for _, condition := range rule.Conditions {
		field := fields[condition.GetFieldCode()]
		switch value := condition.GetValue().(type) {
		case *api.AutoPriorityCondition_OptionCode:
			if field.GetType() != entity.FormFieldType_FORM_FIELD_TYPE_SINGLE_CHOICE &&
				field.GetType() != entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE {
				return false
			}
			found := false
			for _, option := range field.GetChoice().GetOptions() {
				if option.GetCode() == value.OptionCode {
					found = true
					break
				}
			}
			if !found {
				return false
			}
		case *api.AutoPriorityCondition_BooleanValue:
			if field.GetType() != entity.FormFieldType_FORM_FIELD_TYPE_BOOLEAN {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func autoPriorityMatches(rule *api.AutoPriorityRule, values map[string]*structpb.Value) bool {
	for _, condition := range rule.Conditions {
		value := values[condition.FieldCode]
		switch expected := condition.Value.(type) {
		case *api.AutoPriorityCondition_BooleanValue:
			actual, exists := value.GetKind().(*structpb.Value_BoolValue)
			if !exists || actual.BoolValue != expected.BooleanValue {
				return false
			}
		case *api.AutoPriorityCondition_OptionCode:
			if value.GetStringValue() == expected.OptionCode {
				continue
			}
			found := false
			for _, item := range value.GetListValue().GetValues() {
				if item.GetStringValue() == expected.OptionCode {
					found = true
					break
				}
			}
			if !found {
				return false
			}
		}
	}
	return true
}

func lockAutoPriority(tx *gorm.DB, id int64) (bool, error) {
	var priority models.Priority
	err := tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).Where("active").Take(&priority, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	return err == nil, err
}

func resolveAutoPriority(tx *gorm.DB, configJSON, schema, valuesJSON string, fallback int64) (int64, error) {
	config := &api.AutoPriorityRules{}
	if err := protojson.Unmarshal([]byte(configJSON), config); err != nil {
		return 0, fmt.Errorf("decode auto-priority rules: %w", err)
	}
	if len(config.Rules) == 0 {
		return fallback, nil
	}
	fields, err := autoPriorityFields(schema)
	if err != nil {
		return 0, err
	}
	values := &structpb.Struct{}
	if err := protojson.Unmarshal([]byte(valuesJSON), values); err != nil {
		return 0, fmt.Errorf("decode task answers for auto-priority: %w", err)
	}
	for _, rule := range config.Rules {
		if !validAutoPriorityRule(rule, fields) || !autoPriorityMatches(rule, values.Fields) {
			continue
		}
		active, err := lockAutoPriority(tx, rule.PriorityId)
		if err != nil {
			return 0, err
		}
		if active {
			return rule.PriorityId, nil
		}
	}
	return fallback, nil
}
