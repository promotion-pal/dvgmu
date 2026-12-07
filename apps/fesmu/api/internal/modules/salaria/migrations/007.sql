-- +goose Up
-- Keep historical actions from both local versions and the first prototype.
ALTER TABLE audit DROP CONSTRAINT audit_action_check;
ALTER TABLE audit ADD CONSTRAINT audit_action_check CHECK (action IN (
    'view', 'download',
    'analytics_list', 'analytics_detail', 'finance_review', 'payroll_roster', 'payroll_person',
    'question_submit', 'question_read', 'question_reply'
));
COMMENT ON CONSTRAINT audit_action_check ON audit IS 'Salaria payroll analytics and questions audit';
