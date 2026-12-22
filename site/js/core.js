// Macro logic with no page or network access, so it can be tested with Node.
// Mirrors plan.py, targets.py and presets.py in the Python package.

export const MACROS = ["calories", "fat", "carbs", "fiber", "protein"];
export const FIELDS = [...MACROS, "sugar", "sodium"];
export const EMPTY = Object.freeze(Object.fromEntries(FIELDS.map((f) => [f, 0])));

// --- Days, as local YYYY-MM-DD strings ---

const pad = (n) => String(n).padStart(2, "0");
export const isoDay = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (iso) => new Date(`${iso}T12:00:00`);
export function addDays(iso, n) {
  const d = parseDay(iso);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}
export const isDay = (text) =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(+parseDay(text)) && isoDay(parseDay(text)) === text;

// --- Food ---

/** Feed row [name, serving, ...FIELDS amounts]. A lone [name] has no nutrition. */
export function itemFromRow(id, row) {
  const [name, serving = "", calories, fat, carbs, fiber, protein, sugar, sodium] = row;
  const known = Number.isFinite(calories);
  const per = { calories, fat, carbs, fiber, protein, sugar, sodium };
  for (const f of FIELDS) per[f] = Number.isFinite(per[f]) ? per[f] : 0;
  return { id, name: String(name), serving: String(serving), per: known ? per : null };
}

export const scale = (per, servings) =>
  Object.fromEntries(FIELDS.map((f) => [f, (per[f] || 0) * servings]));

export function totals(entries) {
  const sum = { ...EMPTY };
  for (const e of entries) for (const f of FIELDS) sum[f] += (e.per[f] || 0) * e.servings;
  return sum;
}

/** Grams of protein per 100 calories, or null for a zero-calorie food. */
export const proteinRatio = (per) => (per.calories > 0 ? (per.protein / per.calories) * 100 : null);

// --- Plan ---

export const isWeekend = (iso) => [0, 6].includes(parseDay(iso).getDay());

export function planForDay(plan, iso) {
  const calories = isWeekend(iso) ? plan.weekend : plan.weekday;
  return {
    calories,
    fat: ((plan.fatPercent / 100) * calories) / 9,
    carbs: ((plan.carbPercent / 100) * calories) / 4,
    fiber: plan.fiber,
    protein: plan.protein,
  };
}

/** Ratio the rest of the day must average. 0 = protein met, null = no calories left. */
export function ratioNeeded(target, eaten) {
  const protein = target.protein - eaten.protein;
  const calories = target.calories - eaten.calories;
  if (protein <= 0) return 0;
  return calories > 0 ? (protein / calories) * 100 : null;
}

export const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 };
export const GOALS = { cut: -500, maintain: 0, bulk: 300 };

/** Mifflin-St Jeor. Pounds and inches in; maintenance, goal calories and protein out. */
export function calculateTargets({ weight, height, age, sex, activity, goal }) {
  const bmr =
    10 * weight * 0.45359237 + 6.25 * height * 2.54 - 5 * age + (sex === "male" ? 5 : -161);
  const maintenance = bmr * ACTIVITY[activity];
  return { bmr, maintenance, calories: maintenance + GOALS[goal], protein: 0.8 * weight };
}

export const feetAndInches = (inches) => `${Math.floor(inches / 12)}′ ${inches % 12}″`;

// --- Meals and pins ---

export const MEALS = ["Breakfast", "Brunch", "Lunch", "Dinner", "Supper", "Snack"];
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]; // Sunday first, as Date.getDay counts
export const usualMeals = () => Object.fromEntries(MEALS.map((m) => [m, ["Brunch", "Supper"].includes(m) ? [] : [...EVERY_DAY]]));
const weekday = (iso) => parseDay(iso).getDay();

/** Meals to show on a day: the ones pinned to it, plus any with food, in order. */
export function mealsOn(pinned, iso, entries) {
  const names = new Set([...MEALS.filter((m) => pinned[m]?.includes(weekday(iso))), ...entries.map((e) => e.meal)]);
  const place = (m) => (MEALS.includes(m) ? MEALS.indexOf(m) : MEALS.length);
  return [...names].sort((a, b) => place(a) - place(b));
}
export const pinsOn = (pins, iso, meal) => pins.filter((p) => p.meal === meal && p.days.includes(weekday(iso)));

