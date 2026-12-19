import pytest

from macro_tracker.presets import parse_presets

HEADER = (
    "Food Name,Calories per Serving:,Fat per Serving:,Carbs per Serving:,"
    "Fiber per Serving:,Protein per Serving:,Protein Ratio (Higher = Better)"
)


def test_parse_presets_keeps_sheet_row_numbers():
    lines = [HEADER, "Rice,200,1,44,0.5,4,2", ",,,,,,", "Bad,?,1,1,1,1,1",
             '"Shake, large","1,200",40,150,2,50,4.17']
    presets, skipped = parse_presets(lines)
    assert [(p.number, p.name) for p in presets] == [(2, "Rice"), (5, "Shake, large")]
    assert presets[0].nutrition.carbs == 44
    assert presets[1].nutrition.calories == 1200
    assert skipped == [4]


@pytest.mark.parametrize("lines", [[], ["Food Name,Calories per Serving:"]])
def test_wrong_file(lines):
    with pytest.raises(ValueError):
        parse_presets(lines)
