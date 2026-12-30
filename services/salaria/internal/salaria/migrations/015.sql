-- +goose Up
-- Source IDs are immutable per stream. The original source version is also
-- retained in the serialized document, independent of the portal revision.
CREATE TABLE xlsx_sources (
 source_id text PRIMARY KEY, doc text NOT NULL UNIQUE
);
CREATE TABLE xlsx_log (
 seq bigserial PRIMARY KEY, recorded timestamptz NOT NULL DEFAULT statement_timestamp(),
 batch text NOT NULL, actor uuid NOT NULL, unit text REFERENCES units,
 period text NOT NULL, sheet_index integer NOT NULL, start_row integer NOT NULL,
 status text NOT NULL CHECK(status IN ('published','corrected','duplicate','error')),
 reason text NOT NULL, doc text NOT NULL, version bigint NOT NULL, source_version bigint NOT NULL
);
CREATE INDEX xlsx_log_actor ON xlsx_log(actor,seq DESC);
CREATE INDEX xlsx_log_unit ON xlsx_log(unit,seq DESC);
