"""Preset foods, read from a CSV export of the sheet's presets tab."""

from __future__ import annotations

import csv
import math
from dataclasses import dataclass
from typing import Iterable

from .purdue_api import Nutrition

# Sheet header -> Nutrition field. The protein ratio column is recalculated.
COLUMNS = {
    "Calories per Serving": "calories",
    "Fat per Serving": "fat",
    "Carbs per Serving": "carbs",
    "Fiber per Serving": "fiber",
    "Protein per Serving": "protein",
}


@dataclass(frozen=True)
class Preset:
    number: int  # the sheet's row number, because names repeat
    name: str
    nutrition: Nutrition


def _number(text: str) -> float:
    value = float(text.replace(",", ""))
    if not math.isfinite(value):
        raise ValueError(text)
    return value


def parse_presets(lines: Iterable[str]) -> tuple[list[Preset], list[int]]:
    """Presets, plus the row numbers skipped for a missing or bad number."""
    rows = csv.reader(lines)
    header = [cell.strip().rstrip(":") for cell in next(rows, [])]
    missing = [name for name in ("Food Name", *COLUMNS) if name not in header]
    if missing:
        raise ValueError(f"the CSV has no column called {', '.join(missing)}")
    name_at = header.index("Food Name")
    at = {field: header.index(name) for name, field in COLUMNS.items()}

    presets, skipped = [], []
    for number, row in enumerate(rows, start=2):
        name = row[name_at].strip() if len(row) > name_at else ""
        if not name:
            continue
        try:
            macros = {field: _number(row[i]) for field, i in at.items()}
        except (ValueError, IndexError):
            skipped.append(number)
            continue
        presets.append(Preset(number, name, Nutrition(**macros)))
    return presets, skipped
