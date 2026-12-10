-- Monthly classification for fictional appointments in the local payroll feed.
INSERT INTO payroll_assignment_categories(unit,period,person,assignment,owner,category)
SELECT m.unit,to_char(month,'YYYY-MM'),m.person,m.assignment,m.owner,f.category
FROM (VALUES ('person-a','main','nursing','pps'),('person-a','second','it','technical'),
 ('person-b','main','it','technical'),('local-payroll-101','main','nursing','pps'),
 ('local-payroll-102','main','nursing','pps'),('local-payroll-103','main','nursing','pps'),
 ('local-payroll-104','main','nursing','support'),('local-payroll-105','main','nursing','pps'),
 ('local-payroll-106','main','it','technical'),('local-payroll-107','main','it','technical'),
 ('local-payroll-108','main','it','technical'),('local-payroll-109','main','it','technical'),
 ('local-payroll-110','main','it','technical')) f(person,assignment,unit,category)
JOIN mappings m USING(person,assignment,unit)
CROSS JOIN generate_series(date '2026-01-01', date '2026-12-01', interval '1 month') month;
