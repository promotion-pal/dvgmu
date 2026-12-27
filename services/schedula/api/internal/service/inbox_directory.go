package service

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
)

type AlertDirectory interface {
	Roster(context.Context, string, int32) ([]string, error)
	Instructors(context.Context, []string) ([]string, error)
	Reviewers(context.Context, models.ChangeReviewStep) ([]Actor, error)
	Author(context.Context, string) (Actor, error)
}

// Resolve a cohort once per delivery, even for an entire semester.
func (s *Service) participants(ctx context.Context, directory AlertDirectory, events []models.Event, visit func(string, int)) error {
	var instructors []string
	var first, last *time.Time
	filter := make(subgroupFilter)
	for _, e := range events {
		if !e.Timed() {
			continue
		}
		instructors = append(instructors, e.InstructorIDs()...)
		filter.add(e.Audiences)
		if first == nil || e.Date.Before(*first) {
			first = e.Date
		}
		if last == nil || e.Date.After(*last) {
			last = e.Date
		}
	}
	if first == nil {
		return nil
	}
	active, err := directory.Instructors(ctx, instructors)
	if err != nil {
		return err
	}
	teachers := map[string]bool{}
	for _, id := range active {
		teachers[id] = true
	}
	rows, err := filter.memberships(ctx, s.store, *first, *last)
	if err != nil {
		return err
	}
	memberships := map[string][]models.SubgroupMembership{}
	for _, m := range rows {
		memberships[m.StudentID] = append(memberships[m.StudentID], m)
	}
	rosters := map[models.Audience][]string{}
	for i, e := range events {
		if !e.Timed() {
			continue
		}
		ids := map[string]bool{}
		for _, id := range e.InstructorIDs() {
			if teachers[id] {
				ids[id] = true
			}
		}
		for _, a := range e.Audiences {
			key := models.Audience{Group: a.Group, Course: a.Course}
			people, ok := rosters[key]
			if !ok {
				people, err = directory.Roster(ctx, a.Group, a.Course)
				if err != nil {
					return err
				}
				rosters[key] = people
			}
			student := Actor{Student: true, Groups: []string{a.Group}}
			for _, id := range people {
				if studentAt(student, memberships[id], a, e.Date) {
					ids[id] = true
				}
			}
		}
		delete(ids, "")
		for id := range ids {
			visit(id, i)
		}
	}
	return nil
}
