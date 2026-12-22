// Saved data (this browser only), college menu feeds, and USDA search.
import { ACTIVITY, FIELDS, GOALS, isDay, itemFromRow, parseUsdaFood, parseUsdaPortions } from "./core.js";

const KEY = "macro-tracker";
const USDA = "https://api.nal.usda.gov/fdc/v1";

const fresh = () => ({
  version: 1, college: null, otherCollege: null, theme: "lunch-tray", custom: null,
  plan: null, body: null, log: {}, weights: {}, foods: [], usdaKey: "", feed: "",
});

const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isAmount = (x) => Number.isFinite(x) && x >= 0;
const isFood = (f) => isObject(f) && typeof f.name === "string" && isObject(f.per) && FIELDS.every((k) => isAmount(f.per[k] ?? 0));
const isColor = (c) => /^#[0-9a-f]{6}$/i.test(c);

/** Keep only well-formed data, so a bad backup file can't break the page. */
export function clean(raw) {
  const out = fresh();
  if (!isObject(raw)) throw new Error("That file isn't a Macro Tracker backup.");
  for (const key of ["theme", "usdaKey", "feed"]) if (typeof raw[key] === "string") out[key] = raw[key];
  if (typeof raw.college === "string") out.college = raw.college;
  const other = raw.otherCollege;
  if (isObject(other) && typeof other.name === "string" && other.colors?.length === 2 && other.colors.every(isColor)) {
    out.otherCollege = { name: other.name, colors: [...other.colors] };
  }
  if (isObject(raw.custom) && raw.custom.colors?.length === 2 && raw.custom.colors.every(isColor)) {
    out.custom = { colors: [...raw.custom.colors], dark: !!raw.custom.dark };
  }
  const planKeys = ["weekday", "weekend", "protein", "fiber", "fatPercent", "carbPercent"];
  if (isObject(raw.plan) && planKeys.every((k) => isAmount(raw.plan[k]))) {
    out.plan = Object.fromEntries(planKeys.map((k) => [k, raw.plan[k]]));
  }
  // What the calculator was told, so it can be adjusted later.
  const b = raw.body;
  if (isObject(b) && ["weight", "height", "age"].every((k) => isAmount(b[k])) && ["male", "female"].includes(b.sex)
    && Object.hasOwn(ACTIVITY, b.activity) && Object.hasOwn(GOALS, b.goal)) {
    out.body = { weight: b.weight, height: b.height, age: b.age, sex: b.sex, activity: b.activity, goal: b.goal, rest: !!b.rest };
  }
  for (const [day, entries] of Object.entries(isObject(raw.log) ? raw.log : {})) {
    if (!isDay(day) || !Array.isArray(entries)) continue;
    const good = entries.filter((e) => isFood(e) && e.servings > 0 && Number.isFinite(e.servings));
    if (good.length) {
      out.log[day] = good.map((e) => ({
        key: String(e.key || crypto.randomUUID()), id: String(e.id ?? ""), name: e.name,
        serving: String(e.serving ?? ""), servings: e.servings, per: e.per,
        meal: String(e.meal || "Snack"), place: String(e.place || ""),
      }));
    }
  }
  for (const [day, pounds] of Object.entries(isObject(raw.weights) ? raw.weights : {})) {
    if (isDay(day) && isAmount(pounds) && pounds > 0) out.weights[day] = pounds;
  }
  if (Array.isArray(raw.foods)) {
    out.foods = raw.foods.filter(isFood).map((f) => ({
      id: String(f.id ?? crypto.randomUUID()), name: f.name, serving: String(f.serving ?? ""), per: f.per,
    }));
  }
  return out;
}

export function load() {
  const text = localStorage.getItem(KEY);
  if (!text) return fresh();
  try {
    return clean(JSON.parse(text));
  } catch {
    localStorage.setItem(`${KEY}-unreadable`, text); // don't overwrite what we couldn't read
    return fresh();
  }
}
export const save = (state) => localStorage.setItem(KEY, JSON.stringify(state));
export function erase() {
  for (const key of [KEY, `${KEY}-colors`, `${KEY}-unreadable`]) localStorage.removeItem(key);
}

// --- Menus ---

const cache = new Map();
async function getJSON(url) {
  if (!cache.has(url)) {
    const request = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    request.catch(() => cache.delete(url));
    cache.set(url, request);
  }
  return cache.get(url);
}

export const loadColleges = () => getJSON("colleges.json");

/** Where this person's menus come from, or null if nothing is connected. */
export function feedURL(state, college) {
  if (state.feed) return state.feed.replace(/\/*$/, "/");
  return college?.provider ? `data/${college.id}/` : null;
}

export async function loadFeed(base) {
  const [index, rows] = await Promise.all([getJSON(`${base}index.json`), getJSON(`${base}items.json`)]);
  if (!Array.isArray(index.days) || !Array.isArray(index.locations)) throw new Error("Not a menu feed");
  return { base, index, item: (id) => (rows[id] ? itemFromRow(id, rows[id]) : null) };
}
export const loadDay = (feed, day) =>
  feed.index.days.includes(day) ? getJSON(`${feed.base}${day}.json`) : Promise.resolve({});

// --- USDA ---

async function usda(path, params, key) {
  const query = new URLSearchParams({ api_key: key || "DEMO_KEY", ...params });
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${USDA}/${path}?${query}`);
    if (r.ok) return r.json();
    if (r.status === 429) {
      throw new Error(key
        ? "Your USDA key has hit its hourly limit. Try again later."
        : "The shared USDA key allows only a few searches an hour. Add your own free key under You to keep searching.");
    }
    if (r.status === 403) throw new Error("USDA didn't accept that key. Check it under You.");
    // Their server sometimes answers a good request with 400.
    if (attempt === 3) throw new Error("USDA's food database isn't answering. Try again in a minute.");
    await new Promise((done) => setTimeout(done, 400 * attempt));
  }
}

const remembered = (name) => {
  try {
    return JSON.parse(sessionStorage.getItem(name));
  } catch {
    return null;
  }
};
const remember = (name, value) => {
  try {
    sessionStorage.setItem(name, JSON.stringify(value));
  } catch { /* full: just search again next time */ }
  return value;
};

export async function searchUSDA(text, key) {
  const name = `usda:${text.trim().toLowerCase()}`;
  return remembered(name) || remember(name, (
    await usda("foods/search", { query: text, pageSize: 30, dataType: "SR Legacy,Survey (FNDDS),Branded" }, key)
  ).foods.map(parseUsdaFood).filter(Boolean));
}

export async function usdaPortions(fdcId, key) {
  const name = `usda-portions:${fdcId}`;
  return remembered(name) || remember(name, parseUsdaPortions(await usda(`food/${fdcId}`, {}, key)));
}
