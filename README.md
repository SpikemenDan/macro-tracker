# Purdue Macro Tracker

Look up what Purdue's dining courts are serving, see the macros, work out your
daily targets, and log what you eat and weigh against a daily plan. Needs Python 3.10 or newer and nothing else.

## Use

Run these from the project folder:

```
python -m macro_tracker menu Earhart --meal Lunch --macros
python -m macro_tracker targets --weight 180 --height 70 --age 20 --sex male --activity moderate --goal cut
python -m macro_tracker log <item_id> --servings 1.5 --location Earhart --meal Lunch
python -m macro_tracker plan --weekday 2000 --weekend 2300 --protein 150
python -m macro_tracker today
python -m macro_tracker weight 165.5
python -m macro_tracker history
```

Or run `pip install -e .` once and use `macro-tracker` in place of
`python -m macro_tracker`.

| Command | What it does |
| --- | --- |
| `menu <Location> [date]` | Shows the menu for a day (YYYY-MM-DD, default today). `--meal` picks one meal and `--macros` adds macros per serving. The ID in brackets is what `log` takes. |
| `targets` | Daily calories, protein, carbs and fat. Weight is in pounds, height in inches. |
| `log <item_id>` | Logs food for today. `--servings` defaults to 1, and `--name` replaces the item's name. Use `--preset <number>` instead of an ID for a preset food. |
| `plan` | Shows or changes your daily plan. Fat is 30% of calories, carbs 40% and fiber 35 g unless you set `--fat-percent`, `--carb-percent` or `--fiber`. |
| `today` | Today's entries, then target, eaten and left for each macro. |
| `presets import <csv>` | Replaces your preset foods with a CSV file. |
| `presets find <text>` | Searches presets, best protein ratio first. The number is what `log --preset` takes. |
| `weight <pounds>` | Records today's weight. |
| `history` | Weight, weight lost and macros by day. `--days` defaults to 14. |

- **Locations:** Earhart, Ford, Hillenbrand, Wiley, Windsor
- **Activity:** `sedentary`, `light`, `moderate`, `active`, `very_active`
- **Goal:** `cut` (−500 cal), `maintain`, `bulk` (+300 cal)

Some items, mostly build-your-own bars, have no nutrition data from Purdue. They
show as "no nutrition data" and can't be logged.

**Protein ratio** is grams of protein per 100 calories, so higher is better.
`today` shows the ratio the rest of your day needs to average to reach your
protein target.

## Preset foods

Presets are for food that isn't on a Purdue menu. The CSV needs these columns:
Food Name, Calories per Serving, Fat per Serving, Carbs per Serving, Fiber per
Serving, Protein per Serving. In Google Sheets, open the presets tab and choose
File > Download > Comma Separated Values. A preset's number is its row in the
sheet.

## Your data

Your log is stored only on your computer, in `~/.purdue_macro_tracker.db`.

## How `targets` are calculated

`targets` is a calculator. It doesn't change your `plan`, which is what `today` uses.

Mifflin-St Jeor BMR × activity level, plus the goal adjustment. Protein is 0.8 g
per pound of body weight, fat is 25% of calories, and carbs are the rest. These
are estimates, not medical advice.

## Tests

```
pip install -e ".[dev]"
python -m pytest
```

The tests run offline against saved API responses.

## Roadmap

- "Best plate" suggestions from today's menu that fit the remaining macros
- Web or phone UI
- Year-end Food Wrapped
- Maybe: retail dining, other colleges, a workout tracker

The menu API is undocumented and can change without notice. This project is not
affiliated with Purdue University.
