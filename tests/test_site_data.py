import json
from datetime import date, timedelta

import pytest

from macro_tracker import nutrislice, purdue_api, site_data
from macro_tracker.nutrislice import Food, School, parse_schools, parse_week
from macro_tracker.purdue_api import Location, Meal, MenuItem, Nutrition, parse_locations

TODAY = date(2026, 12, 9)  # a Wednesday
EGGS = Nutrition("1 cup", calories=155.04, protein=11, fat=12)


@pytest.fixture(autouse=True)
def folders(monkeypatch, tmp_path):
    monkeypatch.setattr(site_data, "CACHE", tmp_path / "cache")
    monkeypatch.setattr(site_data, "OUTPUT", tmp_path / "data")
    monkeypatch.setattr(site_data.time, "sleep", lambda seconds: None)


def test_parse_week(load):
    week = parse_week(load("nutrislice_week.json"))
    assert week[date(2026, 12, 6)] == []
    sub, chips = week[date(2026, 12, 7)]
    assert (sub.id, sub.name, sub.station) == ("2322212", "Shamrock Sub Sandwich", "Shamrock Subs")
    assert chips.station == "Comfort Kitchen"
    assert chips.nutrition == Nutrition(
        "2 z", calories=125, protein=1, carbs=10, fat=10, fiber=1, sugar=1, sodium=549
    )


def test_nutrislice_food_without_calories_has_no_nutrition():
    assert nutrislice.parse_food_nutrition({"rounded_nutrition_info": {"calories": None}}) is None
    assert nutrislice.parse_food_nutrition({}) is None


def test_parse_schools():
    [school] = parse_schools(
        [{"slug": "hall", "name": "Hall ", "active_menu_types": [{"slug": "late-night"}]}]
    )
    assert school == School("hall", "Hall", (("late-night", "Late Night"),))


def test_parse_locations():
    data = {"Location": [{"Name": "Ford", "Type": "Dining Courts"}, {"Name": "Za", "Type": "Quick Bites"}]}
    assert parse_locations(data) == [Location("Ford", True), Location("Za", False)]


def fake_purdue(monkeypatch, open_day):
    fetched = []
    item = MenuItem("e", "Eggs", "Grill", True)
    bar = MenuItem("b", "Burrito Bar", "Grill", False)
    monkeypatch.setattr(purdue_api, "fetch_locations", lambda: [Location("Ford", True), Location("Za", False)])
    monkeypatch.setattr(
        purdue_api, "fetch_menu",
        lambda name, day: [Meal("Lunch", (item, bar, item) if day == open_day and name == "Ford" else ())],
    )
    monkeypatch.setattr(purdue_api, "fetch_nutrition", lambda item_id: fetched.append(item_id) or EGGS)
    return fetched


def test_purdue_snapshot_and_cache(monkeypatch):
    fetched = fake_purdue(monkeypatch, TODAY)
    for _ in range(2):
        snapshot = site_data.purdue_snapshot({}, TODAY)
    assert snapshot.days == {TODAY: {"Ford": [("Lunch", [("Grill", ["e", "b"])])]}}
    assert snapshot.items == {"e": ("Eggs", EGGS), "b": ("Burrito Bar", None)}
    assert fetched == ["e"]  # the second run used the cache


def test_purdue_on_break_shows_last_open_day(monkeypatch):
    last = TODAY - timedelta(12)
    fake_purdue(monkeypatch, last)
    assert list(site_data.purdue_snapshot({}, TODAY).days) == [last]


def test_nutrislice_snapshot(monkeypatch):
    asked = set()
    schools = [School("hall", "Hall", (("lunch", "Lunch"),)), School("cafe", "Cafe", (("all-day", "All Day"),)),
               School("test", "Test", (("lunch", "Lunch"),))]
    monkeypatch.setattr(nutrislice, "fetch_schools", lambda host: schools)

    def fetch_week(host, school, menu_type, day):
        asked.add(day)
        return {day + timedelta(n): [Food("1", "Eggs", "Grill", EGGS)] for n in range(7)}

    monkeypatch.setattr(nutrislice, "fetch_week", fetch_week)
    snapshot = site_data.nutrislice_snapshot({"host": "x", "dining": ["hall"], "skip": ["test"]}, TODAY)
    assert asked == {date(2026, 12, 6), date(2026, 12, 13)}  # both Sundays
    assert sorted(snapshot.days) == site_data.window(TODAY)
    assert snapshot.days[TODAY]["cafe"] == [("All Day", [("Grill", ["1"])])]
    assert [loc["type"] for loc in snapshot.locations] == ["dining", "retail"]


def test_main_writes_feed_and_keeps_old_data_on_failure(monkeypatch, tmp_path, capsys):
    snapshot = site_data.Snapshot(
        locations=[{"id": "a", "name": "A", "type": "dining"}, {"id": "shut", "name": "S", "type": "dining"}],
        items={"e": ("Eggs", EGGS), "b": ("Bar", None)},
        days={TODAY: {"a": [("Lunch", [("Grill", ["e", "b"])])]}},
    )
    monkeypatch.setitem(site_data.PROVIDERS, "purdue", lambda college, today: snapshot)
    assert site_data.main(["purdue"]) == 0
    folder = tmp_path / "data" / "purdue"
    read = lambda name: json.loads((folder / name).read_text(encoding="utf-8"))
    assert read("index.json")["days"] == ["2026-12-09"]
    assert [loc["id"] for loc in read("index.json")["locations"]] == ["a"]
    assert read("items.json") == {"e": ["Eggs", "1 cup", 155.0, 12, 0.0, 0.0, 11, 0.0, 0.0], "b": ["Bar"]}
    assert read("2026-12-09.json") == {"a": [["Lunch", [["Grill", ["e", "b"]]]]]}

    def broken(college, today):
        raise OSError("down")

    monkeypatch.setitem(site_data.PROVIDERS, "purdue", broken)
    assert site_data.main(["purdue"]) == 1
    assert read("index.json")["days"] == ["2026-12-09"]


def test_retry_gives_up_after_three():
    calls = []

    def fail():
        calls.append(1)
        raise OSError("down")

    with pytest.raises(OSError):
        site_data.retry(fail)
    assert len(calls) == 3
