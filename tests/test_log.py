from datetime import date

import pytest

from macro_tracker.log import FoodLog
from macro_tracker.purdue_api import Nutrition

DAY = date(2026, 12, 10)
FOOD = Nutrition("1 cup", calories=100, protein=10, carbs=5, fat=4, fiber=1, sugar=2, sodium=30)


def add(log, day=DAY, location="Wiley", meal="Lunch", servings=1.0):
    return log.add(day=day, location=location, meal=meal, item_id="id", item="Food",
                   servings=servings, per_serving=FOOD)


def test_entries_survive_reopening(tmp_path):
    path = tmp_path / "log.db"
    added = add(FoodLog(path), servings=2)
    [stored] = FoodLog(path).entries(DAY)
    assert stored.servings == 2
    assert stored.eaten.calories == added.eaten.calories == 200
    assert (stored.day, stored.location, stored.meal, stored.item) == (DAY, "Wiley", "Lunch", "Food")


def test_day_totals():
    log = FoodLog()
    add(log, servings=1.5)
    add(log, meal="Dinner")
    add(log, day=date(2026, 12, 11))
    assert log.day_totals(DAY) == Nutrition(
        calories=250, protein=25, carbs=12.5, fat=10, fiber=2.5, sugar=5, sodium=75
    )


def test_day_totals_empty_day():
    assert FoodLog().day_totals(DAY) == Nutrition()


def test_top_locations_ranks_by_visits_within_year():
    log = FoodLog()
    for _ in range(3):
        add(log, location="Ford")  # one visit, three items
    add(log, location="Wiley", meal="Lunch")
    add(log, location="Wiley", meal="Dinner")
    for day in (date(2025, 12, 31), date(2027, 1, 1)):
        add(log, day=day, location="Windsor")
    top = log.top_locations(2026)
    assert [(t.location, t.visits, t.items) for t in top] == [("Wiley", 2, 2), ("Ford", 1, 3)]
    assert top[1].calories == pytest.approx(300)


def test_top_locations_ignores_food_from_elsewhere():
    log = FoodLog()
    add(log, location="")
    assert log.top_locations(2026) == []


def test_history_matches_sheet_logic():
    log = FoodLog()
    add(log, day=date(2026, 1, 1))  # food before the first weigh-in
    log.set_weight(date(2026, 1, 2), 150)
    log.set_weight(date(2026, 1, 3), 151)
    add(log, day=date(2026, 1, 4))  # no weigh-in
    log.set_weight(date(2026, 1, 5), 148.5)
    rows = log.history()
    assert [(r.weight, r.lost, r.net_lost) for r in rows] == [
        (None, None, None), (150, 0, 0), (151, -1, -1), (None, None, None), (148.5, 2.5, 1.5),
    ]
    assert rows[0].eaten.calories == 100
    assert rows[1].eaten is None
