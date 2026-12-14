-- +goose Up
-- Restore update notices suppressed for previously imported revisions.
UPDATE revisions r
SET corrected = true
FROM exchange e
WHERE r.exchange_seq = e.seq AND e.result = 'corrected'
  AND r.active AND NOT r.corrected;
