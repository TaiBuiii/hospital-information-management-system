"""Report update: SpO2 in vital signs, patient status (alive or deceased), prescriptions that can be cancelled.

The prescription no longer points at a diagnosis, and only the drug, dosage, quantity and usage instructions of a
line are required. Existing prescriptions become ORDERED.

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
"""

import sqlalchemy as sa

from alembic import op

revision = "e5f6a7b8c9d0"
down_revision = "d4e5f6a7b8c9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("vital_signs", sa.Column("spo2", sa.Integer(), nullable=True))
    op.create_check_constraint("ck_vitals_spo2", "vital_signs", "spo2 BETWEEN 50 AND 100")

    op.add_column("patient", sa.Column("status", sa.String(10), nullable=False, server_default="ALIVE"))
    op.create_check_constraint("ck_patient_status", "patient", "status IN ('ALIVE', 'DECEASED')")
    # a death already confirmed on an encounter is a deceased patient
    op.execute(
        "UPDATE patient SET status = 'DECEASED' WHERE id IN ("
        " SELECT e.patient_id FROM encounter e JOIN encounter_disposition d ON d.encounter_id = e.id"
        " WHERE d.type = 'DEATH')"
    )

    op.execute("UPDATE prescription SET status = 'ORDERED'")
    op.drop_index("ix_prescription_diagnosis_id", table_name="prescription")
    op.drop_constraint("prescription_diagnosis_id_fkey", "prescription", type_="foreignkey")
    op.drop_column("prescription", "diagnosis_id")
    for column in ("route", "frequency", "duration_days"):
        op.alter_column("prescription_item", column, nullable=True)


def downgrade() -> None:
    op.execute("UPDATE prescription_item SET route = '' WHERE route IS NULL")
    op.execute("UPDATE prescription_item SET frequency = '' WHERE frequency IS NULL")
    op.execute("UPDATE prescription_item SET duration_days = 1 WHERE duration_days IS NULL")
    for column in ("route", "frequency", "duration_days"):
        op.alter_column("prescription_item", column, nullable=False)
    op.add_column("prescription", sa.Column("diagnosis_id", sa.Integer(), nullable=True))
    op.execute(
        "UPDATE prescription p SET diagnosis_id = (SELECT d.id FROM diagnosis d WHERE d.encounter_id = p.encounter_id"
        " ORDER BY d.is_primary DESC, d.id LIMIT 1)"
    )
    op.execute("DELETE FROM prescription WHERE diagnosis_id IS NULL")
    op.alter_column("prescription", "diagnosis_id", nullable=False)
    op.create_foreign_key("prescription_diagnosis_id_fkey", "prescription", "diagnosis", ["diagnosis_id"], ["id"])
    op.create_index("ix_prescription_diagnosis_id", "prescription", ["diagnosis_id"])
    op.execute("UPDATE prescription SET status = 'ISSUED'")

    op.drop_constraint("ck_patient_status", "patient", type_="check")
    op.drop_column("patient", "status")
    op.drop_constraint("ck_vitals_spo2", "vital_signs", type_="check")
    op.drop_column("vital_signs", "spo2")
