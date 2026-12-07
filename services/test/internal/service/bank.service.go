package service

import (
	"context"
	"fmt"
	"math/rand"
	"strings"
	"time"

	"dvgmu/test/internal/domain/models"
	"dvgmu/test/internal/utils"
)

const (
	bankMaxSections  = 100
	bankMaxTopics    = 100
	bankMaxQuestions = 10000
	bankMaxTestSize  = 500
)

type BankList struct {
	Banks    []models.TestBank
	Variants []models.BankVariant
}

func (s *TestService) BanksList(ctx context.Context, userID int64) (BankList, error) {
	types, err := s.managedTestTypes(ctx, userID)
	if err != nil {
		return BankList{}, err
	}
	banks, err := s.storage.BanksList(ctx, types)
	if err != nil {
		return BankList{}, err
	}
	ids := make([]int64, 0, len(banks))
	for i := range banks {
		ids = append(ids, banks[i].ID)
	}
	variants, err := s.storage.BankVariantsList(ctx, ids)
	if err != nil {
		return BankList{}, err
	}
	return BankList{Banks: banks, Variants: variants}, nil
}

func (s *TestService) BankSave(ctx context.Context, userID int64, bank models.TestBank) (*models.TestBank, error) {
	if bank.ID > 0 {
		current, err := s.storage.BankFetch(ctx, bank.ID)
		if err != nil {
			return nil, err
		}
		if err := s.requireTestManager(ctx, userID, current.Type); err != nil {
			return nil, err
		}
		bank.OwnerUserID = current.OwnerUserID
	} else {
		bank.OwnerUserID = userID
	}
	if err := validateBank(&bank); err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	if bank.ID == 0 {
		bank.CreatedAt = now
	}
	bank.UpdatedAt = now
	if err := s.requireTestManager(ctx, userID, bank.Type); err != nil {
		return nil, err
	}
	if err := s.storage.BankSave(ctx, &bank); err != nil {
		return nil, err
	}
	return &bank, nil
}

func (s *TestService) BankDelete(ctx context.Context, userID, bankID, revision int64) error {
	bank, err := s.storage.BankFetch(ctx, bankID)
	if err != nil {
		return err
	}
	if err := s.requireTestManager(ctx, userID, bank.Type); err != nil {
		return err
	}
	return s.storage.BankDelete(ctx, bankID, revision)
}

func (s *TestService) BankGenerate(ctx context.Context, userID, bankID, revision int64) ([]models.BankVariant, error) {
	bank, err := s.storage.BankFetch(ctx, bankID)
	if err != nil {
		return nil, err
	}
	if err := s.requireTestManager(ctx, userID, bank.Type); err != nil {
		return nil, err
	}
	if err := validateBank(bank); err != nil {
		return nil, err
	}
	plans, err := bankPublicationPlans(bank)
	if err != nil {
		return nil, err
	}
	tests := make([]models.Test, 0, len(plans))
	now := time.Now().UTC()
	for i, plan := range plans {
		questions := make([]QuestionInput, 0, plan.questionCount())
		for _, question := range plan.questions {
			item := QuestionInput{Prompt: question.Prompt, Options: make([]OptionInput, 0, len(question.Options))}
			for _, option := range question.Options {
				item.Options = append(item.Options, OptionInput{Text: option.Text, IsCorrect: option.IsCorrect})
			}
			questions = append(questions, item)
		}
		title := plan.title
		if !plan.ready {
			title = bankVariantTitle(*bank, plan.variantNumber)
		}
		generated, err := prepareTest(TestInput{
			Title: title, Discipline: bank.Discipline, FacultyCode: bank.FacultyCode, Course: bank.Course,
			ExcellentFromPercent: bank.ExcellentFromPercent, GoodFromPercent: bank.GoodFromPercent,
			SatisfactoryFromPercent: bank.SatisfactoryFromPercent, Type: bank.Type, ExamKind: bank.ExamKind, Questions: questions,
		})
		if err != nil {
			return nil, fmt.Errorf("%w: сформированный вариант %d: %v", utils.ErrInvalidTest, i+1, err)
		}
		generated.OwnerUserID = bank.OwnerUserID
		generated.CreatedAt, generated.UpdatedAt = now, now
		tests = append(tests, *generated)
	}
	return s.storage.BankGenerate(ctx, bankID, revision, tests, bank.DurationMinutes)
}

type bankPublication struct {
	title         string
	questions     []models.BankQuestion
	ready         bool
	variantNumber int
}

func (p bankPublication) questionCount() int { return len(p.questions) }

func bankPublicationPlans(bank *models.TestBank) ([]bankPublication, error) {
	var ordinary []models.BankSection
	plans := make([]bankPublication, 0, len(bank.Sections)+int(bank.VariantCount))
	for _, section := range bank.Sections {
		pool := bankSectionQuestions(section)
		if section.ReadyVariant {
			plans = append(plans, bankPublication{title: section.Name, questions: pool, ready: true})
			continue
		}
		ordinary = append(ordinary, section)
	}
	if len(ordinary) == 0 {
		return plans, nil
	}
	for variant := 0; variant < int(bank.VariantCount); variant++ {
		selected := make([]models.BankQuestion, 0)
		for _, section := range ordinary {
			pool := bankSectionQuestions(section)
			order := rand.Perm(len(pool))
			for _, index := range order[:int(section.Quota)] {
				selected = append(selected, pool[index])
			}
		}
		if len(selected) == 0 || len(selected) > bankMaxTestSize {
			return nil, utils.ErrInvalidTest
		}
		plans = append(plans, bankPublication{questions: selected, variantNumber: variant + 1})
	}
	return plans, nil
}

