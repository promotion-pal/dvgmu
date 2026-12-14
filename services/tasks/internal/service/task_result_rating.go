package service

import (
	"context"
	"fmt"
)

func (s *TaskService) RateResult(ctx context.Context, actor, uuid string, version int64, rating int32) (int64, error) {
	id, err := validateTaskLookup(actor, uuid)
	if err != nil {
		return 0, err
	}
	if version <= 0 || rating < 1 || rating > 5 {
		return 0, fmt.Errorf("%w: positive expected_version and a rating from 1 to 5 required", ErrInvalidTask)
	}
	return s.storage.RateResult(ctx, actor, id, version, rating)
}
