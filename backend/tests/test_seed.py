"""T27: the demo data covers every state a screen has to show."""

from sqlalchemy import func, select

from app.models import Account, Encounter, EncounterStatus, ParaclinicalOrder, Patient
from app.seed import seed_demo


def test_demo_data(db):
    seed_demo(db)
    assert db.scalar(select(func.count()).select_from(Patient)) == 30
    assert set(db.scalars(select(Encounter.status))) == {s.value for s in EncounterStatus}
    assert set(db.scalars(select(Account.role))) == {"RECEPTIONIST", "NURSE", "DOCTOR", "PARACLINICAL"}
    assert len(set(db.scalars(select(Encounter.registered_date)))) == 15  # today and the 14 days before
    review = db.scalar(select(Encounter).where(Encounter.status == "RESULTS_REVIEW"))
    orders = db.scalars(select(ParaclinicalOrder.status).where(ParaclinicalOrder.encounter_id == review.id))
    assert set(orders) == {"COMPLETED"}

    seed_demo(db)  # running it again adds nothing
    assert db.scalar(select(func.count()).select_from(Patient)) == 30
