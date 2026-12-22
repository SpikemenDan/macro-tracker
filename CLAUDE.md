# Macro Tracker

A macro tracker for anyone, modeled on the owner's macro sheet. A website on GitHub
Pages, plus the original Purdue command line tool. The website is not college-specific:
a campus is an optional extra for students, so nothing else may depend on one.
The plan is a year-end "Food Wrapped".

## Commands

- Run: `python -m macro_tracker <command>` (commands are in README.md)
- Set up tests: `pip install -e ".[dev]"`, in a virtual environment
- Test: `python -m pytest` and `node --test tests/site.test.mjs`
- Website: `python -m macro_tracker.site_data [college ...]` saves menus to
  `site/data/` (not committed), then `python -m http.server --directory site`

## Layout

- `macro_tracker/purdue_api.py`: API client. `parse_menu` and `parse_nutrition`
  are pure; `fetch_*` do the network calls. `Nutrition.scaled(servings)`.
- `macro_tracker/targets.py`: calorie and macro targets
- `macro_tracker/plan.py`: weekday/weekend plan and protein ratio needed
- `macro_tracker/presets.py`: reads the sheet's presets tab from CSV
- `macro_tracker/log.py`: all SQLite storage, at `~/.purdue_macro_tracker.db`:
  food log, weigh-ins, plan, presets. `day_totals(day)`, `history()`, and
  `top_locations(year)`, the seed for Food Wrapped.
- `macro_tracker/cli.py`: argument parsing and printing only
- `macro_tracker/nutrislice.py`: client for Nutrislice colleges
- `macro_tracker/site_data.py`: saves menus as JSON; its docstring defines the feed format
- `site/`: the website. Plain ES modules, no build step. The dependencies load
    from CDNs only when needed: MapLibre for the map and Firebase for accounts.
  - `colleges.json`: two colors, place and menu provider for each college
  - `js/core.js`: macro logic, free of page and network code. Keep it matching
    `plan.py`, `targets.py` and `presets.py`.
  - `js/foods.js`: common foods for each meal
  - `js/themes.js`: derives a readable palette from two colors
  - `css/style.css`: the look is minimal, with one idea: color fills from the left
    (the day's band, each food's share line, buttons). No emoji, cards, pills or patterns.
    Labels, headings and buttons are in title case. Full sentences aren't.
  - `js/data.js`: localStorage, menu feeds, USDA search, saved chain menus
  - `js/map.js`: the map, its places (from the map tiles) and place search
  - `js/sync.js`: merges one person's data across devices, free of page and network code
  - `js/account.js`: Google sign-in and syncing through Firebase
  - `js/firebase.js`: the Firebase project's public settings, or null for no sign-in
  - `js/app.js`: pages and dialogs. Build elements with `h()`, never `innerHTML`:
    menu and backup text is untrusted.
- `.github/workflows/site.yml`: tests, saves menus, deploys. Runs on push and twice a day.
- `firestore.rules`: who can read and change account data
- `tests/fixtures/`: real API responses, trimmed

## Rules

- Runtime code uses the standard library only. pytest is the only dev dependency.
- Keep parsing separate from network calls, and tests offline. `tests/conftest.py`
  blocks the network and points the log at a temporary file.
- The repo is public. Never commit a `.db` or `.csv` file, or the owner's own
  calories, weights or foods. Use made-up numbers in tests and docs.

## Website facts

- Purdue and Nutrislice send no CORS headers, so browsers can't call them from this
  site. That is why menus are saved by the workflow.
- If a college fails, `site_data` keeps its last good menus from the workflow cache.
- When a college is on break, the feed holds its last open day, up to 4 weeks back.
- USDA's `DEMO_KEY` allows about 10 requests an hour. Its server sometimes answers a
  good request with 400, so `data.js` retries. Amounts are per 100 g.
- GitHub pauses scheduled workflows after 60 days without a commit.
- Automatic check-in only runs while the Map page is open. Websites can't track
  location in the background. Location is never sent anywhere or saved, only visits.
- Chain menus come from USDA's SR Legacy data, where names are in capitals, such as
  "TACO BELL, Nachos". They cover about 20 US chains and are several years old.
- Signing in is optional. The browser's copy is always the working one, and `sync.js`
  merges it with the account three ways, using the last agreed copy as the base. If saved
  data is missing or unreadable, `data.js` drops that base, or it would look deleted.
- An account is `users/{uid}`, an index of revisions, plus `parts/`: `main`, `foods-0`
  to `foods-7`, `visits-YYYY`, `log-YYYY-MM`. A new kind of part needs a change in
  `firestore.rules`, which the owner pastes into the Firebase console by hand.
- To test accounts, run the Firebase emulators and add `emulator: true` to `CONFIG`.
- The website's log is in localStorage and separate from the command line's database.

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

## Target formula (`targets`)

A calculator only. `today` uses the saved plan, not this.

Inputs in pounds and inches. Mifflin-St Jeor BMR × activity (sedentary 1.2, light
1.375, moderate 1.55, active 1.725, very_active 1.9) + goal (cut −500, maintain 0,
bulk +300). Protein 0.8 g/lb, fat 25% of calories, carbs the rest.

## Log

One row per item eaten: day, location, meal, item, servings, macros. Macros are
stored as eaten (already × servings), so history survives menu changes.
`top_locations` ranks by visits, meaning distinct day + meal pairs.

A preset entry has `item_id` "preset" and may have an empty location, which
`top_locations` ignores. The sheet has no sugar or sodium, so those are stored as
0 for presets but really mean unknown.

## The owner's macro sheet

The tracker follows its logic (Google Sheets, checked 2026-12-19):

- Column order is calories, fat, carbs, fiber, protein. Totals = per serving × servings.
- Plan: separate weekday and weekend calories. Fat is 30% and carbs 40% of
  calories, at 9 and 4 cal/g. Protein and fiber are fixed grams.
- Left = target − eaten.
- Protein ratio = protein / calories × 100. Ratio needed = protein left / calories
  left × 100, or 0 once protein is met. Unlike the sheet, the tracker says so when
  calories run out with protein still short.
- Weight lost = previous weigh-in − this one. Net = first weigh-in − this one.
- Preset names repeat with different macros, so presets are identified by sheet row.

## Roadmap

1. "Best plate" suggestions from today's menu that fit the remaining macros
2. The full Food Wrapped (Progress shows a first version)
3. More colleges
4. Maybe: a workout tracker
