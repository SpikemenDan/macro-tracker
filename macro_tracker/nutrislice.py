"""Client for Nutrislice, the menu service many colleges use.

A college's menus live at https://{host}.api.nutrislice.com. Each menu type
(breakfast, lunch, all-day...) is fetched a week at a time, Sunday to Saturday.
"""

from __future__ import annotations

import json
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date
from typing import Any

from .purdue_api import TIMEOUT_SECONDS, Nutrition

NUTRIENT_FIELDS = {
    "calories": "calories",
    "g_protein": "protein",
    "g_carbs": "carbs",
    "g_fat": "fat",
    "g_fiber": "fiber",
    "g_sugar": "sugar",
    "mg_sodium": "sodium",
}


@dataclass(frozen=True)
class School:
    """A dining hall, cafe or market. Nutrislice calls them all schools."""

    slug: str
    name: str
    menu_types: tuple[tuple[str, str], ...]  # (slug, name)


@dataclass(frozen=True)
class Food:
    id: str
    name: str
    station: str
    nutrition: Nutrition | None


def parse_schools(data: list[dict[str, Any]]) -> list[School]:
    return [
        School(
            slug=school["slug"],
            name=school["name"].strip(),
            menu_types=tuple(
                (menu["slug"], menu.get("name") or menu["slug"].replace("-", " ").title())
                for menu in school.get("active_menu_types") or []
            ),
        )
        for school in data
    ]


def parse_food_nutrition(food: dict[str, Any]) -> Nutrition | None:
    """Macros for one serving, or None if the college published none."""
    values = food.get("rounded_nutrition_info") or {}
    if values.get("calories") is None:
        return None
    size = food.get("serving_size_info") or {}
    parts = (size.get("serving_size_amount"), size.get("serving_size_unit"))
    return Nutrition(
        serving_size=" ".join(str(part).strip() for part in parts if part),
        **{field: float(values.get(key) or 0) for key, field in NUTRIENT_FIELDS.items()},
    )


def parse_week(data: dict[str, Any]) -> dict[date, list[Food]]:
    """Foods by day. Section titles in the list become each food's station."""
    week = {}
    for day in data.get("days") or []:
        station, foods = "", []
        for item in day.get("menu_items") or []:
            if item.get("is_section_title"):
                station = (item.get("text") or "").strip()
            elif food := item.get("food"):
                name = (food.get("name") or "").strip()
                if name:
                    foods.append(
                        Food(str(food["id"]), name, station, parse_food_nutrition(food))
                    )
        week[date.fromisoformat(day["date"])] = foods
    return week


def _get_json(host: str, path: str) -> Any:
    request = urllib.request.Request(
        f"https://{host}.api.nutrislice.com/menu/api/{path}/?format=json",
        headers={"Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return json.load(response)


def fetch_schools(host: str) -> list[School]:
    return parse_schools(_get_json(host, "schools"))


def fetch_week(host: str, school: str, menu_type: str, day: date) -> dict[date, list[Food]]:
    """The week containing `day`."""
    school, menu_type = (urllib.parse.quote(part, safe="") for part in (school, menu_type))
    return parse_week(
        _get_json(host, f"weeks/school/{school}/menu-type/{menu_type}/{day:%Y/%m/%d}")
    )
