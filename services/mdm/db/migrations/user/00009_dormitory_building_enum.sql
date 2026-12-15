-- +goose Up
ALTER TABLE dormitory_profiles
    ALTER COLUMN building TYPE SMALLINT
    USING CASE building
        WHEN '2 общежитие' THEN 2
        WHEN '3 общежитие' THEN 3
        WHEN '4 общежитие' THEN 4
        WHEN '2' THEN 2
        WHEN '3' THEN 3
        WHEN '4' THEN 4
        ELSE NULL
    END;

-- +goose Down
ALTER TABLE dormitory_profiles
    ALTER COLUMN building TYPE VARCHAR(255)
    USING CASE building
        WHEN 2 THEN '2 общежитие'
        WHEN 3 THEN '3 общежитие'
        WHEN 4 THEN '4 общежитие'
        ELSE ''
    END;
