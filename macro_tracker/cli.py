"""Look up Purdue menus, log food and weight, and track them against a plan."""

from __future__ import annotations

import argparse
import math
import sqlite3
import sys
from dataclasses import replace
from datetime import date

from . import purdue_api
from .log import FoodLog
from .plan import Plan, protein_ratio_needed
from .presets import parse_presets
from .purdue_api import Nutrition, PurdueAPIError
from .targets import ACTIVITY_MULTIPLIERS, GOAL_CALORIES, SEX_OFFSETS, calculate_targets


class CLIError(Exception):
    """A problem to show the user as one line."""


def _location(text: str) -> str:
    location = purdue_api.canonical_location(text)
    if location is None:
        raise argparse.ArgumentTypeError(
            f"unknown location {text!r} (choose from {', '.join(purdue_api.LOCATIONS)})"
        )
    return location


def _date(text: str) -> date:
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a YYYY-MM-DD date") from None


def _positive(text: str) -> float:
    try:
        value = float(text)
    except ValueError:
        value = math.nan
    if not (math.isfinite(value) and value > 0):
        raise argparse.ArgumentTypeError(f"{text!r} is not a positive number")
    return value


def _percent(text: str) -> float:
    value = _positive(text)
    if value > 100:
        raise argparse.ArgumentTypeError(f"{text!r} is more than 100%")
    return value


def _count(text: str) -> int:
    if not text.isdecimal() or int(text) == 0:
        raise argparse.ArgumentTypeError(f"{text!r} is not a positive whole number")
    return int(text)


def _amounts(n: Nutrition) -> str:
    """Macros in the sheet's column order."""
    return (
        f"{n.calories:.0f} cal | {n.fat:.0f}g fat | {n.carbs:.0f}g carbs | "
        f"{n.fiber:.0f}g fiber | {n.protein:.0f}g protein"
    )


def _macros(n: Nutrition) -> str:
    ratio = "n/a" if n.protein_ratio is None else f"{n.protein_ratio:.1f}"
    return f"{_amounts(n)} | ratio {ratio}"


def cmd_menu(args: argparse.Namespace) -> None:
    meals = purdue_api.fetch_menu(args.location, args.date)
    if args.meal:
        wanted = args.meal.strip().lower()
        names = ", ".join(meal.name for meal in meals) or "none"
        meals = [meal for meal in meals if meal.name.lower() == wanted]
        if not meals:
            raise CLIError(f"no meal called {args.meal!r} that day (meals: {names})")

    nutrition = {}
    if args.macros:
        nutrition = purdue_api.fetch_many_nutrition(
            item.id for meal in meals for item in meal.items if item.nutrition_ready
        )

    print(f"{args.location}, {args.date.isoformat()}")
    if not meals:
        print("No menu posted.")
    for meal in meals:
        print(f"\n== {meal.name} ==")
        if not meal.items:
            print("  Closed, or no menu posted.")
        station = None
        for item in meal.items:
            if item.station != station:
                station = item.station
                print(f"  {station}")
            print(f"    {item.name}  [{item.id}]")
            if args.macros:
                n = nutrition.get(item.id)
                if n is None:
                    print("      no nutrition data")
                else:
                    print(f"      {n.serving_size or '1 serving'}: {_macros(n)}")


def cmd_targets(args: argparse.Namespace) -> None:
    try:
        t = calculate_targets(
            args.weight, args.height, args.age, args.sex, args.activity, args.goal
        )
    except ValueError as error:
        raise CLIError(str(error)) from error
    print(f"BMR          {t.bmr:.0f} cal")
    print(f"Maintenance  {t.maintenance:.0f} cal")
    print(f"Target       {t.calories:.0f} cal ({args.goal})")
    print(f"Protein      {t.protein:.0f} g")
    print(f"Carbs        {t.carbs:.0f} g")
    print(f"Fat          {t.fat:.0f} g")


def cmd_log(args: argparse.Namespace) -> None:
    food_log = FoodLog()
    if args.preset is not None:
        preset = food_log.get_preset(args.preset)
        if preset is None:
            raise CLIError(f"no preset number {args.preset}; look it up with `presets find`")
        item_id, name, nutrition = "preset", preset.name, preset.nutrition
    else:
        if args.location is None:
            raise CLIError("--location is required for a Purdue item")
        details = purdue_api.fetch_item(args.item_id)
        item_id, name, nutrition = args.item_id, details.name, details.nutrition
        if nutrition is None:
            raise CLIError("Purdue has no nutrition data for that item, so it was not logged")
    entry = food_log.add(
        day=date.today(),
        location=args.location or "",
        meal=args.meal.strip().title(),
        item_id=item_id,
        item=args.name or name or item_id,
        servings=args.servings,
        per_serving=nutrition,
    )
    print(f"Logged {entry.servings:g} x {entry.item}: {_macros(entry.eaten)}")


