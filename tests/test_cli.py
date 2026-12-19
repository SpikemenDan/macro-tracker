import pytest

from macro_tracker import purdue_api
from macro_tracker.cli import main

EGGS = "6c883ba0-e283-4086-ab01-e181a6615435"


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
    assert "1/2 Cup: 155 cal | 11g protein | 2g carbs | 12g fat" in out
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
    assert "Total: 464 cal | 33g protein | 7g carbs | 37g fat" in out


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
        ["menu", "Earhart", "12/10/2026"],
        ["log", EGGS, "--location", "Earhart", "--meal", "Lunch", "--servings", "-1"],
        ["log", EGGS, "--location", "Earhart", "--meal", "Lunch", "--servings", "nan"],
    ],
)
def test_bad_arguments(args):
    with pytest.raises(SystemExit) as exit_info:
        main(args)
    assert exit_info.value.code == 2
