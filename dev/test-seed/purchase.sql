BEGIN;
UPDATE purchase_v2_curators SET user_uuid=:'uuid', user_name=:'name' WHERE sort_order=6;
UPDATE purchase_v3_curators SET user_uuid=:'uuid', user_name=:'name' WHERE sort_order=6;
UPDATE purchase_v2_departments SET curator_id=(SELECT id FROM purchase_v2_curators WHERE sort_order=6) WHERE id=70;
UPDATE purchase_v3_departments SET curator_id=(SELECT id FROM purchase_v3_curators WHERE sort_order=6) WHERE id=70;
COMMIT;