def cmd_today(args: argparse.Namespace) -> None:
    today = date.today()
    food_log = FoodLog()
    entries = food_log.entries(today)
    print(today.isoformat())
    if not entries:
        print("Nothing logged yet.")
    for e in entries:
        place = f" at {e.location}" if e.location else ""
        print(f"  {e.meal}{place}: {e.servings:g} x {e.item}")
        print(f"    {_macros(e.eaten)}")

    eaten = food_log.day_totals(today)
    plan = food_log.get_plan()
    if plan is None:
        if entries:
            print(f"Total: {_macros(eaten)}")
        print("Set a daily plan with `plan` to see what's left.")
        return
    target = plan.for_day(today)
    print(f"\n{'':<10}{'Target':>8}{'Eaten':>8}{'Left':>8}")
    for label, field in (
        ("Calories", "calories"), ("Fat", "fat"), ("Carbs", "carbs"),
        ("Fiber", "fiber"), ("Protein", "protein"),
    ):
        goal, total = getattr(target, field), getattr(eaten, field)
        print(f"{label:<10}{goal:>8,.0f}{total:>8,.0f}{goal - total:>8,.0f}")
    needed = protein_ratio_needed(
        target.calories - eaten.calories, target.protein - eaten.protein
    )
    print(
        "Protein ratio needed: "
        + ("out of calories with protein still short" if needed is None else f"{needed:.1f}")
    )


def cmd_plan(args: argparse.Namespace) -> None:
    food_log = FoodLog()
    given = {
        field: value
        for field, value in (
            ("weekday_calories", args.weekday),
            ("weekend_calories", args.weekend),
            ("protein", args.protein),
            ("fiber", args.fiber),
            ("fat_share", args.fat_percent and args.fat_percent / 100),
            ("carb_share", args.carb_percent and args.carb_percent / 100),
        )
        if value is not None
    }
    plan = food_log.get_plan()
    if given:
        if plan is not None:
            plan = replace(plan, **given)
        elif {"weekday_calories", "weekend_calories", "protein"} <= given.keys():
            plan = Plan(**given)
        else:
            raise CLIError("a new plan needs --weekday, --weekend and --protein")
        if plan.fat_share + plan.carb_share > 1:
            raise CLIError("fat and carbs add up to more than 100% of calories")
        food_log.set_plan(plan)
    if plan is None:
        raise CLIError("no plan yet; set one with --weekday, --weekend and --protein")
    # Any Monday and any Saturday.
    for label, day in (("Weekday", date(2024, 1, 1)), ("Weekend", date(2024, 1, 6))):
        print(f"{label}  {_amounts(plan.for_day(day))}")


def cmd_presets_import(args: argparse.Namespace) -> None:
    try:
        # utf-8-sig also reads files without a byte order mark.
        with open(args.csv, encoding="utf-8-sig", newline="") as file:
            presets, skipped = parse_presets(file)
    except (OSError, ValueError) as error:
        raise CLIError(f"could not import {args.csv}: {error}") from error
    if not presets:
        raise CLIError(f"no foods found in {args.csv}; your presets were not changed")
    FoodLog().replace_presets(presets)
    print(f"Imported {len(presets)} presets.")
    if skipped:
        print(f"Skipped rows with a missing or bad number: {', '.join(map(str, skipped))}")


def cmd_presets_find(args: argparse.Namespace) -> None:
    found = FoodLog().find_presets(args.text)
    if not found:
        raise CLIError(f"no preset matches {args.text!r}")
    for preset in found:
        print(f"{preset.number:>5}  {preset.name}")
        print(f"       {_macros(preset.nutrition)}")


def cmd_weight(args: argparse.Namespace) -> None:
    today = date.today()
    food_log = FoodLog()
    food_log.set_weight(today, args.pounds)
    record = next(r for r in food_log.history() if r.day == today)
    print(f"{record.weight:.1f} lb | lost {record.lost:.1f} | net lost {record.net_lost:.1f}")


