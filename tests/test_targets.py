import pytest

from macro_tracker.targets import bmr, calculate_targets


def test_bmr_mifflin_st_jeor():
    # 180 lb = 81.6466 kg, 70 in = 177.8 cm
    # 816.466 + 1111.25 - 100 + 5 = 1832.716
    assert bmr(180, 70, 20, "male") == pytest.approx(1832.716, abs=0.001)
    assert bmr(180, 70, 20, "female") == pytest.approx(1666.716, abs=0.001)


def test_targets():
    t = calculate_targets(180, 70, 20, "male", "moderate", "cut")
    assert t.maintenance == pytest.approx(2840.710, abs=0.001)  # 1832.716 x 1.55
    assert t.calories == pytest.approx(2340.710, abs=0.001)
    assert t.protein == pytest.approx(144)
    assert t.fat == pytest.approx(65.020, abs=0.001)  # 25% of calories / 9
    assert t.carbs == pytest.approx(294.883, abs=0.001)


@pytest.mark.parametrize("goal, change", [("cut", -500), ("maintain", 0), ("bulk", 300)])
def test_goals(goal, change):
    t = calculate_targets(150, 65, 30, "female", "light", goal)
    assert t.calories - t.maintenance == pytest.approx(change)
    assert t.protein * 4 + t.carbs * 4 + t.fat * 9 == pytest.approx(t.calories)


@pytest.mark.parametrize("weight, height, age", [(0, 70, 20), (180, 70, -1), (100, 48, 90)])
def test_impossible_inputs(weight, height, age):
    with pytest.raises(ValueError):
        calculate_targets(weight, height, age, "female", "sedentary", "cut")
