"""Save college menus as static JSON for the website.

Browsers can't call the menu APIs from another site (they send no CORS headers),
so a scheduled GitHub Action runs this and publishes the files with the site:

    python -m macro_tracker.site_data [college ...]

Output, per college, in site/data/{id}/ (the website's feed format):
    index.json         {"generated", "locations": [{"id","name","type"}], "days": [...]}
    items.json         {item id: [name, serving, calories, fat, carbs, fiber,
                        protein, sugar, sodium]}, or just [name] with no nutrition
    {YYYY-MM-DD}.json  {location id: [[meal, [[station, [item id, ...]], ...]], ...]}
"""

from __future__ import annotations

import json
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, TypeVar
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from . import nutrislice, purdue_api
from .purdue_api import Nutrition, PurdueAPIError

ROOT = Path(__file__).resolve().parent.parent
COLLEGES_FILE = ROOT / "site" / "colleges.json"
OUTPUT = ROOT / "site" / "data"
CACHE = ROOT / ".cache"

DAYS_BACK = 1
DAYS_AHEAD = 6
WEEKS_TO_LOOK_BACK = 4  # for the last open day, when a college is on break
WORKERS = 6
ITEM_CACHE_DAYS = 30
FETCH_ERRORS = (OSError, ValueError, KeyError, PurdueAPIError)

T = TypeVar("T")
# location id -> [(meal, [(station, [item ids])])]
DayMenu = dict[str, list[tuple[str, list[tuple[str, list[str]]]]]]


@dataclass
class Snapshot:
    locations: list[dict[str, str]] = field(default_factory=list)
    items: dict[str, tuple[str, Nutrition | None]] = field(default_factory=dict)
    days: dict[date, DayMenu] = field(default_factory=dict)


def retry(fetch: Callable[..., T], *args: Any, attempts: int = 3) -> T:
    for attempt in range(1, attempts + 1):
        try:
            return fetch(*args)
        except FETCH_ERRORS:
            if attempt == attempts:
                raise
            time.sleep(attempt)
    raise AssertionError("unreachable")


def group_by_station(pairs: list[tuple[str, str]]) -> list[tuple[str, list[str]]]:
    """(station, item id) pairs to stations in first-seen order, without repeats."""
    stations: dict[str, dict[str, None]] = {}
    for station, item_id in pairs:
        stations.setdefault(station, {})[item_id] = None
    return [(station, list(ids)) for station, ids in stations.items()]


def today_at(college: dict[str, Any]) -> date:
    try:
        return datetime.now(ZoneInfo(college["timezone"])).date()
    except ZoneInfoNotFoundError:  # Windows has no time zone database
        return date.today()


def window(today: date) -> list[date]:
    return [today + timedelta(n) for n in range(-DAYS_BACK, DAYS_AHEAD + 1)]


# --- Purdue ---------------------------------------------------------------


def _purdue_day(day: date, names: list[str], snapshot: Snapshot, wanted: set[str]) -> None:
    with ThreadPoolExecutor(WORKERS) as pool:
        menus = list(pool.map(lambda name: retry(purdue_api.fetch_menu, name, day), names))
    found: DayMenu = {}
    for name, meals in zip(names, menus):
        rows = []
        for meal in meals:
            if not meal.items:
                continue
            rows.append((meal.name, group_by_station([(i.station, i.id) for i in meal.items])))
            for item in meal.items:
                snapshot.items.setdefault(item.id, (item.name, None))
                if item.nutrition_ready:
                    wanted.add(item.id)
        if rows:
            found[name] = rows
    if found:
        snapshot.days[day] = found


def _purdue_nutrition(wanted: set[str]) -> dict[str, Nutrition | None]:
    """Nutrition by item ID. Cached between runs: it rarely changes."""
    path = CACHE / "purdue_items.json"
    try:
        cache = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cache = {}
    oldest = (date.today() - timedelta(ITEM_CACHE_DAYS)).isoformat()
    cache = {key: row for key, row in cache.items() if row["fetched"] >= oldest}

    def fetch(item_id: str) -> tuple[str, Nutrition | None] | None:
        try:
            return item_id, retry(purdue_api.fetch_nutrition, item_id)
        except FETCH_ERRORS as error:
            print(f"  warning: {error}", file=sys.stderr)
            return None

    with ThreadPoolExecutor(WORKERS) as pool:
        for result in pool.map(fetch, sorted(wanted - cache.keys())):
            if result and result[1]:
                cache[result[0]] = {
                    "fetched": date.today().isoformat(), "nutrition": vars(result[1])
                }
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(cache), encoding="utf-8")
    return {key: Nutrition(**cache[key]["nutrition"]) for key in wanted & cache.keys()}


