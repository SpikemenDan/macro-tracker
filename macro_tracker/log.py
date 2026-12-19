"""SQLite storage: food log, weigh-ins, daily plan and preset foods.

Macros are stored as eaten (already multiplied by servings), so past days stay
correct even if Purdue later changes or removes an item.
"""

from __future__ import annotations

import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from .plan import Plan
from .presets import Preset
from .purdue_api import MACRO_FIELDS, Nutrition

DEFAULT_DB = Path.home() / ".purdue_macro_tracker.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS entries (
    id       INTEGER PRIMARY KEY,
    day      TEXT NOT NULL,  -- YYYY-MM-DD
    location TEXT NOT NULL,  -- empty if not eaten at a dining court
    meal     TEXT NOT NULL,
    item_id  TEXT NOT NULL,
    item     TEXT NOT NULL,
    servings REAL NOT NULL,
    calories REAL NOT NULL,
    protein  REAL NOT NULL,
    carbs    REAL NOT NULL,
    fat      REAL NOT NULL,
    fiber    REAL NOT NULL,
    sugar    REAL NOT NULL,
    sodium   REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS entries_day ON entries (day);
CREATE TABLE IF NOT EXISTS weights (
    day    TEXT PRIMARY KEY,  -- YYYY-MM-DD
    pounds REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS plan (
    id               INTEGER PRIMARY KEY CHECK (id = 1),  -- only one plan
    weekday_calories REAL NOT NULL,
    weekend_calories REAL NOT NULL,
    protein          REAL NOT NULL,
    fiber            REAL NOT NULL,
    fat_share        REAL NOT NULL,
    carb_share       REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS presets (
    number   INTEGER PRIMARY KEY,  -- row number in the sheet
    name     TEXT NOT NULL,
    calories REAL NOT NULL,
    fat      REAL NOT NULL,
    carbs    REAL NOT NULL,
    fiber    REAL NOT NULL,
    protein  REAL NOT NULL
);
"""


@dataclass(frozen=True)
class Entry:
    day: date
    location: str
    meal: str
    item_id: str
    item: str
    servings: float
    eaten: Nutrition


@dataclass(frozen=True)
class LocationStats:
    location: str
    visits: int  # distinct day + meal pairs
    items: int
    calories: float


@dataclass(frozen=True)
class DayRecord:
    """One row of the sheet's weight tab. Positive weight changes are losses."""

    day: date
    weight: float | None
    lost: float | None  # since the previous weigh-in
    net_lost: float | None  # since the first weigh-in
    eaten: Nutrition | None


PLAN_FIELDS = tuple(Plan.__dataclass_fields__)
PRESET_FIELDS = ("calories", "fat", "carbs", "fiber", "protein")


def _preset(row: sqlite3.Row) -> Preset:
    return Preset(
        row["number"], row["name"], Nutrition(**{f: row[f] for f in PRESET_FIELDS})
    )


class FoodLog:
    def __init__(self, path: Path | str | None = None) -> None:
        self.path = path or DEFAULT_DB
        with closing(self._connect()) as db:
            db.executescript(SCHEMA)

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        return db

    def add(
        self,
        *,
        day: date,
        location: str,
        meal: str,
        item_id: str,
        item: str,
        servings: float,
        per_serving: Nutrition,
    ) -> Entry:
        eaten = per_serving.scaled(servings)
        columns = ("day", "location", "meal", "item_id", "item", "servings", *MACRO_FIELDS)
        values = (
            day.isoformat(), location, meal, item_id, item, servings,
            *(getattr(eaten, field) for field in MACRO_FIELDS),
        )
        with closing(self._connect()) as db, db:
            db.execute(
                f"INSERT INTO entries ({', '.join(columns)}) "
                f"VALUES ({', '.join('?' * len(columns))})",
                values,
            )
        return Entry(day, location, meal, item_id, item, servings, eaten)

    def entries(self, day: date) -> list[Entry]:
        with closing(self._connect()) as db:
            rows = db.execute(
                "SELECT * FROM entries WHERE day = ? ORDER BY id", (day.isoformat(),)
            ).fetchall()
        return [
            Entry(
                date.fromisoformat(row["day"]), row["location"], row["meal"],
                row["item_id"], row["item"], row["servings"],
                Nutrition(**{field: row[field] for field in MACRO_FIELDS}),
            )
            for row in rows
        ]

    def day_totals(self, day: date) -> Nutrition:
        sums = ", ".join(f"COALESCE(SUM({f}), 0.0) AS {f}" for f in MACRO_FIELDS)
        with closing(self._connect()) as db:
            row = db.execute(
                f"SELECT {sums} FROM entries WHERE day = ?", (day.isoformat(),)
            ).fetchone()
        return Nutrition(**dict(row))

    def top_locations(self, year: int) -> list[LocationStats]:
        """Dining courts by number of meals eaten there. The seed for Food Wrapped."""
        with closing(self._connect()) as db:
            rows = db.execute(
                """
                SELECT location,
                       COUNT(DISTINCT day || '|' || meal) AS visits,
                       COUNT(*) AS items,
                       SUM(calories) AS calories
                FROM entries
                WHERE day BETWEEN ? AND ? AND location <> ''
                GROUP BY location
                ORDER BY visits DESC, items DESC, location
                """,
                (f"{year:04d}-01-01", f"{year:04d}-12-31"),
            ).fetchall()
        return [LocationStats(**dict(row)) for row in rows]

    def set_weight(self, day: date, pounds: float) -> None:
        """Record a weigh-in, replacing any earlier one for the same day."""
        with closing(self._connect()) as db, db:
            db.execute(
                "INSERT OR REPLACE INTO weights (day, pounds) VALUES (?, ?)",
                (day.isoformat(), pounds),
            )

    def history(self) -> list[DayRecord]:
        """Every day with a weigh-in or food, oldest first."""
        sums = ", ".join(f"SUM({f}) AS {f}" for f in MACRO_FIELDS)
        with closing(self._connect()) as db:
            weights = {
                row["day"]: row["pounds"]
                for row in db.execute("SELECT day, pounds FROM weights")
            }
            eaten = {
                row["day"]: Nutrition(**{f: row[f] for f in MACRO_FIELDS})
                for row in db.execute(f"SELECT day, {sums} FROM entries GROUP BY day")
            }
        records = []
        first = previous = None
        for day in sorted(weights.keys() | eaten.keys()):
            weight = weights.get(day)
            lost = net_lost = None
            if weight is not None:
                if first is None:
                    first = previous = weight
                lost, net_lost = previous - weight, first - weight
                previous = weight
            records.append(
                DayRecord(date.fromisoformat(day), weight, lost, net_lost, eaten.get(day))
            )
        return records

    def set_plan(self, plan: Plan) -> None:
        with closing(self._connect()) as db, db:
            db.execute(
                f"INSERT OR REPLACE INTO plan (id, {', '.join(PLAN_FIELDS)}) "
                f"VALUES (1, {', '.join('?' * len(PLAN_FIELDS))})",
                [getattr(plan, field) for field in PLAN_FIELDS],
            )

    def get_plan(self) -> Plan | None:
        with closing(self._connect()) as db:
            row = db.execute(f"SELECT {', '.join(PLAN_FIELDS)} FROM plan").fetchone()
        return Plan(**dict(row)) if row else None

    def replace_presets(self, presets: list[Preset]) -> None:
        """Swap in a new preset list. Past log entries keep their own macros."""
        with closing(self._connect()) as db, db:
            db.execute("DELETE FROM presets")
            db.executemany(
                f"INSERT INTO presets (number, name, {', '.join(PRESET_FIELDS)}) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                [
                    (p.number, p.name, *(getattr(p.nutrition, f) for f in PRESET_FIELDS))
                    for p in presets
                ],
            )

    def get_preset(self, number: int) -> Preset | None:
        with closing(self._connect()) as db:
            row = db.execute(
                "SELECT * FROM presets WHERE number = ?", (number,)
            ).fetchone()
        return _preset(row) if row else None

    def find_presets(self, text: str) -> list[Preset]:
        """Presets whose name contains `text`, highest protein ratio first."""
        with closing(self._connect()) as db:
            rows = db.execute(
                "SELECT * FROM presets WHERE instr(lower(name), lower(?)) > 0", (text,)
            ).fetchall()
        return sorted(
            map(_preset, rows), key=lambda p: (-(p.nutrition.protein_ratio or 0), p.number)
        )
