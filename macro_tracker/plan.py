"""Daily plan, using the same logic as the owner's macro sheet.

Calories are set separately for weekdays and weekends. Fat and carbs are shares
of those calories; protein and fiber are fixed grams.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

from .purdue_api import Nutrition
from .targets import CALORIES_PER_G_CARBS, CALORIES_PER_G_FAT


@dataclass(frozen=True)
class Plan:
    weekday_calories: float
    weekend_calories: float
    protein: float
    fiber: float = 35.0
    fat_share: float = 0.30
    carb_share: float = 0.40

    def for_day(self, day: date) -> Nutrition:
        """Recommended amounts. Sugar and sodium have no target and stay 0."""
        weekend = day.weekday() >= 5
        calories = self.weekend_calories if weekend else self.weekday_calories
        return Nutrition(
            calories=calories,
            fat=self.fat_share * calories / CALORIES_PER_G_FAT,
            carbs=self.carb_share * calories / CALORIES_PER_G_CARBS,
            fiber=self.fiber,
            protein=self.protein,
        )


def protein_ratio_needed(calories_left: float, protein_left: float) -> float | None:
    """Protein ratio the rest of the day's food must average to hit the target.

    0 once protein is met. None if protein is short but no calories are left; the
    sheet shows 0 or a negative number there, which reads as if all is well.
    """
    if protein_left <= 0:
        return 0.0
    if calories_left <= 0:
        return None
    return protein_left / calories_left * 100
