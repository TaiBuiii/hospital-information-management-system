"""database triggers: lab flags, order status from results, immutable dispositions

Revision ID: b1a2c3d4e5f6
Revises: f7c2ccdb9043
"""

from alembic import op

revision = "b1a2c3d4e5f6"
down_revision = "f7c2ccdb9043"
branch_labels = None
depends_on = None

UP = """
-- UC42 S1.10: flag each lab value against its reference range.
CREATE OR REPLACE FUNCTION fn_lab_flag() RETURNS trigger AS $$
BEGIN
    NEW.flag := CASE
        WHEN NEW.value IS NULL THEN NULL
        WHEN NEW.ref_low IS NOT NULL AND NEW.value < NEW.ref_low THEN 'L'
        WHEN NEW.ref_high IS NOT NULL AND NEW.value > NEW.ref_high THEN 'H'
        ELSE 'N'
    END;
    RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_lab_flag BEFORE INSERT OR UPDATE ON lab_result_item
FOR EACH ROW EXECUTE FUNCTION fn_lab_flag();

-- UC38 step 10 / UC42 S1.12: storing a result updates the paraclinical order status.
CREATE OR REPLACE FUNCTION fn_result_order_status() RETURNS trigger AS $$
BEGIN
    IF NEW.submitted_at IS NOT NULL THEN
        UPDATE paraclinical_order SET status = 'COMPLETED', version = version + 1, updated_at = now()
        WHERE id = NEW.order_id AND status <> 'COMPLETED';
    ELSE
        UPDATE paraclinical_order SET status = 'IN_PROGRESS', version = version + 1, updated_at = now()
        WHERE id = NEW.order_id AND status IN ('ORDERED', 'RECEIVED');
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_lab_result_status AFTER INSERT OR UPDATE ON lab_result
FOR EACH ROW EXECUTE FUNCTION fn_result_order_status();
CREATE TRIGGER trg_imaging_result_status AFTER INSERT OR UPDATE ON imaging_result
FOR EACH ROW EXECUTE FUNCTION fn_result_order_status();

-- UC66: a confirmed disposition cannot be edited.
CREATE OR REPLACE FUNCTION fn_disposition_immutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'DISPOSITION_IMMUTABLE';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_disposition_immutable BEFORE UPDATE OR DELETE ON encounter_disposition
FOR EACH ROW EXECUTE FUNCTION fn_disposition_immutable();
"""

DOWN = """
DROP TRIGGER IF EXISTS trg_disposition_immutable ON encounter_disposition;
DROP TRIGGER IF EXISTS trg_imaging_result_status ON imaging_result;
DROP TRIGGER IF EXISTS trg_lab_result_status ON lab_result;
DROP TRIGGER IF EXISTS trg_lab_flag ON lab_result_item;
DROP FUNCTION IF EXISTS fn_disposition_immutable();
DROP FUNCTION IF EXISTS fn_result_order_status();
DROP FUNCTION IF EXISTS fn_lab_flag();
"""


def upgrade() -> None:
    op.execute(UP)


def downgrade() -> None:
    op.execute(DOWN)
