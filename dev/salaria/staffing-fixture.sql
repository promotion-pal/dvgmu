-- Synthetic sectors and appointments for the local IT department only.
WITH names(sector, name) AS (
    VALUES ('1', 'Сектор системного администрирования'),
           ('2', 'Сектор разработки и сопровождения информационных систем'),
           ('3', 'Сектор эксплуатации компьютерной техники'),
           ('4', 'Сектор технической поддержки пользователей')
)
INSERT INTO staffing_sectors(unit, period, sector, name)
SELECT 'it', to_char(month, 'YYYY-MM'), names.sector, names.name
FROM generate_series(date '2026-01-01', date '2026-12-01', interval '1 month') month
CROSS JOIN names
WHERE :'needs_staffing'::boolean OR EXISTS (
    SELECT 1 FROM staffing_sectors old
    WHERE old.unit = 'it' AND old.period = to_char(month, 'YYYY-MM')
      AND old.sector = names.sector AND old.name = 'Учебный сектор ' || old.sector
)
ON CONFLICT (unit, period, sector) DO UPDATE SET name = EXCLUDED.name
WHERE staffing_sectors.name = 'Учебный сектор ' || staffing_sectors.sector;

\if :needs_staffing
INSERT INTO staffing_assignments(unit, period, sector, source_key, person, assignment, owner)
SELECT s.unit, s.period, s.sector, 'test-roster-' || m.person || '-' || m.assignment,
       m.person, m.assignment, m.owner
FROM (VALUES ('person-a','second','1'), ('person-b','main','2'),
             ('local-payroll-106','main','1'), ('local-payroll-107','main','2'),
             ('local-payroll-108','main','3'), ('local-payroll-109','main','4'),
             ('local-payroll-110','main','4')) AS fixture(person,assignment,sector)
JOIN mappings m ON m.unit='it' AND m.person=fixture.person AND m.assignment=fixture.assignment
JOIN staffing_sectors s ON s.unit=m.unit AND s.sector=fixture.sector;
\endif
