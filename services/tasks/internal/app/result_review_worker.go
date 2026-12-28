package app

import (
	"context"
	"time"
)

func (a *App) RunResultReviewWorker(ctx context.Context) {
	go a.groups.run(ctx)
	const (
		interval     = time.Minute
		batchTimeout = 15 * time.Second
		batchSize    = 100
	)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for ctx.Err() == nil {
		for ctx.Err() == nil {
			batchCtx, cancel := context.WithTimeout(ctx, batchTimeout)
			closed, err := a.taskStore.CloseExpiredResultReviews(batchCtx, batchSize)
			cancel()
			if err != nil {
				if ctx.Err() == nil {
					a.log.Error("closing expired task result reviews failed", "error", err)
				}
				break
			}
			if closed < batchSize {
				break
			}
		}

		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
