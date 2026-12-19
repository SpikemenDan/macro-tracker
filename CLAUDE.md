# Purdue Macro Tracker

A macro tracker built on Purdue dining data, modeled on the owner's Excel macro
sheet. It may later become an app for any college, with a year-end "Food Wrapped".

## Commands

- Run: `python -m macro_tracker <menu|targets|log|today>` (see README.md)
- Set up tests: `pip install -e ".[dev]"`, in a virtual environment
- Test: `python -m pytest`

## Layout

- `macro_tracker/purdue_api.py`: API client. `parse_menu` and `parse_nutrition`
  are pure; `fetch_*` do the network calls. `Nutrition.scaled(servings)`.
- `macro_tracker/targets.py`: calorie and macro targets
- `macro_tracker/log.py`: SQLite log at `~/.purdue_macro_tracker.db`.
  `day_totals(day)`, and `top_locations(year)`, the seed for Food Wrapped.
- `macro_tracker/cli.py`: argument parsing and printing only
- `tests/fixtures/`: real API responses, trimmed

## Rules

- Runtime code uses the standard library only. pytest is the only dev dependency.
- Keep parsing separate from network calls, and tests offline. `tests/conftest.py`
  blocks the network and points the log at a temporary file.
- Never commit a `.db` file: it is someone's personal food log.

## Purdue menu API

Undocumented. Last checked 2026-12-19.

- `GET https://api.hfs.purdue.edu/menus/v2/locations/{Location}/{YYYY-MM-DD}`
  → `{"Meals":[{"Name","Status","Stations":[{"Name","Items":[{"ID","Name","NutritionReady"}]}]}]}`
- `GET https://api.hfs.purdue.edu/menus/v2/items/{ItemID}`
  → `{"Name","Nutrition":[{"Name":"Calories","Value":154.5,"LabelValue":"155"}, ...]}`

Things to know:

- Locations are case-sensitive: Earhart, Ford, Hillenbrand, Wiley, Windsor. The
  CLI accepts any case and corrects it.
- Unknown item IDs and wrong-case locations return HTTP 500. Malformed IDs return 404.
- Closed meals are still listed, with `"Status":"Closed"` and no stations.
- Meal names vary by court: Breakfast, Brunch, Lunch, Late Lunch, Dinner.
- About 10% of items have `NutritionReady: false` and no `Nutrition` key.
  `parse_nutrition` returns None for them. Never treat that as zero calories.
- Nutrient names have uneven capitals: "Serving Size" (LabelValue only),
  "Calories", "Protein", "Total Carbohydrate", "Total fat", "Dietary Fiber",
  "Sugar", "Sodium".
- Item names can have trailing spaces, and an item's own name can differ from
  its name on the menu.

## Target formula

Inputs in pounds and inches. Mifflin-St Jeor BMR × activity (sedentary 1.2, light
1.375, moderate 1.55, active 1.725, very_active 1.9) + goal (cut −500, maintain 0,
bulk +300). Protein 0.8 g/lb, fat 25% of calories, carbs the rest.

## Log

One row per item eaten: day, location, meal, item, servings, macros. Macros are
stored as eaten (already × servings), so history survives menu changes.
`top_locations` ranks by visits, meaning distinct day + meal pairs.

## Next

Match the columns and logic of the owner's Excel macro sheet (not yet provided).

## Roadmap

1. Day view: target vs eaten vs remaining
2. "Best plate" suggestions from today's menu that fit the remaining macros
3. Web or phone UI
4. Food Wrapped
5. Maybe: retail dining, other colleges, a workout tracker
