-- +goose Up
-- Payroll numbers are opaque strings. One person can hold multiple posts
-- sharing the same number or have a different number for each post.
CREATE TABLE payroll_posts (
 id bigserial PRIMARY KEY, source_key varchar(120) NOT NULL UNIQUE,
 user_id bigint NOT NULL REFERENCES users(id), department int NOT NULL CHECK(department>0),
 position int NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
ALTER TABLE payroll_posts
    ADD COLUMN employee_number varchar(80) NOT NULL,
    ADD COLUMN payroll_organization text,
    ADD COLUMN payroll_department text,
    ADD COLUMN payroll_position text,
    ADD CONSTRAINT payroll_posts_payroll_identity CHECK (
        employee_number IS NULL OR (
            btrim(employee_number) <> '' AND employee_number = btrim(employee_number)
            AND coalesce(btrim(payroll_organization),'') <> ''
            AND coalesce(btrim(payroll_department),'') <> ''
            AND coalesce(btrim(payroll_position),'') <> ''
            AND department > 0
        )
    );
CREATE INDEX payroll_posts_payroll_number ON payroll_posts(employee_number) WHERE employee_number IS NOT NULL;


-- Bounds are inclusive payroll months. NULL preserves an undated legacy roster.
ALTER TABLE payroll_posts ADD COLUMN payroll_first varchar(7),
 ADD COLUMN payroll_last varchar(7), ADD COLUMN payroll_legacy_assignment varchar(120),
 ADD CONSTRAINT payroll_period_order CHECK (
   (payroll_first IS NULL OR payroll_first ~ '^[0-9]{4}-(0[1-9]|1[012])$') AND
   (payroll_last IS NULL OR payroll_last ~ '^[0-9]{4}-(0[1-9]|1[012])$') AND
   (payroll_first IS NULL OR payroll_last IS NULL OR payroll_first<=payroll_last)
 );
CREATE UNIQUE INDEX payroll_legacy_key ON payroll_posts(user_id,department,payroll_legacy_assignment)
 WHERE payroll_legacy_assignment IS NOT NULL;

-- +goose Down
DROP TABLE payroll_posts;