def purdue_snapshot(college: dict[str, Any], today: date) -> Snapshot:
    snapshot, wanted = Snapshot(), set()
    places = retry(purdue_api.fetch_locations)
    snapshot.locations = [
        {"id": p.name, "name": p.name, "type": "dining" if p.is_dining_court else "retail"}
        for p in places
    ]
    names = [p.name for p in places]
    days = window(today)
    for day in days:
        _purdue_day(day, names, snapshot, wanted)
    for back in range(1, WEEKS_TO_LOOK_BACK * 7 + 1):
        if snapshot.days:
            break
        _purdue_day(days[0] - timedelta(back), names, snapshot, wanted)
    for item_id, nutrition in _purdue_nutrition(wanted).items():
        snapshot.items[item_id] = (snapshot.items[item_id][0], nutrition)
    return snapshot


# --- Nutrislice -----------------------------------------------------------


def nutrislice_snapshot(college: dict[str, Any], today: date) -> Snapshot:
    host, dining = college["host"], set(college.get("dining", []))
    schools = [
        s for s in retry(nutrislice.fetch_schools, host)
        if s.menu_types and s.slug not in college.get("skip", [])
    ]
    snapshot = Snapshot(
        locations=[
            {"id": s.slug, "name": s.name, "type": "dining" if s.slug in dining else "retail"}
            for s in schools
        ]
    )
    menus = [(s, slug, name) for s in schools for slug, name in s.menu_types]

    def add_weeks(days: list[date]) -> None:
        # Weeks run Sunday to Saturday, so one request covers each.
        weeks = {day - timedelta((day.weekday() + 1) % 7) for day in days}
        jobs = [(menu, week) for menu in menus for week in sorted(weeks)]
        with ThreadPoolExecutor(WORKERS) as pool:
            results = list(
                pool.map(
                    lambda job: retry(
                        nutrislice.fetch_week, host, job[0][0].slug, job[0][1], job[1]
                    ),
                    jobs,
                )
            )
        for ((school, _, meal), _), week in zip(jobs, results):
            for day, foods in week.items():
                if day not in days or not foods:
                    continue
                for food in foods:
                    snapshot.items[food.id] = (food.name, food.nutrition)
                snapshot.days.setdefault(day, {}).setdefault(school.slug, []).append(
                    (meal, group_by_station([(f.station, f.id) for f in foods]))
                )

    days = window(today)
    add_weeks(days)
    for _ in range(WEEKS_TO_LOOK_BACK):
        if snapshot.days:
            break
        days = [day - timedelta(7) for day in days]
        add_weeks(days)
    return snapshot


PROVIDERS = {"purdue": purdue_snapshot, "nutrislice": nutrislice_snapshot}

# --- Output ---------------------------------------------------------------


def item_row(name: str, n: Nutrition | None) -> list[Any]:
    if n is None:
        return [name]
    amounts = (n.calories, n.fat, n.carbs, n.fiber, n.protein, n.sugar, n.sodium)
    return [name, n.serving_size, *(round(value, 1) for value in amounts)]


def write_snapshot(snapshot: Snapshot, folder: Path) -> None:
    """Replace `folder` only once everything is written."""
    draft = folder.with_name(folder.name + ".new")
    shutil.rmtree(draft, ignore_errors=True)
    draft.mkdir(parents=True)

    def write(name: str, data: Any) -> None:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        (draft / name).write_text(text, encoding="utf-8")

    open_places = {place for day in snapshot.days.values() for place in day}
    write("index.json", {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "locations": [loc for loc in snapshot.locations if loc["id"] in open_places],
        "days": [day.isoformat() for day in sorted(snapshot.days)],
    })
    write("items.json", {key: item_row(*value) for key, value in snapshot.items.items()})
    for day, menu in snapshot.days.items():
        write(f"{day.isoformat()}.json", menu)
    shutil.rmtree(folder, ignore_errors=True)
    draft.rename(folder)


def main(argv: list[str] | None = None) -> int:
    only = set(sys.argv[1:] if argv is None else argv)
    colleges = json.loads(COLLEGES_FILE.read_text(encoding="utf-8"))
    connected = [
        c for c in colleges if c.get("provider") and (not only or c["id"] in only)
    ]
    if not connected:
        print("no connected college matches", file=sys.stderr)
        return 1
    failures = 0
    for college in connected:
        started = time.monotonic()
        try:
            snapshot = PROVIDERS[college["provider"]](college, today_at(college))
        except FETCH_ERRORS as error:
            # Keep the menus from the last good run, if there are any.
            failures += 1
            print(f"{college['id']}: failed, keeping old menus: {error!r}", file=sys.stderr)
            continue
        write_snapshot(snapshot, OUTPUT / college["id"])
        print(
            f"{college['id']}: {len(snapshot.days)} days, {len(snapshot.items)} items, "
            f"{time.monotonic() - started:.0f}s"
        )
    return 1 if failures == len(connected) else 0


if __name__ == "__main__":
    raise SystemExit(main())