/** What someone keeps having at a meal, most often first, as last logged. */
export function often(log, meal, limit = 8) {
  const seen = new Map();
  for (const day of Object.keys(log).sort()) {
    for (const e of log[day]) if (e.meal === meal) seen.set(e.name, { entry: e, count: (seen.get(e.name)?.count || 0) + 1 });
  }
  return [...seen.values()].filter((s) => s.count > 1).sort((a, b) => b.count - a.count).slice(0, limit).map((s) => s.entry);
}

export function daysLabel(days) {
  const key = [...days].sort().join("");
  if (key === "0123456") return "Every Day";
  if (key === "12345") return "Weekdays";
  if (key === "06") return "Weekends";
  return days.length ? [...days].sort().map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join(", ") : "Not Pinned";
}

// --- History ---

export function weightChanges(weights) {
  const days = Object.keys(weights).sort();
  return days.map((day, i) => ({
    day,
    weight: weights[day],
    lost: i ? weights[days[i - 1]] - weights[day] : 0,
    net: weights[days[0]] - weights[day],
  }));
}

/** Days in a row with food logged, ending today, or yesterday if today is empty. */
export function streak(log, today) {
  const has = (day) => (log[day] || []).length > 0;
  let day = has(today) ? today : addDays(today, -1);
  let count = 0;
  for (; has(day); day = addDays(day, -1)) count++;
  return count;
}

/** The seed for Food Wrapped. A visit is one meal at one place on one day. */
export function yearInFood(log, year) {
  const visits = new Map();
  const foods = new Map();
  const result = { days: 0, items: 0, protein: 0 };
  for (const [day, entries] of Object.entries(log)) {
    if (!day.startsWith(`${year}-`) || !entries.length) continue;
    result.days++;
    for (const e of entries) {
      result.items++;
      result.protein += (e.per.protein || 0) * e.servings;
      foods.set(e.name, (foods.get(e.name) || 0) + 1);
      if (e.place) {
        if (!visits.has(e.place)) visits.set(e.place, new Set());
        visits.get(e.place).add(`${day}|${e.meal}`);
      }
    }
  }
  const top = (pairs) => pairs.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  result.places = top([...visits].map(([place, set]) => [place, set.size]));
  result.foods = top([...foods]);
  return result;
}

// --- Places and visits ---

