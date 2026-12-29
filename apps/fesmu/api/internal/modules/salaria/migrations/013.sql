-- +goose Up
INSERT INTO protected_access_scopes(scope) VALUES ('payslip_import');
ALTER TABLE protected_access_rights DROP CONSTRAINT protected_access_rights_permission_check;
ALTER TABLE protected_access_rights ADD CHECK (permission IN (
    'university_summary','unit_summary','unit_detail','audit','monitor','payslip_question','payslip_import'
));

-- Maintained by HR, never inferred from names or created by a workbook.
CREATE TABLE payslip_directory (
    employee_number text NOT NULL CHECK (btrim(employee_number) <> ''),
    organization text NOT NULL, department text NOT NULL, job text NOT NULL,
    person text NOT NULL, assignment text NOT NULL, unit text NOT NULL, owner uuid NOT NULL,
    PRIMARY KEY (employee_number,person,assignment,unit,owner),
    FOREIGN KEY (person,assignment,unit,owner) REFERENCES mappings
);
ALTER TABLE audit DROP CONSTRAINT audit_action_check;
ALTER TABLE audit ADD CONSTRAINT audit_action_check CHECK (action IN (
    'view','download','analytics_list','analytics_detail','finance_review','payroll_roster','payroll_person',
    'question_submit','question_read','question_reply','payslip_import'
));
COMMENT ON CONSTRAINT audit_action_check ON audit IS 'Salaria payroll analytics and questions audit';
