import io
import json
import urllib.error
import urllib.request
from datetime import date

import pytest

from macro_tracker import purdue_api
from macro_tracker.purdue_api import Nutrition, PurdueAPIError, parse_menu, parse_nutrition


def test_parse_menu(load):
    meals = parse_menu(load("menu.json"))
    assert [meal.name for meal in meals] == ["Breakfast", "Lunch", "Dinner"]
    eggs = meals[0].items[0]
    assert (eggs.name, eggs.station, eggs.nutrition_ready) == (
        "Scrambled Eggs", "Granite Grill", True,
    )
    assert eggs.id == "6c883ba0-e283-4086-ab01-e181a6615435"
    assert meals[0].items[-1].nutrition_ready is False


def test_parse_menu_strips_names(load):
    assert parse_menu(load("menu.json"))[2].items[-1].name == "Breaded Chicken Strips"


def test_parse_menu_closed_day(load):
    meals = parse_menu(load("menu_closed.json"))
    assert len(meals) == 3
    assert all(meal.items == () for meal in meals)


def test_parse_nutrition(load):
    n = parse_nutrition(load("item.json"))
    assert n == Nutrition(
        serving_size="1/2 Cup", calories=154.5441, protein=11.082, carbs=2.2164,
        fat=12.2104, fiber=0.0, sugar=0.0, sodium=376.7906,
    )


def test_parse_nutrition_missing_is_none_not_zero(load):
    assert parse_nutrition(load("item_no_nutrition.json")) is None


def test_scaled():
    n = Nutrition("1 cup", calories=100, protein=10, sodium=50).scaled(1.5)
    assert n == Nutrition("1 cup", calories=150, protein=15, sodium=75)


def test_canonical_location():
    assert purdue_api.canonical_location("earhart") == "Earhart"
    assert purdue_api.canonical_location("Nowhere") is None


def test_fetch_menu_url(monkeypatch, load):
    seen = []

    def urlopen(request, timeout):
        seen.append(request.full_url)
        return io.BytesIO(json.dumps(load("menu.json")).encode())

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    assert len(purdue_api.fetch_menu("Wiley", date(2026, 12, 1))) == 3
    assert seen == ["https://api.hfs.purdue.edu/menus/v2/locations/Wiley/2026-12-01"]


@pytest.mark.parametrize(
    "error",
    [
        urllib.error.HTTPError("url", 500, "boom", {}, None),
        urllib.error.URLError("offline"),
        TimeoutError(),
    ],
)
def test_network_failures_become_api_errors(monkeypatch, error):
    def urlopen(*args, **kwargs):
        raise error

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    with pytest.raises(PurdueAPIError):
        purdue_api.fetch_item("x")


def test_fetch_many_nutrition_fetches_each_item_once(monkeypatch):
    calls = []

    def fetch(item_id):
        calls.append(item_id)
        return Nutrition(item_id)

    monkeypatch.setattr(purdue_api, "fetch_nutrition", fetch)
    result = purdue_api.fetch_many_nutrition(["a", "b", "a"])
    assert result == {"a": Nutrition("a"), "b": Nutrition("b")}
    assert sorted(calls) == ["a", "b"]
