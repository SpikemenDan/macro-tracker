from datetime import date

import pytest

from macro_tracker.plan import Plan, protein_ratio_needed
from macro_tracker.purdue_api import Nutrition

PLAN = Plan(weekday_calories=1800, weekend_calories=2700, protein=140)


def test_weekday_and_weekend():
    friday = PLAN.for_day(date(2026, 12, 18))
    assert (friday.calories, friday.protein, friday.fiber) == (1800, 140, 35)
    assert friday.fat == pytest.approx(60)  # 30% / 9
    assert friday.carbs == pytest.approx(180)  # 40% / 4
    for day in (date(2026, 12, 19), date(2026, 12, 20)):
        assert PLAN.for_day(day).calories == 2700
        assert PLAN.for_day(day).fat == pytest.approx(90)


@pytest.mark.parametrize(
    "calories_left, protein_left, expected",
    [(1000, 80, 8), (1000, 0, 0), (-50, -5, 0), (0, 20, None), (-100, 20, None)],
)
def test_protein_ratio_needed(calories_left, protein_left, expected):
    assert protein_ratio_needed(calories_left, protein_left) == expected


def test_protein_ratio():
    assert Nutrition(calories=200, protein=30).protein_ratio == pytest.approx(15)
    assert Nutrition(protein=1).protein_ratio is None
