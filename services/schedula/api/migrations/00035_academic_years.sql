-- +goose Up
ALTER TABLE terms ADD COLUMN academic_year integer NOT NULL DEFAULT 0,
    ADD CONSTRAINT terms_academic_year_dates CHECK (
        academic_year = 0 OR (
            academic_year BETWEEN 1900 AND 9998
            AND date_from = make_date(academic_year, 9, 1)
            AND date_to = make_date(academic_year + 1, 8, 31)
        )
    );

ALTER TABLE terms DROP CONSTRAINT terms_daterange_excl,
    ADD COLUMN separate_archive boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT terms_separate_archive CHECK (NOT separate_archive OR academic_year = 0),
    ADD CONSTRAINT terms_daterange_excl EXCLUDE USING gist (daterange(date_from, date_to, '[]') WITH &&) WHERE (NOT separate_archive);

-- +goose Down
ALTER TABLE terms DROP CONSTRAINT terms_daterange_excl,
    DROP COLUMN separate_archive,
    ADD CONSTRAINT terms_daterange_excl EXCLUDE USING gist (daterange(date_from, date_to, '[]') WITH &&);
ALTER TABLE terms DROP COLUMN academic_year;
