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
