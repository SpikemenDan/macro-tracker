"""SQLite food log.

Macros are stored as eaten (already multiplied by servings), so past days stay
correct even if Purdue later changes or removes an item.
"""

from __future__ import annotations

import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from .purdue_api import MACRO_FIELDS, Nutrition

DEFAULT_DB = Path.home() / ".purdue_macro_tracker.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS entries (
    id       INTEGER PRIMARY KEY,
    day      TEXT NOT NULL,  -- YYYY-MM-DD
    location TEXT NOT NULL,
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
                WHERE day BETWEEN ? AND ?
                GROUP BY location
                ORDER BY visits DESC, items DESC, location
                """,
                (f"{year:04d}-01-01", f"{year:04d}-12-31"),
            ).fetchall()
        return [LocationStats(**dict(row)) for row in rows]