def cmd_history(args: argparse.Namespace) -> None:
    records = FoodLog().history()[-args.days:]
    if not records:
        print("Nothing recorded yet.")
        return
    print(
        f"{'Date':<10}{'Weight':>8}{'Lost':>7}{'Net':>7}"
        f"{'Cal':>8}{'Fat':>6}{'Carbs':>7}{'Fiber':>7}{'Protein':>9}"
    )
    for r in records:
        line = r.day.isoformat()
        if r.weight is None:
            line += " " * 22
        else:
            line += f"{r.weight:>8.1f}{r.lost:>7.1f}{r.net_lost:>7.1f}"
        if r.eaten is not None:
            n = r.eaten
            line += (
                f"{n.calories:>8,.0f}{n.fat:>6.0f}{n.carbs:>7.0f}"
                f"{n.fiber:>7.0f}{n.protein:>9.0f}"
            )
        print(line.rstrip())


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="macro_tracker", description=__doc__)
    commands = parser.add_subparsers(required=True, metavar="command")

    menu = commands.add_parser("menu", help="show a dining court's menu")
    menu.add_argument("location", type=_location, metavar="Location")
    menu.add_argument("date", type=_date, nargs="?", default=date.today(),
                      help="YYYY-MM-DD, default today")
    menu.add_argument("--meal", help="only this meal, e.g. Lunch")
    menu.add_argument("--macros", action="store_true", help="also fetch macros per item")
    menu.set_defaults(run=cmd_menu)

    targets = commands.add_parser("targets", help="calculate daily targets")
    targets.add_argument("--weight", type=_positive, required=True, help="pounds")
    targets.add_argument("--height", type=_positive, required=True, help="inches")
    targets.add_argument("--age", type=int, required=True)
    targets.add_argument("--sex", choices=SEX_OFFSETS, required=True)
    targets.add_argument("--activity", choices=ACTIVITY_MULTIPLIERS, required=True)
    targets.add_argument("--goal", choices=GOAL_CALORIES, required=True)
    targets.set_defaults(run=cmd_targets)

    log = commands.add_parser("log", help="log something you ate today")
    food = log.add_mutually_exclusive_group(required=True)
    food.add_argument("item_id", nargs="?", help="the ID in brackets in the menu output")
    food.add_argument("--preset", type=_count, metavar="NUMBER",
                      help="log a preset food instead, by its number in `presets find`")
    log.add_argument("--servings", type=_positive, default=1.0, help="default 1")
    log.add_argument("--location", type=_location, help="required for a Purdue item")
    log.add_argument("--meal", required=True)
    log.add_argument("--name", help="default: the item's own name")
    log.set_defaults(run=cmd_log)

    today = commands.add_parser("today", help="show today's log against your plan")
    today.set_defaults(run=cmd_today)

    plan = commands.add_parser("plan", help="show or change your daily plan")
    plan.add_argument("--weekday", type=_positive, help="calories, Monday to Friday")
    plan.add_argument("--weekend", type=_positive, help="calories, Saturday and Sunday")
    plan.add_argument("--protein", type=_positive, help="grams")
    plan.add_argument("--fiber", type=_positive, help="grams, default 35")
    plan.add_argument("--fat-percent", type=_percent, help="share of calories, default 30")
    plan.add_argument("--carb-percent", type=_percent, help="share of calories, default 40")
    plan.set_defaults(run=cmd_plan)

    presets = commands.add_parser("presets", help="import or search preset foods")
    actions = presets.add_subparsers(required=True, metavar="action")
    load = actions.add_parser("import", help="replace presets with a CSV of the sheet's tab")
    load.add_argument("csv")
    load.set_defaults(run=cmd_presets_import)
    find = actions.add_parser("find", help="search by name, best protein ratio first")
    find.add_argument("text")
    find.set_defaults(run=cmd_presets_find)

    weight = commands.add_parser("weight", help="record today's weight")
    weight.add_argument("pounds", type=_positive)
    weight.set_defaults(run=cmd_weight)

    history = commands.add_parser("history", help="weight and macros by day")
    history.add_argument("--days", type=_count, default=14, help="rows to show, default 14")
    history.set_defaults(run=cmd_history)
    return parser


def main(argv: list[str] | None = None) -> int:
    # Some Windows consoles can't encode every character in an item name.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    args = build_parser().parse_args(argv)
    try:
        args.run(args)
    except (CLIError, PurdueAPIError, sqlite3.Error) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0
