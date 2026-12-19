# Purdue Macro Tracker

Look up what Purdue's dining courts are serving, see the macros, work out your
daily targets, and log what you eat. Needs Python 3.10 or newer and nothing else.

## Use

Run these from the project folder:

```
python -m macro_tracker menu Earhart --meal Lunch --macros
python -m macro_tracker targets --weight 180 --height 70 --age 20 --sex male --activity moderate --goal cut
python -m macro_tracker log <item_id> --servings 1.5 --location Earhart --meal Lunch
python -m macro_tracker today
```

Or run `pip install -e .` once and use `macro-tracker` in place of
`python -m macro_tracker`.

| Command | What it does |
| --- | --- |
| `menu <Location> [date]` | Shows the menu for a day (YYYY-MM-DD, default today). `--meal` picks one meal and `--macros` adds macros per serving. The ID in brackets is what `log` takes. |
| `targets` | Daily calories, protein, carbs and fat. Weight is in pounds, height in inches. |
| `log <item_id>` | Logs food for today. `--servings` defaults to 1, and `--name` replaces Purdue's name for the item. |
| `today` | Today's entries and totals. |

- **Locations:** Earhart, Ford, Hillenbrand, Wiley, Windsor
- **Activity:** `sedentary`, `light`, `moderate`, `active`, `very_active`
- **Goal:** `cut` (−500 cal), `maintain`, `bulk` (+300 cal)

Some items, mostly build-your-own bars, have no nutrition data from Purdue. They
show as "no nutrition data" and can't be logged.

Your log is stored only on your computer, in `~/.purdue_macro_tracker.db`.

## How targets are calculated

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

- Day view of target vs eaten vs remaining
- "Best plate" suggestions from today's menu that fit the remaining macros
- Web or phone UI
- Year-end Food Wrapped
- Maybe: retail dining, other colleges, a workout tracker

The menu API is undocumented and can change without notice. This project is not
affiliated with Purdue University.
