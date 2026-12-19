"""Daily calorie and macro targets."""

from __future__ import annotations

from dataclasses import dataclass

KG_PER_LB = 0.45359237
CM_PER_INCH = 2.54

ACTIVITY_MULTIPLIERS = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "active": 1.725,
    "very_active": 1.9,
}
GOAL_CALORIES = {"cut": -500, "maintain": 0, "bulk": 300}
SEX_OFFSETS = {"male": 5, "female": -161}

PROTEIN_G_PER_LB = 0.8
FAT_CALORIE_SHARE = 0.25
CALORIES_PER_G_PROTEIN = 4
CALORIES_PER_G_CARBS = 4
CALORIES_PER_G_FAT = 9


@dataclass(frozen=True)
class Targets:
    bmr: float
    maintenance: float
    calories: float
    protein: float
    carbs: float
    fat: float


def bmr(weight_lb: float, height_in: float, age: int, sex: str) -> float:
    """Mifflin-St Jeor basal metabolic rate, in calories per day."""
    return (
        10 * weight_lb * KG_PER_LB
        + 6.25 * height_in * CM_PER_INCH
        - 5 * age
        + SEX_OFFSETS[sex]
    )


def calculate_targets(
    weight_lb: float, height_in: float, age: int, sex: str, activity: str, goal: str
) -> Targets:
    if min(weight_lb, height_in, age) <= 0:
        raise ValueError("weight, height and age must be positive")
    base = bmr(weight_lb, height_in, age, sex)
    maintenance = base * ACTIVITY_MULTIPLIERS[activity]
    calories = maintenance + GOAL_CALORIES[goal]
    protein = PROTEIN_G_PER_LB * weight_lb
    fat = calories * FAT_CALORIE_SHARE / CALORIES_PER_G_FAT
    carbs = (
        calories - protein * CALORIES_PER_G_PROTEIN - fat * CALORIES_PER_G_FAT
    ) / CALORIES_PER_G_CARBS
    if carbs < 0:
        raise ValueError("these inputs leave no calories for carbs; check them")
    return Targets(base, maintenance, calories, protein, carbs, fat)
