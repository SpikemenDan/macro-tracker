import pytest

from macro_tracker import purdue_api
from macro_tracker.cli import main

EGGS = "6c883ba0-e283-4086-ab01-e181a6615435"
PRESETS = """\
Food Name,Calories per Serving:,Fat per Serving:,Carbs per Serving:,Fiber per Serving:,Protein per Serving:,Protein Ratio (Higher = Better)
Yogurt,200,8,12,0,18,9
Bread,100,1,20,2,4,4
Yogurt,100,0,6,0,20,20
"""


@pytest.fixture
def api(monkeypatch, load):
    def get_json(path):
        if path.startswith("locations/"):
            return load("menu_closed.json" if path.endswith("2026-12-19") else "menu.json")
        return load("item_no_nutrition.json" if path == "items/none" else "item.json")

    monkeypatch.setattr(purdue_api, "_get_json", get_json)


def test_menu_one_meal_with_macros(api, capsys):
    assert main(["menu", "earhart", "2026-12-10", "--meal", "breakfast", "--macros"]) == 0
    out = capsys.readouterr().out
    assert "Earhart, 2026-12-10" in out
    assert f"Scrambled Eggs  [{EGGS}]" in out
    assert "1/2 Cup: 155 cal | 12g fat | 2g carbs | 0g fiber | 11g protein | ratio 7.2" in out
    assert "no nutrition data" in out
    assert "Dinner" not in out


def test_menu_closed(api, capsys):
    assert main(["menu", "Earhart", "2026-12-19"]) == 0
    assert "Closed, or no menu posted." in capsys.readouterr().out


def test_menu_unknown_meal(api, capsys):
    assert main(["menu", "Earhart", "2026-12-10", "--meal", "Brunch"]) == 1
    assert "Breakfast, Lunch, Dinner" in capsys.readouterr().err


def test_log_then_today(api, capsys):
    assert main(["log", EGGS, "--servings", "2", "--location", "earhart", "--meal", "lunch"]) == 0
    assert main(["log", EGGS, "--location", "Earhart", "--meal", "Lunch", "--name", "Eggs"]) == 0
    capsys.readouterr()
    assert main(["today"]) == 0
    out = capsys.readouterr().out
    assert "Lunch at Earhart: 2 x Scrambled Eggs" in out
    assert "1 x Eggs" in out
    assert "Total: 464 cal | 37g fat | 7g carbs | 0g fiber | 33g protein | ratio 7.2" in out


def test_log_refuses_item_without_nutrition(api, capsys):
    assert main(["log", "none", "--location", "Earhart", "--meal", "Lunch"]) == 1
    assert "not logged" in capsys.readouterr().err
    main(["today"])
    assert "Nothing logged yet." in capsys.readouterr().out


def test_targets(capsys):
    args = "targets --weight 180 --height 70 --age 20 --sex male --activity moderate --goal cut"
    assert main(args.split()) == 0
    assert "2341 cal (cut)" in capsys.readouterr().out


@pytest.mark.parametrize(
    "args",
    [
        ["menu", "Nowhere"],
        ["log", "--location", "Earhart", "--meal", "Lunch"],
        ["history", "--days", "0"],
        ["menu", "Earhart", "12/10/2026"],
        ["log", EGGS, "--location", "Earhart", "--meal", "Lunch", "--servings", "-1"],
        ["log", EGGS, "--location", "Earhart", "--meal", "Lunch", "--servings", "nan"],
    ],
)
def test_bad_arguments(args):
    with pytest.raises(SystemExit) as exit_info:
        main(args)
    assert exit_info.value.code == 2


def test_purdue_item_needs_location(api, capsys):
    assert main(["log", EGGS, "--meal", "Lunch"]) == 1
    assert "--location" in capsys.readouterr().err


def test_plan_presets_and_today(tmp_path, capsys):
    csv = tmp_path / "presets.csv"
    csv.write_text(PRESETS, encoding="utf-8")
    assert main(["presets", "import", str(csv)]) == 0
    assert "Imported 3 presets." in capsys.readouterr().out
    assert main(["presets", "find", "yogurt"]) == 0
    out = capsys.readouterr().out
    assert out.index("    4  Yogurt") < out.index("    2  Yogurt")

    assert main("plan --weekday 2000 --weekend 2000 --protein 150".split()) == 0
    assert main("plan --fiber 30".split()) == 0  # keeps the rest
    assert "2000 cal | 67g fat | 200g carbs | 30g fiber | 150g protein" in capsys.readouterr().out

    assert main("log --preset 4 --servings 2 --meal snack".split()) == 0
    capsys.readouterr()
    assert main(["today"]) == 0
    out = capsys.readouterr().out
    assert "Snack: 2 x Yogurt" in out
    assert "Calories     2,000     200   1,800" in out
    assert "Protein        150      40     110" in out
    assert "Protein ratio needed: 6.1" in out


def test_failed_import_keeps_presets(tmp_path, capsys):
    good, bad = tmp_path / "good.csv", tmp_path / "bad.csv"
    good.write_text(PRESETS, encoding="utf-8")
    bad.write_text("Name,Calories\nX,1\n", encoding="utf-8")
    main(["presets", "import", str(good)])
    assert main(["presets", "import", str(bad)]) == 1
    assert "Food Name" in capsys.readouterr().err
    assert main(["presets", "find", "bread"]) == 0


def test_plan_errors():
    assert main(["plan", "--fiber", "30"]) == 1
    assert main(["plan"]) == 1
    args = "plan --weekday 2000 --weekend 2000 --protein 150 --fat-percent 70"
    assert main(args.split()) == 1


def test_weight_and_history(capsys):
    assert main(["history"]) == 0
    assert "Nothing recorded yet." in capsys.readouterr().out
    assert main(["weight", "150"]) == 0
    assert main(["weight", "151.5"]) == 0  # replaces today's
    assert "151.5 lb | lost 0.0 | net lost 0.0" in capsys.readouterr().out
    assert main(["history"]) == 0
    assert "151.5" in capsys.readouterr().out
