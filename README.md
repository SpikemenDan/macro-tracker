# Macro Tracker

**Website: https://spikemendan.github.io/macro-tracker/**

Log what you eat from restaurants, groceries, your own kitchen or a world map of
places to eat, and watch your day fill up. Students can add their campus to see
what its dining halls are serving. There's also a [command line version](#command-line)
for Purdue.

## Website

- **Food:** restaurants and groceries from USDA FoodData Central, and foods you save
- **Meals:** breakfast, brunch, lunch, dinner, supper and snacks. Pin the ones you
  eat, and pin foods to them for one-tap logging, on the days you choose.
- **Map:** places to eat worldwide. Check in by hand, or automatically while the map
  is open. A chain's menu is downloaded once and kept in your browser, if USDA has it.
- **Progress:** a graph of your weight, what you ate each day, and your year in food
  and places so far
- **Campus dining (optional):** menus for Purdue, Ohio State, Michigan State, Notre
  Dame, Vanderbilt and Illinois (The Dish only), refreshed twice a day, and themes in
  your college's colors

Your log and visits stay in your browser unless you sign in. Your location is never saved. Use You > Download Backup to move it or keep it safe.

Restaurant and grocery search uses a shared USDA key that allows about 10 searches an
hour. For 1,000 an hour, get a [free key](https://fdc.nal.usda.gov/api-key-signup)
and add it under You.

### Connect another college

**If its menus are on Nutrislice** (the menu page is `something.nutrislice.com`),
add an entry to [site/colleges.json](site/colleges.json):

```json
{
  "id": "example", "name": "Example State", "team": "Otter",
  "colors": ["#004B87", "#FFC72C"], "at": [40.0, -83.0],
  "timezone": "America/New_York", "provider": "nutrislice", "host": "something",
  "dining": ["north-hall", "south-hall"]
}
```

`dining` lists the dining halls by the name in their menu page's address.
Everything else counts as retail. `skip` hides a location. `at` is
the campus's latitude and longitude. Leave out `provider` to add only the colors.

**If it has its own API,** add a function to `PROVIDERS` in
[macro_tracker/site_data.py](macro_tracker/site_data.py). The Purdue one is an example.

**If you host the menus yourself,** publish files in the format described at the top
of `site_data.py`, over HTTPS with `Access-Control-Allow-Origin: *`. Then use
You > Connect a Menu.

### Turn on Google sign-in

Accounts let a log follow someone between devices. They're off until
[site/js/firebase.js](site/js/firebase.js) names a Firebase project. The free plan is enough.

1. At [console.firebase.google.com](https://console.firebase.google.com), create a
   project. It doesn't need Analytics.
2. **Authentication > Get started > Google:** turn it on, choose a support email and save.
3. **Authentication > Settings > Authorized domains:** add the site's domain, such as
   `spikemendan.github.io`.
4. **Firestore Database > Create database:** pick a location near you and production
   mode. Then open **Rules**, replace what's there with [firestore.rules](firestore.rules)
   and publish.
5. **Project settings > General > Your apps:** add a web app, without Hosting. Copy the
   `firebaseConfig` values into `CONFIG` in `site/js/firebase.js`. They aren't secret.
   The rules are what protect the data.

### Run it on your computer

```
python -m macro_tracker.site_data
python -m http.server --directory site
```

The first command saves the current menus and takes about a minute. Then open
http://localhost:8000.

## Command line

Look up what Purdue's dining courts are serving, see the macros, work out your
daily targets, and log what you eat and weigh against a daily plan. Needs Python 3.10 or newer and nothing else.

### Use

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

### Preset foods

Presets are for food that isn't on a Purdue menu. The CSV needs these columns:
Food Name, Calories per Serving, Fat per Serving, Carbs per Serving, Fiber per
Serving, Protein per Serving. In Google Sheets, open the presets tab and choose
File > Download > Comma Separated Values. A preset's number is its row in the
sheet.

### Your data

The command line log is stored only on your computer, in `~/.purdue_macro_tracker.db`.
It's separate from the website's.

### How `targets` are calculated

`targets` is a calculator. It doesn't change your `plan`, which is what `today` uses.

Mifflin-St Jeor BMR × activity level, plus the goal adjustment. Protein is 0.8 g
per pound of body weight, fat is 25% of calories, and carbs are the rest. These
are estimates, not medical advice.

## Tests

```
pip install -e ".[dev]"
python -m pytest
node --test tests/site.test.mjs
```

The tests run offline against saved API responses.

## Roadmap

- "Best plate" suggestions from today's menu that fit the remaining macros
- The full year-end Food Wrapped
- More colleges
- Maybe: a workout tracker

Map data is from OpenStreetMap, served by OpenFreeMap and searched with Photon.
The menu APIs are undocumented and can change without notice. This project is not
affiliated with any college, restaurant or Nutrislice.
