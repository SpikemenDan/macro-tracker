// Run with: node --test tests/site.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as core from "../site/js/core.js";
import { clean } from "../site/js/data.js";
import { foodEmoji } from "../site/js/emoji.js";
import { THEMES, collegeThemes, contrast, findTheme, palette } from "../site/js/themes.js";

const colleges = JSON.parse(readFileSync(new URL("../site/colleges.json", import.meta.url), "utf8"));
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);
const food = (calories, protein) => ({ ...core.EMPTY, calories, protein });

test("days cross months, years and clock changes", () => {
  assert.equal(core.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(core.addDays("2026-03-08", 1), "2026-03-09");
  assert.equal(core.addDays("2026-11-01", -1), "2026-10-31");
  assert.ok(core.isDay("2026-02-28"));
  for (const bad of ["2026-02-30", "x", "2026-2-3"]) assert.ok(!core.isDay(bad), bad);
});

test("feed rows: missing nutrition is null, not zero", () => {
  const eggs = core.itemFromRow("1", ["Eggs", "1/2 cup", 155, 12, 2, 0, 11, 0, 377]);
  assert.equal(eggs.per.protein, 11);
  assert.equal(eggs.per.sodium, 377);
  assert.equal(core.itemFromRow("2", ["Burrito Bar"]).per, null);
});

test("plan matches the sheet's logic", () => {
  const plan = { weekday: 1800, weekend: 2700, protein: 140, fiber: 35, fatPercent: 30, carbPercent: 40 };
  const friday = core.planForDay(plan, "2026-12-18");
  near(friday.fat, 60);
  near(friday.carbs, 180);
  assert.equal(core.planForDay(plan, "2026-12-19").calories, 2700);
  assert.equal(core.planForDay(plan, "2026-12-20").calories, 2700);
});

test("totals and protein ratios", () => {
  const eaten = core.totals([{ per: food(100, 10), servings: 1.5 }, { per: food(50, 1), servings: 1 }]);
  near(eaten.calories, 200);
  near(eaten.protein, 16);
  near(core.proteinRatio(eaten), 8);
  assert.equal(core.proteinRatio(food(0, 1)), null);
  const target = food(1000, 80);
  near(core.ratioNeeded(target, food(0, 0)), 8);
  assert.equal(core.ratioNeeded(target, food(2000, 90)), 0);
  assert.equal(core.ratioNeeded(target, food(1000, 20)), null);
});

test("calculator agrees with the Python one", () => {
  const t = core.calculateTargets({ weight: 180, height: 70, age: 20, sex: "male", activity: "moderate", goal: "cut" });
  near(t.bmr, 1832.716);
  near(t.calories, 2340.71);
  near(t.protein, 144);
});

test("weight changes, streak and year in food", () => {
  const changes = core.weightChanges({ "2026-01-03": 151, "2026-01-02": 150, "2026-01-05": 148.5 });
  assert.deepEqual(changes.map((c) => [c.lost, c.net]), [[0, 0], [-1, -1], [2.5, 1.5]]);
  const at = (place, meal) => ({ name: "Food", place, meal, servings: 1, per: food(100, 10) });
  const log = { "2026-12-17": [at("Ford", "Lunch")], "2026-12-18": [at("Ford", "Lunch"), at("Ford", "Lunch"), at("", "Snack")], "2025-01-01": [at("Wiley", "Lunch")] };
  assert.equal(core.streak(log, "2026-12-19"), 2);
  assert.equal(core.streak(log, "2026-12-20"), 0);
  const year = core.yearInFood(log, 2026);
  assert.deepEqual(year.places, [["Ford", 2]]);
  assert.equal(year.items, 4);
});

test("preset CSV", () => {
  const header = "Food Name,Calories per Serving:,Fat per Serving:,Carbs per Serving:,Fiber per Serving:,Protein per Serving:,Protein Ratio";
  const { foods, skipped } = core.parsePresets(`\uFEFF${header}\r\nRice,200,1,44,0.5,4,2\r\n,,,,,,\r\nBad,,1,1,1,1,1\r\n"Shake, ""large""","1,200",40,150,2,50,4\r\n`);
  assert.deepEqual(foods.map((f) => [f.id, f.name, f.per.calories]), [["preset-2", "Rice", 200], ["preset-5", 'Shake, "large"', 1200]]);
  assert.deepEqual(skipped, [4]);
  assert.throws(() => core.parsePresets("a,b\n1,2"), /food name/);
});

test("USDA foods scale from 100 g to a portion", () => {
  const nutrients = [[1008, 250], [1003, 12], [1004, 15]].map(([nutrientId, value]) => ({ nutrientId, value }));
  const shake = core.parseUsdaFood({ fdcId: 1, description: "BIG SHAKE", foodNutrients: nutrients, servingSize: 340, servingSizeUnit: "ml", householdServingFullText: "1 BOTTLE" });
  assert.equal(shake.name, "Big Shake");
  assert.equal(shake.portions[0].label, "1 bottle (340 ml)");
  near(core.perPortion(shake.per100, 200).calories, 500);
  assert.ok(core.parseUsdaFood({ fdcId: 2, description: "x", foodNutrients: nutrients }).needsPortions);
  assert.equal(core.parseUsdaFood({ fdcId: 3, description: "x", foodNutrients: [] }), null);
});

test("backups keep good data and drop the rest", () => {
  const good = { name: "Eggs", per: food(100, 10), servings: 2, meal: "Lunch" };
  const out = clean({
    college: "purdue", theme: "diner", custom: { colors: ["red", "blue"] }, plan: { weekday: "lots" },
    log: { "2026-12-01": [good, { ...good, servings: -1 }, { name: 4 }], nope: [good] }, weights: { "2026-12-01": 150, "2026-12-02": "x" },
  });
  assert.equal(out.log["2026-12-01"].length, 1);
  assert.deepEqual(Object.keys(out.log), ["2026-12-01"]);
  assert.deepEqual(out.weights, { "2026-12-01": 150 });
  assert.equal(out.plan, null);
  assert.equal(out.custom, null);
  assert.throws(() => clean([]));
});

test("every theme's text is readable", () => {
  const extremes = [["#000000", "#FFFFFF"], ["#FFFFFF", "#000000"], ["#FFFF00", "#FFFFFF"], ["#777777", "#777777"]];
  const custom = extremes.flatMap((colors) => [{ id: "custom", colors }, { id: "custom", colors, dark: true }]);
  for (const theme of [...THEMES, ...colleges.flatMap(collegeThemes), ...custom]) {
    const p = palette(theme);
    const pairs = [["ink", "bg"], ["ink", "surface"], ["ink", "raised"], ["muted", "bg"], ["muted", "surface"], ["accent", "surface"], ["primary-ink", "primary"], ["button-ink", "button"], ["accent-ink", "accent-fill"], ["protein-text", "surface"]];
    for (const [text, background] of pairs) {
      const ratio = contrast(p[text], p[background]);
      assert.ok(ratio >= 4.2, `${theme.name} ${theme.colors}: ${text} on ${background} is ${ratio.toFixed(2)}`);
    }
  }
});

test("colleges are complete and their themes resolve", () => {
  assert.equal(new Set(colleges.map((c) => c.id)).size, colleges.length);
  for (const c of colleges) {
    for (const key of ["id", "name", "team", "emoji", "pattern"]) assert.ok(c[key], `${c.id} ${key}`);
    assert.ok(c.colors.every((x) => /^#[0-9A-F]{6}$/i.test(x)), c.id);
    if (c.provider) assert.ok(c.timezone, c.id);
    assert.equal(findTheme("college-night", c).dark, true);
  }
  assert.equal(findTheme("college-day", null).id, THEMES[0].id);
});

test("emoji prefers the dish over its ingredients", () => {
  assert.equal(foodEmoji("Chicken Noodle Soup"), "🍲");
  assert.equal(foodEmoji("Scrambled Eggs"), "🍳");
  assert.equal(foodEmoji("Mystery"), "🍽️");
});
