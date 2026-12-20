"""Client for Purdue's undocumented dining menu API.

The parse_* functions take decoded JSON and never touch the network, so they can
be tested offline. The fetch_* functions do the HTTP calls and hand off to them.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import date
from typing import Any, Iterable

BASE_URL = "https://api.hfs.purdue.edu/menus/v2"
LOCATIONS = ("Earhart", "Ford", "Hillenbrand", "Wiley", "Windsor")
TIMEOUT_SECONDS = 20
MAX_WORKERS = 8


class PurdueAPIError(Exception):
    """The menu API could not be reached or returned something unusable."""


@dataclass(frozen=True)
class Nutrition:
    """Macros for some amount of food. Grams, except calories and sodium (mg)."""

    serving_size: str = ""
    calories: float = 0.0
    protein: float = 0.0
    carbs: float = 0.0
    fat: float = 0.0
    fiber: float = 0.0
    sugar: float = 0.0
    sodium: float = 0.0

    @property
    def protein_ratio(self) -> float | None:
        """Grams of protein per 100 calories, or None for a zero-calorie food."""
        return self.protein / self.calories * 100 if self.calories > 0 else None

    def scaled(self, servings: float) -> Nutrition:
        """Macros for `servings` servings. serving_size still describes one."""
        return replace(self, **{f: getattr(self, f) * servings for f in MACRO_FIELDS})


# API nutrient name -> Nutrition field. The inconsistent capitals are Purdue's.
NUTRIENT_FIELDS = {
    "Calories": "calories",
    "Protein": "protein",
    "Total Carbohydrate": "carbs",
    "Total fat": "fat",
    "Dietary Fiber": "fiber",
    "Sugar": "sugar",
    "Sodium": "sodium",
}
MACRO_FIELDS = tuple(NUTRIENT_FIELDS.values())


@dataclass(frozen=True)
class MenuItem:
    id: str
    name: str
    station: str
    nutrition_ready: bool


@dataclass(frozen=True)
class Meal:
    name: str
    items: tuple[MenuItem, ...]


@dataclass(frozen=True)
class Location:
    name: str
    is_dining_court: bool  # otherwise retail, such as an On-the-GO! or Pete's Za


@dataclass(frozen=True)
class ItemDetails:
    name: str
    nutrition: Nutrition | None


def canonical_location(name: str) -> str | None:
    """The API's spelling of a dining court, or None if it isn't one."""
    return next((loc for loc in LOCATIONS if loc.lower() == name.strip().lower()), None)


def parse_locations(data: dict[str, Any]) -> list[Location]:
    """Every place with a menu. Unlike LOCATIONS, this includes retail."""
    return [
        Location(place["Name"], place.get("Type") == "Dining Courts")
        for place in data.get("Location") or []
    ]


def parse_menu(data: dict[str, Any]) -> list[Meal]:
    """Meals in API order. A closed meal has no items."""
    return [
        Meal(
            name=meal["Name"],
            items=tuple(
                MenuItem(
                    id=item["ID"],
                    name=item["Name"].strip(),
                    station=station["Name"],
                    nutrition_ready=bool(item.get("NutritionReady")),
                )
                for station in meal.get("Stations") or []
                for item in station.get("Items") or []
            ),
        )
        for meal in data.get("Meals") or []
    ]


def parse_nutrition(data: dict[str, Any]) -> Nutrition | None:
    """Macros for one serving, or None if Purdue has no nutrition for the item.

    Uses the precise Value, not the rounded LabelValue.
    """
    rows = {row["Name"]: row for row in data.get("Nutrition") or []}
    if (rows.get("Calories") or {}).get("Value") is None:
        return None
    return Nutrition(
        serving_size=(rows.get("Serving Size") or {}).get("LabelValue") or "",
        **{
            field: float((rows.get(name) or {}).get("Value") or 0.0)
            for name, field in NUTRIENT_FIELDS.items()
        },
    )


def _get_json(path: str) -> Any:
    request = urllib.request.Request(
        f"{BASE_URL}/{path}", headers={"Accept": "application/json"}
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        # Unknown items and locations often come back as 500, not 404.
        raise PurdueAPIError(
            f"Purdue's menu API returned HTTP {error.code} for {path}"
        ) from error
    except (OSError, ValueError) as error:
        raise PurdueAPIError(f"Could not read Purdue's menu API: {error}") from error


def fetch_locations() -> list[Location]:
    return parse_locations(_get_json("locations"))


def fetch_menu(location: str, day: date) -> list[Meal]:
    """`location` must use the API's exact capitals; see canonical_location."""
    return parse_menu(
        _get_json(f"locations/{urllib.parse.quote(location, safe='')}/{day.isoformat()}")
    )


def fetch_item(item_id: str) -> ItemDetails:
    data = _get_json(f"items/{urllib.parse.quote(item_id, safe='')}")
    return ItemDetails(name=(data.get("Name") or "").strip(), nutrition=parse_nutrition(data))


def fetch_nutrition(item_id: str) -> Nutrition | None:
    return fetch_item(item_id).nutrition


def fetch_many_nutrition(item_ids: Iterable[str]) -> dict[str, Nutrition | None]:
    """Nutrition by item ID, fetched a few at a time and once per distinct ID."""
    ids = list(dict.fromkeys(item_ids))
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        return dict(zip(ids, pool.map(fetch_nutrition, ids)))