func bankVariantTitle(bank models.TestBank, index int) string {
	base := strings.TrimSpace(bank.Title)
	if bank.AcademicYear != "" {
		season := map[string]string{"winter": "зима", "summer": "лето"}[bank.Season]
		if season != "" {
			base = strings.TrimSpace(bank.AcademicYear + " " + bank.Title + " · " + season)
		}
	}
	return fmt.Sprintf("%s · Вариант %02d", base, index)
}

func validateBank(bank *models.TestBank) error {
	bank.Title = strings.TrimSpace(bank.Title)
	bank.Type = strings.TrimSpace(strings.ToLower(bank.Type))
	bank.ExamKind = strings.TrimSpace(strings.ToLower(bank.ExamKind))
	bank.Specialty = strings.TrimSpace(bank.Specialty)
	bank.AcademicYear = strings.TrimSpace(bank.AcademicYear)
	bank.Season = strings.TrimSpace(strings.ToLower(bank.Season))
	if bank.Title == "" || len(bank.Title) > 255 || bank.Specialty == "" || len(bank.Specialty) > 255 ||
		(bank.Type != "current" && bank.Type != "exam") || !validCourse(bank.FacultyCode, bank.Course) {
		return utils.ErrInvalidTest
	}
	if _, _, err := normalizeDiscipline(bank.Discipline, ""); err != nil {
		return err
	}
	if bank.Type == "current" && bank.ExamKind != "" || bank.Type == "exam" && bank.ExamKind != "gia" && bank.ExamKind != "pre_exam" {
		return utils.ErrInvalidTest
	}
	if bank.VariantCount == 0 {
		bank.VariantCount = 1
	}
	if bank.DurationMinutes == 0 {
		bank.DurationMinutes = 20
	}
	if bank.ExcellentFromPercent == 0 && bank.GoodFromPercent == 0 && bank.SatisfactoryFromPercent == 0 {
		bank.ExcellentFromPercent, bank.GoodFromPercent, bank.SatisfactoryFromPercent = 90, 80, 70
	}
	if bank.VariantCount < 1 || bank.VariantCount > 100 || bank.DurationMinutes < 1 || bank.DurationMinutes > 600 ||
		bank.ExcellentFromPercent < 1 || bank.ExcellentFromPercent > 100 || bank.GoodFromPercent < 1 || bank.GoodFromPercent > 100 ||
		bank.SatisfactoryFromPercent < 1 || bank.SatisfactoryFromPercent > 100 ||
		bank.ExcellentFromPercent <= bank.GoodFromPercent || bank.GoodFromPercent <= bank.SatisfactoryFromPercent {
		return utils.ErrInvalidTest
	}
	if bank.AcademicYear == "" || len(bank.AcademicYear) > 16 || bank.Season != "winter" && bank.Season != "summer" {
		return utils.ErrInvalidTest
	}
	if len(bank.Sections) == 0 || len(bank.Sections) > bankMaxSections {
		return utils.ErrInvalidTest
	}
	sectionNames := make(map[string]bool)
	totalQuestions, ordinaryQuota := 0, 0
	hasOrdinary := false
	for si := range bank.Sections {
		section := &bank.Sections[si]
		section.Name = strings.TrimSpace(section.Name)
		key := strings.ToLower(section.Name)
		if key == "" || sectionNames[key] || len(section.Topics) == 0 || len(section.Topics) > bankMaxTopics {
			return utils.ErrInvalidTest
		}
		sectionNames[key] = true
		pool := bankSectionQuestions(*section)
		if section.ReadyVariant {
			if len(pool) == 0 || len(pool) > bankMaxTestSize {
				return utils.ErrInvalidTest
			}
			section.Quota = int32(len(pool))
		} else {
			hasOrdinary = true
			if section.Quota < 0 || int(section.Quota) > len(pool) {
				return utils.ErrInvalidTest
			}
			ordinaryQuota += int(section.Quota)
		}
		totalQuestions += len(pool)
		topicNames := make(map[string]bool)
		for ti := range section.Topics {
			topic := &section.Topics[ti]
			topic.Name = strings.TrimSpace(topic.Name)
			topicKey := strings.ToLower(topic.Name)
			if topicKey == "" || topicNames[topicKey] || len(topic.Questions) == 0 {
				return utils.ErrInvalidTest
			}
			topicNames[topicKey] = true
			for qi := range topic.Questions {
				question := &topic.Questions[qi]
				question.Prompt = strings.TrimSpace(question.Prompt)
				if question.Prompt == "" || len(question.Options) < 2 || len(question.Options) > 30 {
					return utils.ErrInvalidTest
				}
				correct := 0
				for oi := range question.Options {
					question.Options[oi].Text = strings.TrimSpace(question.Options[oi].Text)
					if question.Options[oi].Text == "" {
						return utils.ErrInvalidTest
					}
					if question.Options[oi].IsCorrect {
						correct++
					}
				}
				if correct != 1 {
					return utils.ErrInvalidTest
				}
			}
		}
	}
	if totalQuestions > bankMaxQuestions || ordinaryQuota > bankMaxTestSize || hasOrdinary && ordinaryQuota == 0 {
		return utils.ErrInvalidTest
	}
	return nil
}

func bankSectionQuestions(section models.BankSection) []models.BankQuestion {
	pool := make([]models.BankQuestion, 0)
	for _, topic := range section.Topics {
		pool = append(pool, topic.Questions...)
	}
	return pool
}
