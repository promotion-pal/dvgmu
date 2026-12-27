package service

import (
	"context"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
)

type AlertDirectory interface {
	Roster(context.Context, string, int32) ([]string, error)
	Instructors(context.Context, []string) ([]string, error)
	Reviewers(context.Context, models.ChangeReviewStep) ([]Actor, error)
	Author(context.Context, string) (Actor, error)
}

type alertParticipants struct {
	teachers    map[string]bool
	rosters     map[models.Audience][]string
	memberships map[string][]models.SubgroupMembership
}

// Finish the network lookups before reading the final schedule and dated memberships.
func loadAlertParticipants(ctx context.Context, directory AlertDirectory, events []models.Event) (*alertParticipants, error) {
	var instructors []string
	p := &alertParticipants{teachers: map[string]bool{}, rosters: map[models.Audience][]string{}}
	for _, e := range events {
		if !e.Timed() {
			continue
		}
		instructors = append(instructors, e.InstructorIDs()...)
		for _, a := range e.Audiences {
			key := models.Audience{Group: a.Group, Course: a.Course}
			if _, ok := p.rosters[key]; ok {
				continue
			}
			people, err := directory.Roster(ctx, a.Group, a.Course)
			if err != nil {
				return nil, err
			}
			p.rosters[key] = people
		}
	}
	active, err := directory.Instructors(ctx, instructors)
	if err != nil {
		return nil, err
	}
	for _, id := range active {
		p.teachers[id] = true
	}
	return p, nil
}

func (p *alertParticipants) loadMemberships(ctx context.Context, store *storage.Storage, events []models.Event) error {
	var first, last *time.Time
	filter := make(subgroupFilter)
	for _, e := range events {
		if e.Date == nil {
			continue
		}
		filter.add(e.Audiences)
		if first == nil || e.Date.Before(*first) {
			first = e.Date
		}
		if last == nil || e.Date.After(*last) {
			last = e.Date
		}
	}
	if len(filter) == 0 {
		return nil
	}
	rows, err := filter.memberships(ctx, store, *first, *last)
	if err != nil {
		return err
	}
	p.memberships = map[string][]models.SubgroupMembership{}
	for _, m := range rows {
		p.memberships[m.StudentID] = append(p.memberships[m.StudentID], m)
	}
	return nil
}

func (p *alertParticipants) ids(e models.Event) map[string]bool {
	ids := map[string]bool{}
	for _, id := range e.InstructorIDs() {
		if p.teachers[id] {
			ids[id] = true
		}
	}
	for _, a := range e.Audiences {
		student := Actor{Student: true, Groups: []string{a.Group}}
		for _, id := range p.rosters[models.Audience{Group: a.Group, Course: a.Course}] {
			if studentAt(student, p.memberships[id], a, e.Date) {
				ids[id] = true
			}
		}
	}
	delete(ids, "")
	return ids
}
