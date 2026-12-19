"""Command line interface: menu, targets, log, today."""

from __future__ import annotations

import argparse
import math
import sqlite3
import sys
from datetime import date

from . import purdue_api
from .log import FoodLog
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


def _macros(n: Nutrition) -> str:
    return (
        f"{n.calories:.0f} cal | {n.protein:.0f}g protein | "
        f"{n.carbs:.0f}g carbs | {n.fat:.0f}g fat"
    )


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
    details = purdue_api.fetch_item(args.item_id)
    if details.nutrition is None:
        raise CLIError("Purdue has no nutrition data for that item, so it was not logged")
    entry = FoodLog().add(
        day=date.today(),
        location=args.location,
        meal=args.meal.strip().title(),
        item_id=args.item_id,
        item=args.name or details.name or args.item_id,
        servings=args.servings,
        per_serving=details.nutrition,
    )
    print(f"Logged {entry.servings:g} x {entry.item}: {_macros(entry.eaten)}")


def cmd_today(args: argparse.Namespace) -> None:
    today = date.today()
    food_log = FoodLog()
    entries = food_log.entries(today)
    print(today.isoformat())
    if not entries:
        print("Nothing logged yet.")
        return
    for e in entries:
        print(f"  {e.meal} at {e.location}: {e.servings:g} x {e.item}")
        print(f"    {_macros(e.eaten)}")
    totals = food_log.day_totals(today)
    print(f"Total: {_macros(totals)}")
    print(
        f"       {totals.fiber:.0f}g fiber | {totals.sugar:.0f}g sugar | "
        f"{totals.sodium:.0f}mg sodium"
    )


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
    log.add_argument("item_id", help="the ID in brackets in the menu output")
    log.add_argument("--servings", type=_positive, default=1.0, help="default 1")
    log.add_argument("--location", type=_location, required=True)
    log.add_argument("--meal", required=True)
    log.add_argument("--name", help="default: Purdue's name for the item")
    log.set_defaults(run=cmd_log)

    today = commands.add_parser("today", help="show today's log and totals")
    today.set_defaults(run=cmd_today)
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