/** Meters between two {lat, lon} points. */
export function distance(a, b) {
  const rad = Math.PI / 180;
  const s = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Local time as YYYY-MM-DDTHH:MM, so a visit keeps the day it felt like. */
export const localTime = (d = new Date()) => `${isoDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const isTime = (text) =>
  typeof text === "string" && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(text) && isDay(text.slice(0, 10));

const STAY = 3 * 60 * 1000;
/**
 * Decide whether someone has stopped at a place. Pass back what it returned last time.
 * It needs a good fix, one place clearly closer than the rest, and a few minutes there.
 */
export function arrival(previous, fix, spots, now) {
  const near = spots.map((spot) => ({ spot, meters: distance(fix, spot) })).sort((a, b) => a.meters - b.meters);
  const [first, second] = near;
  if (!first || first.meters > 40 || fix.accuracy > 50 || (second && second.meters - first.meters < 12)) return null;
  const since = previous?.spot.id === first.spot.id ? previous.since : now;
  return { spot: first.spot, since, arrived: now - since >= STAY };
}

/** Where someone went this year. Branches of a chain rank together. */
export function yearInPlaces(visits, year) {
  const mine = visits.filter((v) => v.at.startsWith(`${year}-`));
  const names = new Map();
  for (const v of mine) names.set(v.name, (names.get(v.name) || 0) + 1);
  return {
    visits: mine.length,
    places: new Set(mine.map((v) => v.spot)).size,
    top: [...names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5),
  };
}

const plain = (name) => name.normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const brandKey = (name) => plain(name).replace(/(.) pizza$/, "$1").replace(/^the /, "");

/** The connected college's own location for a place on the map, if it is one. */
export function campusLocation(spot, locations, campus) {
  if (!campus || distance(spot, { lat: campus[0], lon: campus[1] }) > 5000) return null;
  const name = plain(spot.name);
  return locations.find((l) => {
    const other = plain(l.name);
    return name === other || name.startsWith(`${other} `) || other.startsWith(`${name} `);
  }) || null;
}

/** USDA results that really are this chain's, without its name on every item. */
export function chainFoods(results, name) {
  const brand = brandKey(name);
  if (!brand) return [];
  return results.flatMap((raw) => {
    const food = parseUsdaFood(raw);
    if (!food) return [];
    if (raw.dataType === "Branded") {
      return [raw.brandName, raw.brandOwner].some((b) => b && `${brandKey(b)} `.startsWith(`${brand} `)) ? [food] : [];
    }
    // Restaurant entries look like "TACO BELL, Nachos". Generic ones like "Taco shells" aren't capitals.
    const [lead] = raw.description.split(/, | (?=\d)/);
    const letters = lead.replace(/\P{L}/gu, "");
    const capitals = letters.replace(/\P{Lu}/gu, "").length / letters.length;
    if (!(capitals >= 0.8) || brandKey(lead) !== brand) return [];
    const rest = raw.description.slice(lead.length).replace(/^[,\s]+/, "");
    return [{ ...food, name: titleCase(rest) }];
  });
}

// --- Preset CSV, as exported from the macro sheet ---

export function parseCSV(text) {
  const rows = [[]];
  let cell = "";
  let quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") {
      rows.at(-1).push(cell);
      cell = "";
      if (c === "\n") rows.push([]);
    } else if (c !== "\r") cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}

export function parsePresets(text) {
  const [header, ...rows] = parseCSV(text);
  const names = header.map((h) => h.trim().replace(/:$/, "").toLowerCase());
  const column = (name) => {
    const i = names.indexOf(name);
    if (i < 0) throw new Error(`The CSV has no “${name}” column.`);
    return i;
  };
  const nameAt = column("food name");
  const at = Object.fromEntries(MACROS.map((m) => [m, column(`${m} per serving`)]));
  const foods = [];
  const skipped = [];
  rows.forEach((row, i) => {
    const name = (row[nameAt] || "").trim();
    if (!name) return;
    const per = { ...EMPTY };
    for (const m of MACROS) {
      const text = (row[at[m]] || "").replace(/,/g, "").trim();
      per[m] = text === "" ? NaN : Number(text);
    }
    if (MACROS.some((m) => !Number.isFinite(per[m]))) skipped.push(i + 2);
    else foods.push({ id: `preset-${i + 2}`, name, serving: "1 serving", per });
  });
  return { foods, skipped };
}

// --- USDA FoodData Central ---

const USDA_IDS = { calories: 1008, fat: 1004, carbs: 1005, fiber: 1079, protein: 1003, sugar: 2000, sodium: 1093 };

/** Search results give amounts per 100 g; portions say how many grams to scale to. */
export function parseUsdaFood(food) {
  const values = new Map((food.foodNutrients || []).map((n) => [n.nutrientId, n.value]));
  if (!Number.isFinite(values.get(USDA_IDS.calories))) return null;
  const per100 = Object.fromEntries(FIELDS.map((f) => [f, values.get(USDA_IDS[f]) || 0]));
  const portions = [];
  if (food.servingSize > 0) {
    const unit = /^(ml|mlt)$/i.test(food.servingSizeUnit || "") ? "ml" : "g";
    const size = `${+food.servingSize.toFixed(1)} ${unit}`;
    const household = (food.householdServingFullText || "").toLowerCase();
    portions.push({ label: household ? `${household} (${size})` : size, grams: food.servingSize });
  }
  for (const m of food.foodMeasures || []) {
    if (m.gramWeight > 0 && !/not specified/i.test(m.disseminationText || "")) {
      portions.push({ label: m.disseminationText, grams: m.gramWeight });
    }
  }
  return {
    id: `usda-${food.fdcId}`,
    fdcId: food.fdcId,
    name: titleCase(food.description || ""),
    brand: food.brandName || food.brandOwner || "",
    per100,
    portions,
    // Older restaurant entries only list their portions on the detail page.
    needsPortions: portions.length === 0,
  };
}

export const parseUsdaPortions = (detail) =>
  (detail.foodPortions || [])
    .filter((p) => p.gramWeight > 0)
    .map((p) => ({
      label: p.portionDescription || [p.amount, p.modifier].filter(Boolean).join(" ") || "1 portion",
      grams: p.gramWeight,
    }));

export const perPortion = (per100, grams) => scale(per100, grams / 100);

export function titleCase(text) {
  if (text !== text.toUpperCase()) return text;
  return text.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, gap, letter) => gap + letter.toUpperCase());
}
