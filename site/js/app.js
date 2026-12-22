import * as core from "./core.js";
import * as data from "./data.js";
import * as accounts from "./account.js";
import { commonFor } from "./foods.js";
import { createMap, findPlace, isShop } from "./map.js";
import { THEMES, collegeThemes, findTheme, inkOn, palette } from "./themes.js";

const $ = (selector) => document.querySelector(selector);
const round = (n) => Math.round(n).toLocaleString();
const { MEALS } = core;
const LABELS = { calories: "Calories", fat: "Fat", carbs: "Carbs", fiber: "Fiber", protein: "Protein" };
const CHAINS = ["McDonald's", "Chick-fil-A", "Taco Bell", "Subway", "Wendy's", "Burger King", "Popeyes", "KFC", "Domino's", "Pizza Hut"];

const state = data.load();
let colleges = [];
let day = core.isoDay(); // the day shown on Today
const browse = { tab: null, place: null, day: null, meal: null, sort: "menu", text: "" };
const usda = { text: "", results: null, error: "", busy: false };

/** Build an element. Text is always set as text, never parsed as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "style") for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key === "value") el.value = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
function svg(tag, props = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);
  el.append(...children);
  return el;
}
const dayName = (iso, options = { weekday: "short", month: "short", day: "numeric" }) => {
  const today = core.isoDay();
  if (iso === today) return "Today";
  if (iso === core.addDays(today, -1)) return "Yesterday";
  if (iso === core.addDays(today, 1)) return "Tomorrow";
  return core.parseDay(iso).toLocaleDateString(undefined, options);
};

function currentCollege() {
  if (state.college === "other" && state.otherCollege) {
    return { id: "other", team: state.otherCollege.name, ...state.otherCollege };
  }
  return colleges.find((c) => c.id === state.college) || null;
}

function commit() {
  try {
    data.save(state);
  } catch {
    toast("This browser couldn't save your data. Its storage may be full or turned off.");
  }
  accounts.changed();
}

function paint({ scheme, ...colors }) {
  for (const [name, color] of Object.entries(colors)) document.documentElement.style.setProperty(`--c-${name}`, color);
  document.documentElement.style.colorScheme = scheme;
}

function applyTheme() {
  const theme = findTheme(state.theme, currentCollege(), state.custom);
  const colors = { ...palette(theme), scheme: theme.dark ? "dark" : "light" };
  paint(colors);
  try {
    localStorage.setItem("macro-tracker-colors", JSON.stringify(colors));
  } catch { /* only used to avoid a flash on the next visit */ }
}

// --- Toast, dialog, confetti ---

let toastTimer;
function toast(message, undo) {
  const el = $("#toast");
  el.replaceChildren(message, undo ? h("button", { onclick: () => { undo(); el.classList.remove("show"); } }, "Undo") : "");
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), undo ? 7000 : 4000);
}

function openDialog(content, { wide = false } = {}) {
  const dialog = $("#dialog");
  dialog.classList.toggle("wide", wide);
  dialog.replaceChildren(content);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  // Start at the title, so no control looks pressed and phones keep their keyboard down.
  const title = $("#dialog-title");
  title.tabIndex = -1;
  title.focus();
}
const closeDialog = () => $("#dialog").close();
$("#dialog").addEventListener("click", (e) => e.target === e.currentTarget && closeDialog());

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden;

function celebrate() {
  if (still()) return;
  for (let i = 0; i < 36; i++) {
    const angle = Math.random() * Math.PI * 2;
    const reach = 140 + Math.random() * 360;
    const bit = h("i", {
      class: "confetti", "aria-hidden": true,
      style: { "--x": `${Math.cos(angle) * reach}px`, "--y": `${Math.sin(angle) * reach}px`, "--r": `${Math.random() * 720 - 360}deg`, background: `var(--c-${["primary", "button", "ink"][i % 3]})` },
    });
    bit.addEventListener("animationend", () => bit.remove());
    document.body.append(bit);
  }
}

// --- Logging food ---

const entriesOn = (iso) => state.log[iso] || [];
function setEntries(iso, entries) {
  if (entries.length) state.log[iso] = entries;
  else delete state.log[iso];
  commit();
}
function mealByClock() {
  const hour = new Date().getHours();
  return hour < 4 ? "Snack" : hour < 11 ? "Breakfast" : hour < 16 ? "Lunch" : hour < 22 ? "Dinner" : "Snack";
}
/** The meal it probably is, using brunch or supper on days they're pinned instead. */
function guessMeal() {
  const guess = mealByClock();
  const pinned = core.mealsOn(state.meals, core.isoDay(), []);
  const instead = { Breakfast: "Brunch", Lunch: "Brunch", Dinner: "Supper" }[guess];
  return !pinned.includes(guess) && pinned.includes(instead) ? instead : guess;
}

/** After food lands on a day: say so, or celebrate reaching the protein target. */
function announce(iso, proteinBefore, message, undo) {
  const goal = state.plan?.protein;
  if (goal && proteinBefore < goal && core.totals(entriesOn(iso)).protein >= goal) {
    celebrate();
    toast(`Protein target reached: ${round(goal)} g!`);
  } else toast(message, undo);
}
/** Log a pinned food in one tap. */
function quickAdd(pin, iso) {
  const { days, ...food } = pin;
  const entry = { ...food, key: crypto.randomUUID() };
  const before = core.totals(entriesOn(iso)).protein;
  setEntries(iso, [...entriesOn(iso), entry]);
  render();
  announce(iso, before, `Added ${pin.name}.`, () => { setEntries(iso, entriesOn(iso).filter((x) => x.key !== entry.key)); render(); });
}

/** Ask how much, then log it. `portions` and `edit` ({iso, entry}) are optional. */
function logSheet(food, { meal, place = "", date = core.isoDay(), portions = null, note = "", servings = 1, edit = null } = {}) {
  let per = food.per;
  let serving = food.serving;
  const meals = [...new Set([...MEALS, ...(meal ? [meal] : [])])];
  const amount = h("input", { type: "number", min: 0.01, step: "any", inputmode: "decimal", required: true, "aria-label": "Servings", value: edit ? edit.entry.servings : servings, oninput: update });
  const mealBox = h("select", {}, meals.map((m) => h("option", { value: m }, m)));
  mealBox.value = meal || guessMeal();
  const dateBox = h("input", { type: "date", required: true, value: edit ? edit.iso : date, oninput: update });
  const facts = h("div", { class: "facts" });
  const after = h("div", { class: "muted" });
  const step = (n) => {
    amount.value = Math.max(0.25, Math.round(((+amount.value || 0) + n) * 100) / 100);
    update();
  };
  function update() {
    const now = core.scale(per, +amount.value || 0);
    facts.replaceChildren(...core.MACROS.map((m) => h("div", {}, h("b", {}, round(now[m])), m === "calories" ? "cal" : `g ${m}`)));
    if (!state.plan || !core.isDay(dateBox.value)) return after.replaceChildren();
    const others = entriesOn(dateBox.value).filter((e) => e !== edit?.entry);
    const goal = core.planForDay(state.plan, dateBox.value).calories;
    const had = core.totals(others).calories;
    const left = goal - had - now.calories;
    after.replaceChildren(left >= 0 ? `Leaves ${round(left)} calories for the day` : `Puts the day ${round(-left)} calories over`, meter(had / goal, now.calories / goal));
  }
  const portionBox = portions?.length ? h("label", {}, "Portion", h("select", {
    onchange: (e) => {
      ({ per, serving } = portions[e.target.value]);
      update();
    },
  }, portions.map((p, i) => h("option", { value: i }, p.serving)))) : null;

  update();
  openDialog(h("form", {
    class: "sheet",
    onsubmit: (e) => {
      e.preventDefault();
      const iso = dateBox.value;
      const entry = {
        key: edit?.entry.key || crypto.randomUUID(), id: food.id, name: food.name, serving,
        servings: +amount.value, per, meal: mealBox.value, place,
      };
      const before = core.totals(entriesOn(iso)).protein;
      const old = edit && { iso: edit.iso, list: entriesOn(edit.iso) };
      if (edit && edit.iso === iso) setEntries(iso, entriesOn(iso).map((x) => (x.key === entry.key ? entry : x)));
      else {
        if (edit) setEntries(edit.iso, old.list.filter((x) => x.key !== entry.key));
        setEntries(iso, [...entriesOn(iso), entry]);
      }
      closeDialog();
      day = iso;
      if (route() === "today") render();
      announce(iso, before, edit ? "Saved." : `Added ${food.name}.`, edit ? null : () => {
        setEntries(iso, entriesOn(iso).filter((x) => x.key !== entry.key));
        render();
      });
    },
  },
  h("div", {}, h("h2", { id: "dialog-title" }, food.name),
    h("small", {}, [portionBox ? "" : serving && `1 serving is ${serving}`, place].filter(Boolean).join(", "))),
  portionBox,
  note && h("p", { class: "error" }, note),
  h("label", {}, "Servings", h("div", { class: "stepper" },
    h("button", { type: "button", class: "step less", "aria-label": "Less", onclick: () => step(-0.5) }, h("span", {}, "−")), amount,
    h("button", { type: "button", class: "step more", "aria-label": "More", onclick: () => step(0.5) }, h("span", {}, "+")))),
  facts, after,
  h("div", { class: "fields" }, h("label", {}, "Meal", mealBox), h("label", {}, "Day", dateBox)),
  h("div", { class: "row between" },
    h("button", { class: "btn" }, edit ? "Save" : "Add"),
    edit && h("button", {
      type: "button", class: "btn quiet", onclick: () => {
        const list = entriesOn(edit.iso);
        setEntries(edit.iso, list.filter((x) => x !== edit.entry));
        closeDialog();
        render();
        toast(`Removed ${food.name}.`, () => { setEntries(edit.iso, list); render(); });
      },
    }, "Remove"),
    h("button", { type: "button", class: "btn quiet", onclick: () => pinSheet({ id: food.id, name: food.name, serving, per, place, servings: +amount.value || 1, meal: mealBox.value }) }, "Pin"),
    h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Cancel"))));
}

// --- Pins: foods and meals kept on Today, on the days you choose ---

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Seven day buttons. Calls onchange with the days chosen. */
function dayPicker(label, days, onchange) {
  const picker = h("fieldset", { class: "segments days", onchange: () => onchange([...picker.querySelectorAll(":checked")].map((c) => +c.value)) },
    h("legend", {}, label), h("div", {}, DAY_NAMES.map((name, i) => h("label", {}, h("input", { type: "checkbox", value: i, checked: days.includes(i), "aria-label": name }), h("span", { "aria-hidden": true }, name.slice(0, 2))))));
  return picker;
}
const findPin = (name, meal) => state.pins.find((p) => p.name === name && p.meal === meal);

/** Pin a food to a meal, or change a pin. `food` carries servings and meal. */
function pinSheet(food, back = closeDialog) {
  let pin = findPin(food.name, food.meal);
  let days = pin?.days || [...core.EVERY_DAY];
  const mealBox = h("select", {}, [...new Set([...MEALS, food.meal])].map((m) => h("option", { value: m }, m)));
  mealBox.value = food.meal;
  const amount = h("input", { type: "number", min: 0.01, step: "any", inputmode: "decimal", required: true, value: pin?.servings || food.servings || 1 });
  const error = h("p", { class: "error", role: "alert" });
  const done = (message) => {
    commit();
    render();
    back();
    toast(message);
  };
  openDialog(h("form", { class: "sheet", onsubmit: (e) => {
    e.preventDefault();
    if (!days.length) return void (error.textContent = "Pick at least one day.");
    const next = { key: pin?.key || crypto.randomUUID(), id: food.id || "", name: food.name, serving: food.serving || "", per: food.per, place: food.place || "", servings: +amount.value, meal: mealBox.value, days };
    state.pins = [...state.pins.filter((p) => p !== pin && !(p.name === next.name && p.meal === next.meal)), next];
    done(`Pinned ${food.name} to ${next.meal}.`);
  } },
  h("div", {}, h("h2", { id: "dialog-title" }, food.name), h("small", {}, "Pinned foods sit on Today, ready to add in one tap.")),
  h("div", { class: "fields pair" }, h("label", {}, "Meal", mealBox), h("label", {}, "Servings", amount)),
  dayPicker("Days", days, (next) => { days = next; error.textContent = ""; }), error,
  h("div", { class: "row" }, h("button", { class: "btn" }, pin ? "Save Pin" : "Pin"),
    pin && h("button", { type: "button", class: "btn quiet", onclick: () => { state.pins = state.pins.filter((p) => p !== pin); done(`Unpinned ${food.name}.`); } }, "Unpin"),
    h("button", { type: "button", class: "btn quiet", onclick: back }, "Cancel"))));
}

/** Choose which meals show on Today, and on which days. */
function mealsSheet() {
  const row = (meal) => {
    const box = h("div", { class: "meal-pin" });
    const show = () => {
      const days = state.meals[meal];
      const set = (next) => { state.meals[meal] = next; commit(); show(); };
      const toggle = h("button", { type: "button", class: "link", onclick: () => { set(state.meals[meal].length ? [] : [...core.EVERY_DAY]); box.querySelector(".link").focus(); } }, days.length ? "Unpin" : "Pin");
      toggle.setAttribute("aria-label", `${days.length ? "Unpin" : "Pin"} ${meal}`);
      // Keep the day buttons in place while they're being tapped.
      const status = h("small", {}, core.daysLabel(days));
      box.replaceChildren(h("div", { class: "row between" }, h("div", {}, h("h3", {}, meal), status), toggle),
        dayPicker(`Days for ${meal}`, days, (next) => {
          state.meals[meal] = next;
          commit();
          status.textContent = core.daysLabel(next);
          toggle.textContent = next.length ? "Unpin" : "Pin";
          toggle.setAttribute("aria-label", `${toggle.textContent} ${meal}`);
        }));
    };
    show();
    return box;
  };
  openDialog(h("div", { class: "sheet" },
    h("div", {}, h("h2", { id: "dialog-title" }, "Your Meals"), h("small", {}, "Pinned meals show on Today on the days you pick. Unpinned ones still show when you've logged food in them.")),
    MEALS.map(row),
    h("div", {}, h("button", { type: "button", class: "btn", onclick: () => { closeDialog(); render(); } }, "Done"))));
}

/** A food row with a pin button beside it. */
function pinnableRow(food, { meal, date, back, detail }) {
  const pin = findPin(food.name, meal);
  const li = foodRow(food, { servings: food.servings || 1, detail, onclick: () => logSheet(food, { meal, date, place: food.place, servings: food.servings || 1 }) });
  li.classList.add("pinnable");
  li.append(h("button", { type: "button", class: "pin", "aria-pressed": String(!!pin), "aria-label": `${pin ? "Change pin for" : "Pin"} ${food.name}`, onclick: () => pinSheet({ ...food, meal }, back) }, pin ? "Pinned" : "Pin"));
  return li;
}
const amountOf = (f) => `${f.servings && f.servings !== 1 ? `${f.servings} × ` : ""}${f.serving || "1 serving"}`;

/** Pinned, often eaten and common foods for a meal, without repeats. */
function mealFoods(meal, { date, back, text = "" }) {
  const used = new Set();
  const list = (title, foods, detail = amountOf) => {
    const fresh = foods.filter((f) => f.name.toLowerCase().includes(text) && !used.has(f.name));
    fresh.forEach((f) => used.add(f.name));
    return fresh.length > 0 && h("div", { class: "stack" }, h("h3", {}, title), h("ul", { class: "foods" }, fresh.map((f) => pinnableRow(f, { meal, date, back, detail: detail(f) }))));
  };
  return [
    list("Pinned", state.pins.filter((p) => p.meal === meal), (p) => `${amountOf(p)}. ${core.daysLabel(p.days)}`),
    list("You Often Have", core.often(state.log, meal)),
    text && list("My Foods", state.foods.slice(0, 2000)),
    list(meal === "Snack" ? "Common Snacks" : "Common Foods", commonFor(meal)),
  ].filter(Boolean);
}

function addSheet(meal, date) {
  const results = h("div", { class: "stack" });
  const back = () => addSheet(meal, date);
  const box = h("input", { type: "search", placeholder: "Search Your Foods", "aria-label": "Search Your Foods", oninput: show });
  function show() {
    const found = mealFoods(meal, { date, back, text: box.value.trim().toLowerCase() });
    results.replaceChildren(...(found.length ? found : [h("p", { class: "muted" }, "Nothing here matches. Try restaurants and groceries, or enter the macros.")]));
  }
  show();
  openDialog(h("div", { class: "sheet" }, h("h2", { id: "dialog-title" }, `Add to ${meal}`), box,
    h("div", { class: "row" }, h("button", { type: "button", class: "btn quiet", onclick: () => { closeDialog(); openFood("anywhere"); } }, "Restaurants and Groceries"),
      h("button", { type: "button", class: "btn quiet", onclick: () => customSheet("", { meal, date }) }, "Enter Macros")),
    results,
    h("div", {}, h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Close"))));
}

/** Type in macros by hand, for food with no nutrition data anywhere. */
function customSheet(name = "", context = {}) {
  const box = (label, key, required) => h("label", {}, label, h("input", { type: "number", min: 0, step: "any", inputmode: "decimal", name: key, required }));
  openDialog(h("form", {
    class: "sheet",
    onsubmit: (e) => {
      e.preventDefault();
      const form = new FormData(e.target);
      const per = { ...core.EMPTY };
      for (const m of core.MACROS) per[m] = +form.get(m) || 0;
      const food = { id: `mine-${crypto.randomUUID()}`, name: form.get("name").trim(), serving: form.get("serving").trim(), per };
      if (form.get("keep")) {
        state.foods.push(food);
        commit();
        if (route() === "food") render();
      }
      logSheet(food, context);
    },
  },
  h("h2", { id: "dialog-title" }, "Enter Macros"),
  h("p", { class: "muted" }, "Copy them from the label or the restaurant's website, for one serving."),
  h("label", {}, "Food", h("input", { name: "name", required: true, pattern: ".*\\S.*", value: name })),
  h("label", {}, "Serving Size", h("input", { name: "serving", placeholder: "1 bowl" })),
  h("div", { class: "fields" }, box("Calories", "calories", true), box("Fat (g)", "fat"), box("Carbs (g)", "carbs"), box("Fiber (g)", "fiber"), box("Protein (g)", "protein", true)),
  h("label", { class: "check" }, h("input", { type: "checkbox", name: "keep", checked: true }), "Keep in My Foods"),
  h("div", { class: "row" }, h("button", { class: "btn" }, "Next"), h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Cancel"))));
}

// --- Shared pieces ---

const macroLine = (per) => h("span", { class: "macro-line" },
  h("b", {}, `${round(per.protein)}g protein`), `, ${round(per.carbs)}g carbs, ${round(per.fat)}g fat`);

/** A thin bar. Give a second share to show what a food would add. */
const meter = (share, adds = 0) => {
  const had = Math.min(share, 1);
  const width = (s) => ({ "--w": `${s * 100}%` });
  return h("div", { class: "meter", "aria-hidden": true }, h("i", { style: width(had) }), adds > 0 && h("i", { class: "adds", style: width(Math.min(adds, 1 - had)) }));
};

/** A ruled section: its name on the left, the content beside it. */
const split = (title, note, ...content) => h("section", { class: "split" },
  h("div", { class: "side" }, h("h2", {}, title), note && h("small", {}, note)), h("div", { class: "stack" }, content));

function foodRow(food, { onclick, needed = 0, detail = food.serving, servings = 1, key = null }) {
  const per = food.per && core.scale(food.per, servings);
  const ratio = per && core.proteinRatio(per);
  // The line under a food is its share of the day's calories.
  const goal = state.plan && core.planForDay(state.plan, day).calories;
  const share = goal && per ? Math.min(per.calories / goal, 1) : 0;
  return h("li", {}, h("button", { class: "food", onclick, "data-key": key, style: { "--share": share, "--open": share || 1 } },
    h("span", {}, h("strong", {}, food.name, needed > 0 && ratio >= needed && h("span", { class: "fits" }, "Fits")),
      detail && h("small", {}, detail, h("br")),
      per ? macroLine(per) : h("span", { class: "macro-line" }, "No nutrition published. Tap to enter it.")),
    h("span", { class: "cal", "aria-label": per ? `${round(per.calories)} calories` : null }, per ? round(per.calories) : "+")));
}
const empty = (title, text, ...actions) => h("div", { class: "empty" }, h("h2", {}, title), h("p", { class: "muted" }, text), h("div", { class: "row" }, actions));
const chip = (label, pressed, onclick) => h("button", { class: "chip", "aria-pressed": String(pressed), onclick }, label);

/** Protein ratio today's remaining food must average, or 0 if there's no need. */
function neededToday() {
  if (!state.plan) return 0;
  const today = core.isoDay();
  return core.ratioNeeded(core.planForDay(state.plan, today), core.totals(entriesOn(today))) || 0;
}

// --- Today ---

const editEntry = (iso, entry) => logSheet(entry, { meal: entry.meal, place: entry.place, edit: { iso, entry } });

let openDay = null; // a past day to open on Today
let shownDay = { share: 0, left: 0 }; // what the band last showed, so it moves from there

function countUp(els, from, to) {
  const show = (n) => els.forEach((el) => (el.textContent = Math.round(n)));
  if (still() || from === to) return show(to);
  const start = performance.now();
  (function tick(now) {
    const t = Math.min(Math.max(now - start, 0) / 800, 1);
    show(from + (to - from) * (1 - (1 - t) ** 3));
    if (t < 1 && els[0].isConnected) requestAnimationFrame(tick);
  })(start);
  // Never leave a half-counted number if frames stop.
  setTimeout(() => show(to), 900);
}

/** The day as a band: each food is a slice, sized by its calories. */
function dayBand(entries, eaten, target) {
  const left = target ? target.calories - eaten.calories : eaten.calories;
  const share = target ? Math.min(eaten.calories / target.calories, 1) : 0;
  const caption = target ? `Calories ${left >= 0 ? "Left of" : "Over"} ${round(target.calories)}` : "Calories Eaten";
  const clip = (s) => `inset(0 ${100 - s * 100}% 0 0)`;
  const before = shownDay;
  shownDay = { share, left: Math.abs(left) };
  const face = (full) => h("div", { class: full ? "face full" : "face", "aria-hidden": full }, h("b", {}, Math.round(Math.abs(left))), h("span", {}, caption));
  const [base, full] = [face(false), face(true)];
  full.style.clipPath = clip(still() ? share : before.share);
  requestAnimationFrame(() => {
    countUp([base, full].map((f) => f.querySelector("b")), before.left, Math.abs(left));
    requestAnimationFrame(() => (full.style.clipPath = clip(share)));
  });
  const name = h("output", { "aria-hidden": true });
  let at = 0;
  // The list below holds the same foods, so slices stay out of the tab order.
  const slices = !share ? [] : entries.filter((e) => e.per.calories > 0).map((e) => {
    const calories = e.per.calories * e.servings;
    const width = (calories / eaten.calories) * share * 100;
    const slice = h("button", {
      class: "slice", tabindex: -1, "aria-hidden": true, "data-key": e.key, onclick: () => editEntry(day, e),
      onpointerenter: () => light(e.key, `${e.name}, ${round(calories)} cal`), onpointerleave: () => light(),
      style: { left: `${at}%`, width: `${width}%` },
    });
    at += width;
    full.prepend(h("u", { style: { left: `${at}%` } })); // the divider, under the number
    return slice;
  });
  function light(key, text = "") {
    name.textContent = text;
    for (const el of document.querySelectorAll("[data-key]")) el.classList.toggle("on", el.dataset.key === key);
  }
  return h("section", { class: "day", "aria-label": "Calories" }, base, full, slices, name);
}

function todayView() {
  const entries = entriesOn(day);
  const eaten = core.totals(entries);
  const target = state.plan && core.planForDay(state.plan, day);
  const needed = target && core.ratioNeeded(target, eaten);
  const run = core.streak(state.log, core.isoDay());
  const meals = core.mealsOn(state.meals, day, entries);
  const ordered = meals.flatMap((meal) => entries.filter((e) => e.meal === meal));
  const move = (n) => () => { day = core.addDays(day, n); render(); };
  const hint = !target ? "Set your targets and this band fills up as you eat."
    : needed === null ? "You're out of calories with protein still to go. Pick the leanest thing you can find."
    : needed === 0 ? "Protein target met."
    : `To hit your protein, look for ${needed.toFixed(1)}g or more per 100 calories.`;

  return [
    h("div", { class: "row between" },
      h("div", {}, h("h1", {}, dayName(day)), run > 1 && h("p", { class: "muted" }, `${run} Days in a Row`)),
      h("div", { class: "row" },
        h("button", { class: "step back", "aria-label": "Previous Day", onclick: move(-1) }, h("span", {}, "←")),
        h("button", { class: "step next", "aria-label": "Next Day", disabled: day >= core.isoDay(), onclick: move(1) }, h("span", {}, "→")))),
    dayBand(ordered, eaten, target),
    h("dl", { class: "macros" }, ["protein", "carbs", "fat", "fiber"].map((m) => h("div", {},
      h("dt", {}, LABELS[m]), h("dd", {}, h("b", {}, round(eaten[m])), h("span", {}, target ? ` / ${round(target[m])}g` : " g"),
        target && meter(eaten[m] / target[m]))))),
    h("div", { class: "row between" }, h("p", {}, hint),
      h("div", { class: "row" }, !target && h("button", { class: "btn", onclick: planSheet }, "Set Targets"),
        h("a", { class: target ? "btn" : "btn quiet", href: "#food" }, "Find Food"))),
    ...meals.map((meal) => {
      const list = entries.filter((e) => e.meal === meal);
      return split(meal, list.length ? `${round(core.totals(list).calories)} Calories` : "", list.length > 0 && h("ul", { class: "foods" }, list.map((e) => foodRow(e, {
        servings: e.servings, key: e.key, detail: [`${e.servings} × ${e.serving || "serving"}`, e.place].filter(Boolean).join(", "), onclick: () => editEntry(day, e),
      }))), h("div", { class: "row quick" }, h("button", { class: "btn quiet", "aria-label": `Add to ${meal}`, onclick: () => addSheet(meal, day) }, "Add Food"),
        core.pinsOn(state.pins, day, meal).map((p) => h("button", { class: "tap", "aria-label": `Add ${p.name} to ${meal.toLowerCase()}`, onclick: () => quickAdd(p, day) },
          h("span", {}, `+ ${p.name}`), h("small", {}, round(p.per.calories * p.servings))))));
    }),
    h("div", {}, h("button", { class: "link", onclick: mealsSheet }, "Choose Your Meals")),
  ];
}

// --- Food: campus menus for students, and everything else for everyone ---

/** Show a tab of the Food page, from anywhere. */
function openFood(tab) {
  browse.tab = tab;
  if (route() === "food") render();
  else location.hash = "food";
}

function campusSection() {
  const box = h("section", { class: "stack" }, h("p", { class: "muted" }, "Loading menus"), h("div", { class: "loading" }));
  const college = currentCollege();
  const base = data.feedURL(state, college);
  const elsewhere = h("button", { class: "btn", onclick: () => openFood("anywhere") }, "Search Restaurants");
  if (!base) {
    box.replaceChildren(empty(`${college.name}'s Menus Aren't Connected Yet`, "Everything else works. Search restaurants and groceries, find places on the map, or enter food yourself.",
      elsewhere, h("button", { class: "btn quiet", onclick: connectSheet }, "Connect a Menu")));
    return box;
  }
  fill().catch(() => box.replaceChildren(empty("Menus Didn't Load", "Check your connection, then try again.", h("button", { class: "btn", onclick: render }, "Try Again"))));
  return box;

  async function fill() {
    const feed = await data.loadFeed(base);
    const { days, locations } = feed.index;
    if (!days.length || !locations.length) return box.replaceChildren(empty("No Menus Posted", "Your campus hasn't posted anything yet. Try again when dining reopens.", elsewhere));
    const today = core.isoDay();
    const openOn = async (d) => {
      const menu = await data.loadDay(feed, d);
      return [menu, locations.filter((p) => menu[p.id])];
    };
    if (!days.includes(browse.day)) {
      // Today if anything is open, else the next open day, else the latest one.
      const order = [...days.filter((d) => d >= today), ...days.filter((d) => d < today).reverse()];
      browse.day = order[0];
      for (const d of order) {
        if ((await openOn(d))[1].length) {
          browse.day = d;
          break;
        }
      }
    }
    const shown = browse.day;
    const [menu, open] = await openOn(shown);
    const halls = open.filter((p) => p.type === "dining");
    const shops = open.filter((p) => p.type !== "dining");
    const place = open.find((p) => p.id === browse.place) || halls[0] || shops[0];
    const meals = place ? menu[place.id] : [];
    const mealNames = meals.map(([name]) => name);
    if (!mealNames.includes(browse.meal)) {
      const guess = mealByClock();
      browse.meal = mealNames.includes(guess) ? guess : mealNames[0];
    }
    const list = h("div", { class: "stack" });
    const search = h("input", { type: "search", placeholder: "Search This Menu", "aria-label": "Search This Menu", value: browse.text, oninput: () => { browse.text = search.value; showFoods(); } });
    const sort = h("select", { "aria-label": "Sort", onchange: () => { browse.sort = sort.value; showFoods(); } },
      h("option", { value: "menu" }, "By Station"), h("option", { value: "ratio" }, "Best Protein Ratio"), h("option", { value: "protein" }, "Most Protein"), h("option", { value: "calories" }, "Fewest Calories"));
    sort.value = browse.sort;

    function showFoods() {
      const stations = meals.find(([name]) => name === browse.meal)?.[1] || [];
      const text = browse.text.trim().toLowerCase();
      const groups = stations.map(([name, ids]) => [name, ids.map(feed.item).filter((f) => f && f.name.toLowerCase().includes(text))]).filter(([, foods]) => foods.length);
      const needed = neededToday();
      const context = { meal: browse.meal === "All Day" || place?.type !== "dining" ? null : browse.meal, place: place?.name, date: shown > today ? shown : today };
      const rows = (foods) => h("ul", { class: "foods" }, foods.map((food) => foodRow(food, {
        needed, onclick: () => (food.per ? logSheet(food, context) : customSheet(food.name, context)),
      })));
      if (!groups.length) return list.replaceChildren(h("p", { class: "muted" }, text ? "Nothing on this menu matches." : "Closed."));
      if (browse.sort === "menu") return list.replaceChildren(...groups.map(([name, foods]) => split(name || browse.meal, "", rows(foods))));
      const unique = [...new Map(groups.flatMap(([, foods]) => foods).filter((f) => f.per).map((f) => [f.id, f])).values()];
      const score = { ratio: (f) => -(core.proteinRatio(f.per) ?? 0), protein: (f) => -f.per.protein, calories: (f) => f.per.calories }[browse.sort];
      list.replaceChildren(rows(unique.sort((a, b) => score(a) - score(b))));
    }

    const group = (label, places) => places.length > 0 && h("optgroup", { label }, places.map((p) => h("option", { value: p.id }, p.name)));
    const pickPlace = h("select", { "aria-label": "Place", onchange: () => { browse.place = pickPlace.value; render(); } }, group("Dining Halls", halls), group("Shops and Cafes", shops));
    if (place) pickPlace.value = place.id;
    const pickDay = h("select", { "aria-label": "Day", onchange: () => { browse.day = pickDay.value; render(); } }, days.map((d) => h("option", { value: d }, dayName(d))));
    pickDay.value = shown;
    showFoods();
    box.replaceChildren(...[
      shown !== today && !days.includes(today) && h("p", { class: "muted" }, `Nothing is posted for today, so this is ${dayName(shown)}.`),
      h("div", { class: "fields" }, place && pickPlace, pickDay, place && search, place && sort),
      place ? h("div", { class: "chips" }, mealNames.map((m) => chip(m, m === browse.meal, () => { browse.meal = m; render(); }))) : h("p", { class: "muted" }, "Everything is closed that day."),
      place && list,
      h("small", {}, `Menus updated ${new Date(feed.index.generated).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. “Fits” marks food that gets you to today's protein target.${state.plan ? " The line under each food is its share of your day's calories." : ""}`),
    ].filter(Boolean));
  }
}

function foodView() {
  const college = currentCollege();
  const tabs = {
    ...((college || state.feed) && { campus: [college?.name || "Campus", campusSection] }),
    anywhere: ["Restaurants and Groceries", usdaSection],
    common: ["Common and Pinned", commonSection],
    mine: ["My Foods", mineSection],
  };
  if (!tabs[browse.tab]) browse.tab = Object.keys(tabs)[0];
  return [
    h("div", { class: "row between" }, h("h1", {}, "Food"), !tabs.campus && h("button", { class: "link", onclick: collegeSheet }, "In College? Add Your Campus")),
    h("div", { class: "chips big" }, Object.entries(tabs).map(([id, [name]]) => chip(name, id === browse.tab, () => openFood(id)))),
    tabs[browse.tab][1](),
  ];
}

// --- Restaurants, groceries and saved foods ---

const problem = (error) => (error instanceof TypeError ? "Couldn't connect. Check your internet." : error.message);

/** Get a USDA food's portion sizes if they're missing, then log it. */
async function chooseUsda(food, context = {}) {
  let { portions } = food;
  let note = "";
  if (food.needsPortions) {
    toast("Getting portion sizes…");
    portions = await data.usdaPortions(food.fdcId, state.usdaKey).catch((error) => {
      note = `Couldn't get portion sizes, so this is per 100 g. ${problem(error)}`;
      return [];
    });
  }
  const options = [...portions, { label: "100 g", grams: 100 }].map((p) => ({ serving: p.label, per: core.perPortion(food.per100, p.grams) }));
  logSheet({ id: food.id, name: food.name, ...options[0] }, { ...context, portions: options, note });
}
function usdaRow(food, context) {
  const portion = food.portions[0];
  const shown = { name: food.name, per: portion ? core.perPortion(food.per100, portion.grams) : food.per100 };
  return foodRow(shown, { detail: [food.brand, portion ? portion.label : "per 100 g, tap for portions"].filter(Boolean).join(", "), onclick: () => chooseUsda(food, context) });
}

function usdaSection() {
  const results = h("div", { class: "stack" });
  const input = h("input", { type: "search", "aria-label": "Search Restaurants and Groceries", placeholder: "Big Mac, Core Power, bagel…", value: usda.text, required: true });
  const search = async (text) => {
    if (!text.trim() || usda.busy) return;
    Object.assign(usda, { text, results: null, error: "", busy: true });
    input.value = text;
    show();
    try {
      usda.results = await data.searchUSDA(text, state.usdaKey);
    } catch (error) {
      usda.error = problem(error);
    }
    usda.busy = false;
    show();
  };
  function show() {
    results.replaceChildren(usda.busy ? h("div", { class: "loading", role: "status", "aria-label": "Searching" })
      : usda.error ? h("p", { class: "error" }, usda.error)
      : !usda.results ? "" : !usda.results.length ? h("p", {}, "No matches. Try fewer words, or enter the macros yourself.")
      : h("ul", { class: "foods" }, usda.results.map((food) => usdaRow(food))));
  }
  show();
  return h("section", { class: "stack" },
    h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); search(input.value); } }, h("div", { style: { flex: "1 1 220px" } }, input), h("button", { class: "btn" }, "Search")),
    h("div", { class: "chips" }, CHAINS.map((name) => chip(name, usda.text === name, (e) => {
      for (const c of e.target.parentNode.children) c.setAttribute("aria-pressed", String(c === e.target));
      search(name);
    }))),
    results,
    h("small", {}, "From USDA FoodData Central. Restaurant entries can be a few years old, so check the chain's own numbers if it matters."));
}

function commonSection() {
  const shown = MEALS.filter((m) => state.meals[m].length || state.pins.some((p) => p.meal === m));
  if (!shown.includes(browse.common)) browse.common = shown.includes(guessMeal()) ? guessMeal() : shown[0] || "Snack";
  return h("section", { class: "stack" },
    h("div", { class: "chips" }, (shown.length ? shown : ["Snack"]).map((m) => chip(m, m === browse.common, () => { browse.common = m; render(); }))),
    mealFoods(browse.common, { date: core.isoDay(), back: closeDialog }),
    h("small", {}, "Common foods are rounded from USDA. Check the label when you have one."));
}

function mineSection() {
  const find = h("input", { type: "search", placeholder: "Search My Foods", "aria-label": "Search My Foods", oninput: show });
  const mine = h("div");
  function show() {
    const text = find.value.trim().toLowerCase();
    const matches = state.foods.filter((f) => f.name.toLowerCase().includes(text))
      .sort((a, b) => (core.proteinRatio(b.per) ?? 0) - (core.proteinRatio(a.per) ?? 0));
    mine.replaceChildren(h("ul", { class: "foods" }, matches.slice(0, 60).map((f) => foodRow(f, { onclick: () => logSheet(f) }))),
      matches.length > 60 ? h("p", { class: "muted" }, `Showing 60 of ${matches.length}. Search to narrow it down.`) : "");
  }
  show();
  return h("section", { class: "stack" },
    state.foods.length ? [find, mine] : h("p", { class: "muted" }, "Food you enter is kept here. You can also import a preset list under You."),
    h("div", {}, h("button", { class: "btn", onclick: () => customSheet() }, "Enter Macros")));
}

// --- Map: places to eat anywhere, and where you've been ---

// The map outlives a page redraw, so it keeps its place and its tiles.
const atlas = { box: h("div", { class: "map" }), map: null, look: "", spots: [], zoom: 0, me: null, watch: null, stop: null, onmove: () => {} };

const visitTime = (at) => `${dayName(at.slice(0, 10), { month: "short", day: "numeric", year: "numeric" })}, ${new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
const spotOf = (visit) => ({ id: visit.spot, name: visit.name, kind: visit.kind, lat: visit.lat, lon: visit.lon });
const newestFirst = () => state.visits.toSorted((a, b) => b.at.localeCompare(a.at));

function visitsChanged() {
  commit();
  drawVisits();
  if (["map", "progress"].includes(route())) render();
}
function addVisit(spot, at = core.localTime()) {
  const visit = { key: crypto.randomUUID(), spot: spot.id, name: spot.name, kind: spot.kind, lat: spot.lat, lon: spot.lon, at };
  state.visits.push(visit);
  visitsChanged();
  toast(`Checked in at ${spot.name}.`, () => removeVisit(visit));
  // Going somewhere is when its menu is wanted.
  campusMenu(spot).catch(() => null).then((own) => own || data.downloadMenu(spot.name, isShop(spot.kind), state.usdaKey)).catch(() => {});
}
/** The connected college's own menu for a place on the map, or null. */
async function campusMenu(spot) {
  const college = currentCollege();
  const base = data.feedURL(state, college);
  return base && college?.at ? core.campusLocation(spot, (await data.loadFeed(base)).index.locations, college.at) : null;
}
function removeVisit(visit) {
  state.visits = state.visits.filter((v) => v.key !== visit.key);
  visitsChanged();
}

async function openMap() {
  const theme = findTheme(state.theme, currentCollege(), state.custom);
  const look = JSON.stringify([theme.colors, !!theme.dark]);
  if (atlas.map && atlas.look === look) return void requestAnimationFrame(() => atlas.map?.resize());
  if (atlas.look === look) return; // still loading
  const campus = currentCollege()?.at;
  const last = newestFirst()[0];
  const center = atlas.map?.center() || atlas.me || (campus && { lat: campus[0], lon: campus[1] }) || last || { lat: 25, lon: -40 };
  const zoom = atlas.map?.zoom() ?? (atlas.me || campus || last ? 15 : 1.2);
  atlas.map?.remove();
  Object.assign(atlas, { map: null, look });
  atlas.box.replaceChildren(h("div", { class: "loading", role: "status", "aria-label": "Loading the map" }));
  try {
    const holder = h("div", { class: "holder" });
    atlas.box.append(holder);
    const map = await createMap(holder, {
      colors: palette(theme), dark: theme.dark, center, zoom, onpick: spotSheet,
      onmove: (spots, z) => { Object.assign(atlas, { spots, zoom: z }); atlas.onmove(); },
    });
    if (atlas.look !== look) return map.remove(); // the theme changed meanwhile
    atlas.box.querySelector(".loading")?.remove();
    atlas.map = map;
    drawVisits();
    if (atlas.me) map.showMe(atlas.me);
  } catch {
    atlas.look = "";
    atlas.box.replaceChildren(empty("The Map Didn't Load", "Check your connection. It also needs a browser with WebGL.", h("button", { class: "btn", onclick: openMap }, "Try Again")));
  }
}
const drawVisits = () => atlas.map?.showVisited([...new Map(state.visits.map((v) => [v.spot, spotOf(v)])).values()]);

/** Follow the phone's location while the Map page is open. */
function follow({ move = false } = {}) {
  if (!navigator.geolocation) return toast("This browser can't share your location.");
  if (atlas.watch !== null) navigator.geolocation.clearWatch(atlas.watch);
  atlas.watch = navigator.geolocation.watchPosition(({ coords }) => {
    atlas.me = { lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy };
    atlas.map?.showMe(atlas.me);
    if (move && atlas.map) {
      atlas.map.go(atlas.me);
      move = false;
    }
    atlas.onmove();
    if (!state.track) return;
    atlas.stop = core.arrival(atlas.stop, atlas.me, atlas.spots, Date.now());
    const recent = core.localTime(new Date(Date.now() - 3 * 60 * 60 * 1000));
    if (atlas.stop?.arrived && !state.visits.some((v) => v.spot === atlas.stop.spot.id && v.at >= recent)) addVisit(atlas.stop.spot);
  }, (error) => {
    unfollow();
    toast(error.code === 1 ? "Location is blocked for this site. You can allow it in your browser's settings." : "Couldn't find your location. Try again outside or near a window.");
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}
function unfollow() {
  if (atlas.watch !== null) navigator.geolocation.clearWatch(atlas.watch);
  Object.assign(atlas, { watch: null, stop: null });
}

function mapView() {
  openMap();
  if (state.track && atlas.watch === null) follow();
  const nearby = h("div", { class: "stack" });
  const title = h("h2");
  const spotRow = (spot, detail, side = "") => h("li", {}, h("button", { class: "food", style: { "--share": 0, "--open": 1 }, onclick: () => spotSheet(spot) },
    h("span", {}, h("strong", {}, spot.name), h("small", {}, detail)), h("span", { class: "muted" }, side)));
  const far = (meters) => (meters < 160 ? `${Math.round(meters * 3.281 / 10) * 10} ft` : `${(meters / 1609.34).toFixed(1)} mi`);
  atlas.onmove = () => {
    if (!nearby.isConnected && nearby.childNodes.length) return;
    const from = atlas.me || atlas.map?.center();
    title.textContent = atlas.me ? "Near You" : "On the Map";
    if (atlas.zoom < 13 || !from) return nearby.replaceChildren(h("p", { class: "muted" }, "Zoom in on a neighborhood, or search for a place, to see where you can eat."));
    const spots = atlas.spots.map((spot) => [spot, core.distance(from, spot)]).sort((a, b) => a[1] - b[1]).slice(0, 24);
    nearby.replaceChildren(spots.length ? h("ul", { class: "foods" }, spots.map(([spot, meters]) => spotRow(spot, spot.kind, atlas.me ? far(meters) : "")))
      : h("p", { class: "muted" }, "OpenStreetMap has no places to eat here."));
  };
  atlas.onmove();

  const found = h("div", { class: "chips" });
  const box = h("input", { type: "search", required: true, "aria-label": "Search the World", placeholder: "City, address or restaurant" });
  const search = async (e) => {
    e.preventDefault();
    found.replaceChildren(h("span", { class: "muted" }, "Searching…"));
    try {
      const places = await findPlace(box.value);
      const go = (p) => (p.box ? atlas.map?.fit(p.box) : atlas.map?.go(p));
      found.replaceChildren(...(places.length ? places.map((p) => chip(p.label, false, () => go(p))) : [h("span", { class: "muted" }, "No places match that.")]));
      if (places.length) go(places[0]);
    } catch (error) {
      found.replaceChildren(h("span", { class: "error" }, problem(error)));
    }
  };
  const track = h("input", { type: "checkbox", checked: state.track, onchange: () => {
    state.track = track.checked;
    commit();
    if (state.track) follow({ move: true });
    else unfollow();
  } });
  const been = newestFirst();
  return [
    h("h1", {}, "Map"),
    h("div", { class: "stack" },
      h("form", { class: "row", onsubmit: search }, h("div", { style: { flex: "1 1 220px" } }, box), h("button", { class: "btn" }, "Search"),
        h("button", { type: "button", class: "btn quiet", onclick: () => follow({ move: true }) }, "Find Me")),
      found),
    atlas.box,
    h("div", {}, h("label", { class: "check" }, track, "Check Me in Automatically"),
      h("small", {}, "Works while this page is open: stay about three minutes at a place and it's added. Your location is never saved or sent, only your visits.")),
    h("section", { class: "split" }, h("div", { class: "side" }, title), nearby),
    split("Where You've Been", been.length ? `${been.length} Visit${been.length === 1 ? "" : "s"}` : "", been.length
      ? h("ul", { class: "foods" }, been.slice(0, 40).map((v) => spotRow(spotOf(v), visitTime(v.at))))
      : h("p", { class: "muted" }, "Pick a place and check in. Your visits show up here and in Food Wrapped.")),
  ];
}

function spotSheet(spot) {
  const shop = isShop(spot.kind);
  const visits = h("div", { class: "stack" });
  const menu = h("div", { class: "stack" });
  const context = { place: spot.name };
  const when = h("input", { type: "datetime-local", required: true, max: core.localTime(), value: core.localTime(), "aria-label": "When" });
  let touched = false;
  when.addEventListener("input", () => (touched = true));

  function showVisits() {
    const mine = newestFirst().filter((v) => v.spot === spot.id);
    visits.replaceChildren(mine.length ? h("ul", { class: "rank" }, mine.slice(0, 10).map((v) => h("li", {}, visitTime(v.at),
      h("button", { type: "button", class: "link", "aria-label": `Remove the visit on ${visitTime(v.at)}`, onclick: () => { removeVisit(v); showVisits(); } }, "Remove")))) : "");
  }
  const yours = [...new Map(Object.keys(state.log).sort().flatMap((d) => state.log[d]).filter((e) => e.place === spot.name).map((e) => [e.name, e])).values()].reverse().slice(0, 12);

  function showMenu(status = "") {
    const saved = data.savedMenu(spot.name);
    const foods = saved?.foods || [];
    menu.replaceChildren(...[
      foods.length > 0 && h("ul", { class: "foods" }, foods.map((f) => usdaRow(f, context))),
      foods.length > 0 && h("small", {}, shop ? "Some of its own-brand items, from USDA." : "From USDA. Restaurant entries can be a few years old, so check the chain's own numbers if it matters."),
      saved && !foods.length && h("p", { class: "muted" }, "USDA has no menu for this place. Enter what you eat once and it stays here."),
      status instanceof Node ? status : status && h("p", { class: "error" }, status),
      !saved && !(status instanceof Node) && h("div", {}, h("button", { type: "button", class: "btn quiet", onclick: download }, status ? "Try Again" : "Get the Menu")),
    ].filter(Boolean));
  }
  async function download() {
    showMenu(h("div", { class: "loading", role: "status", "aria-label": "Downloading the menu" }));
    let failed = "";
    await data.downloadMenu(spot.name, shop, state.usdaKey).catch((error) => (failed = problem(error)));
    if (menu.isConnected) showMenu(failed);
  }
  function showCampus(location) {
    if (!location) return;
    menu.replaceChildren(h("p", {}, `${currentCollege().name} posts this menu.`), h("div", {}, h("button", { type: "button", class: "btn", onclick: () => {
      browse.place = location.id;
      closeDialog();
      openFood("campus");
    } }, "Open the Menu")));
  }
  showVisits();
  showMenu();
  openDialog(h("div", { class: "sheet" },
    h("div", {}, h("h2", { id: "dialog-title" }, spot.name), h("small", {}, spot.kind)),
    h("form", { class: "row", onsubmit: (e) => {
      e.preventDefault();
      addVisit(spot, touched ? when.value : core.localTime());
      showVisits();
      if (!data.savedMenu(spot.name) && menu.querySelector(".btn.quiet")) download();
    } }, h("div", { style: { flex: "1 1 200px" } }, when), h("button", { class: "btn" }, "Check In")),
    visits,
    yours.length > 0 && [h("h3", {}, "What You've Had Here"), h("ul", { class: "foods" }, yours.map((e) => foodRow(e, { onclick: () => logSheet(e, context) })))],
    h("h3", {}, "Menu"), menu,
    h("div", { class: "row" }, h("button", { type: "button", class: "btn quiet", onclick: () => customSheet("", context) }, "Enter Macros"),
      h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Close"))));
  campusMenu(spot).then(showCampus).catch(() => {});
}

// --- Progress ---

// Drawn at about their real size, so labels stay readable on a phone.
const chartWidth = () => Math.min(Math.max($("#main").clientWidth - 40, 300), 1100);

function weightChart(points, onpoint) {
  const [w, height, left] = [chartWidth(), 260, 44];
  const values = points.map((p) => p.weight);
  const low = Math.floor(Math.min(...values) - 0.5);
  const high = Math.ceil(Math.max(...values) + 0.5);
  const first = +core.parseDay(points[0].day);
  const span = +core.parseDay(points.at(-1).day) - first || 1;
  const x = (p) => left + ((+core.parseDay(p.day) - first) / span) * (w - left - 10);
  const y = (v) => 12 + (1 - (v - low) / (high - low)) * (height - 48);
  const label = (tx, ty, text, anchor = "start") => svg("text", { x: tx, y: ty, "text-anchor": anchor }, text);
  const lines = [low, (low + high) / 2, high];
  const mark = svg("circle", { cx: x(points.at(-1)), cy: y(values.at(-1)), r: 7, class: "mark-dot" });
  const trail = points.map((p) => `${x(p)},${y(p.weight)}`).join(" ");
  const chart = svg("svg", { class: "chart weight", viewBox: `0 0 ${w} ${height}`, role: "img", "aria-label": `Weight from ${values[0]} to ${values.at(-1)} pounds` },
    ...lines.flatMap((v) => [svg("line", { x1: left, x2: w, y1: y(v), y2: y(v), stroke: "var(--c-line)" }), label(0, y(v) + 4, +v.toFixed(1))]),
    svg("polygon", { points: `${x(points[0])},${y(low)} ${trail} ${x(points.at(-1))},${y(low)}`, class: "under" }),
    svg("polyline", { points: trail, class: "trail", pathLength: 1 }),
    ...(points.length <= 60 ? points.map((p) => svg("circle", { cx: x(p), cy: y(p.weight), r: 3, class: "dot" })) : []), mark,
    label(left, height - 6, dayName(points[0].day)), label(w, height - 6, dayName(points.at(-1).day), "end"));
  const show = (p) => {
    mark.setAttribute("cx", x(p));
    mark.setAttribute("cy", y(p.weight));
    onpoint(p);
  };
  chart.addEventListener("pointermove", (e) => {
    const box = chart.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * w;
    show(points.reduce((a, b) => (Math.abs(x(b) - at) < Math.abs(x(a) - at) ? b : a)));
  });
  chart.addEventListener("pointerleave", () => show(points.at(-1)));
  return chart;
}

function calorieChart() {
  const count = 14;
  const days = Array.from({ length: count }, (_, i) => core.addDays(core.isoDay(), i - count + 1));
  const eaten = days.map((d) => core.totals(entriesOn(d)).calories);
  const goals = days.map((d) => (state.plan ? core.planForDay(state.plan, d).calories : 0));
  const top = Math.max(...eaten, ...goals, 1) * 1.05;
  const [w, height, base] = [chartWidth(), 200, 172];
  const slot = w / count;
  return svg("svg", { class: "chart", viewBox: `0 0 ${w} ${height}`, role: "img", "aria-label": `Calories for the last ${count} days` },
    ...days.flatMap((d, i) => {
      const x = i * slot + 2;
      const bar = (eaten[i] / top) * 162;
      const goal = base - (goals[i] / top) * 162;
      const rect = svg("rect", { x, y: base - bar, width: slot - 4, height: bar, style: `animation-delay:${i * 25}ms` }, svg("title", {}, `${dayName(d)}: ${round(eaten[i])} calories`));
      rect.addEventListener("click", () => daySheet(d));
      return [
        rect,
        ...(goals[i] ? [svg("line", { x1: x, x2: x + slot - 4, y1: goal, y2: goal, stroke: "var(--c-ink)", "stroke-width": 2.5 })] : []),
        svg("text", { x: x + slot / 2 - 2, y: 192, "text-anchor": "middle" }, String(core.parseDay(d).getDate())),
      ];
    }));
}

/** Everything saved for one day. */
function daySheet(iso) {
  const entries = entriesOn(iso);
  const eaten = core.totals(entries);
  const weight = state.weights[iso];
  const visits = state.visits.filter((v) => v.at.startsWith(iso));
  openDialog(h("div", { class: "sheet" },
    h("div", {}, h("h2", { id: "dialog-title" }, dayName(iso, { weekday: "long", month: "long", day: "numeric", year: "numeric" })), weight && h("p", {}, `Weighed ${weight} lb`)),
    entries.length > 0 && h("div", { class: "facts" }, core.MACROS.map((m) => h("div", {}, h("b", {}, round(eaten[m])), m === "calories" ? "cal" : `g ${m}`))),
    entries.length ? h("ul", { class: "foods" }, entries.map((e) => foodRow(e, { servings: e.servings, detail: [e.meal, `${e.servings} × ${e.serving || "serving"}`, e.place].filter(Boolean).join(", "), onclick: () => editEntry(iso, e) })))
      : h("p", { class: "muted" }, "No food logged this day."),
    visits.length > 0 && h("p", {}, `Went to ${[...new Set(visits.map((v) => v.name))].join(", ")}.`),
    h("div", { class: "row" }, h("button", { class: "btn", onclick: () => {
      closeDialog();
      openDay = iso;
      location.hash = "today";
    } }, "Open This Day"), h("button", { class: "btn quiet", onclick: closeDialog }, "Close"))));
}

const RANGES = [["1 Month", 30], ["3 Months", 91], ["1 Year", 365], ["All", Infinity]];
const history = { range: Infinity, days: 30 };

function weightSection() {
  const all = core.weightChanges(state.weights);
  const latest = all.at(-1);
  const pounds = h("input", { type: "number", step: "any", min: 1, max: 2000, required: true, inputmode: "decimal", placeholder: latest ? latest.weight : "lb", "aria-label": "Weight in pounds" });
  const when = h("input", { type: "date", required: true, value: core.isoDay(), max: core.isoDay(), "aria-label": "Day" });
  const add = h("form", { class: "fields", onsubmit: (e) => { e.preventDefault(); state.weights[when.value] = +pounds.value; commit(); render(); toast("Weight saved."); } }, pounds, when, h("button", { class: "btn" }, "Save Weight"));
  if (!latest) return h("section", { class: "stack" }, h("h2", {}, "Weight"), h("p", { class: "muted" }, "Save your weight now and then, and it's graphed here."), add);

  const since = history.range === Infinity ? "" : core.addDays(core.isoDay(), -history.range);
  const points = all.filter((p) => p.day >= since);
  const number = h("b");
  const note = h("span", { class: "muted" });
  const show = (p) => {
    number.textContent = p.weight;
    const change = points[0].weight - p.weight;
    note.textContent = ` lb, ${dayName(p.day)}${p === points[0] ? "" : `. ${Math.abs(change).toFixed(1)} lb ${change >= 0 ? "down" : "up"} since ${dayName(points[0].day)}`}`;
  };
  if (points.length) show(points.at(-1));
  return h("section", { class: "stack" },
    h("div", { class: "row between" }, h("h2", {}, "Weight"), h("div", { class: "chips" }, RANGES.map(([name, days]) => chip(name, days === history.range, () => { history.range = days; render(); })))),
    points.length > 0 && h("p", { class: "reading" }, number, note),
    points.length > 1 ? weightChart(points, show) : h("p", { class: "muted" }, points.length ? "Save one more weigh-in to start the graph." : "No weigh-ins in this range."),
    add);
}

function progressView() {
  const weights = core.weightChanges(state.weights);
  const year = new Date().getFullYear();
  const wrapped = core.yearInFood(state.log, year);
  const went = core.yearInPlaces(state.visits, year);
  const rank = (pairs, unit) => h("ol", { class: "rank" }, pairs.map(([name, n]) => h("li", {}, h("span", {}, name), `${n} ${unit}${n === 1 ? "" : "s"}`, meter(n / pairs[0][1]))));
  const saved = [...new Set([...Object.keys(state.log), ...Object.keys(state.weights)])].sort().reverse();
  const days = saved.slice(0, history.days);
  const byDay = new Map(weights.map((w) => [w.day, w]));
  return [
    h("h1", {}, "Progress"),
    weightSection(),
    h("section", { class: "stack" }, h("h2", {}, "Last 14 Days"), calorieChart(), h("small", {}, state.plan ? "Bars are calories eaten. Lines are your target. Tap a bar to see the day." : "Bars are calories eaten. Tap one to see the day.")),
    split(`Food Wrapped ${year}`, "So Far",
      wrapped.days ? [h("p", {}, `${wrapped.items} foods over ${wrapped.days} day${wrapped.days === 1 ? "" : "s"}, and ${round(wrapped.protein)}g of protein.`),
        h("div", { class: "two" }, wrapped.places.length > 0 && h("div", { class: "stack" }, h("h3", {}, "Where You Ate Most"), rank(wrapped.places, "meal")),
          h("div", { class: "stack" }, h("h3", {}, "What You Ate Most"), rank(wrapped.foods, "time")))]
        : !went.visits && h("p", { class: "muted" }, "Log some food or check in on the map, and your year starts taking shape here."),
      went.visits > 0 && h("div", { class: "stack" }, h("h3", {}, "Where You Went"),
        h("p", {}, `${went.visits} visit${went.visits === 1 ? "" : "s"} to ${went.places} place${went.places === 1 ? "" : "s"}. `, h("a", { href: "#map" }, "See Them on the Map")),
        rank(went.top, "visit"))),
    days.length > 0 && split("Day by Day", "Everything You've Logged", h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, ["Day", "Weight", "Lost", "Net", "Cal", "Fat", "Carbs", "Fiber", "Protein"].map((t) => h("th", {}, t)))),
      h("tbody", {}, days.map((d) => {
        const w = byDay.get(d);
        const t = state.log[d] && core.totals(state.log[d]);
        return h("tr", {}, h("td", {}, h("button", { class: "link", onclick: () => daySheet(d) }, dayName(d))), ["weight", "lost", "net"].map((k) => h("td", {}, w ? w[k].toFixed(1) : "")), core.MACROS.map((m) => h("td", {}, t ? round(t[m]) : "")));
      })))),
      saved.length > days.length && h("div", {}, h("button", { class: "btn quiet", onclick: () => { history.days += 60; render(); } }, "Show Older Days"))),
  ].filter(Boolean);
}

// --- Account ---

const { account } = accounts;
const accountBox = h("div", { class: "stack" });

function drawAccount() {
  const say = (message) => message && toast(message);
  const button = (text, work, kind = "btn") => h("button", { class: kind, onclick: async (e) => {
    const pressed = e.currentTarget;
    pressed.disabled = true;
    say(await work());
    pressed.disabled = false;
  } }, text);
  const { user, status, error, at } = account;
  if (!user) {
    return accountBox.replaceChildren(
      h("p", {}, "Sign in to keep your log safe and see it on all your devices. What's already in this browser is added to your account."),
      h("div", {}, button("Sign In with Google", accounts.signIn)));
  }
  if (status === "other") {
    return accountBox.replaceChildren(
      h("p", {}, `You're signed in as ${user.email}, but this browser holds a log from a different account.`),
      h("div", { class: "row" }, button("Use My Account's Log", () => accounts.adopt({ keep: false })), button("Add This Log to Mine", () => accounts.adopt({ keep: true }), "btn quiet"), button("Sign Out", accounts.signOut, "link")),
      h("small", {}, "Using your account's log removes the other one from this browser. Anything already synced stays in the other account."));
  }
  accountBox.replaceChildren(
    h("p", {}, user.name ? `${user.name}, ${user.email}` : user.email),
    h("small", { role: "status" }, status === "error" ? error : status === "syncing" ? "Syncing…" : `Synced at ${at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}.`),
    h("div", { class: "row" }, h("button", { class: "btn quiet", onclick: signOutSheet }, "Sign Out"), button("Sync Now", accounts.sync, "btn quiet"), h("button", { class: "link", onclick: deleteAccountSheet }, "Delete Account")));
}

/** A window with a question and actions that may fail. Each action returns an error message or "". */
function askSheet(title, text, actions) {
  const error = h("p", { class: "error", role: "alert" });
  const buttons = actions.map(([label, work, done], i) => h("button", { type: "button", class: i ? "btn quiet" : "btn", onclick: async () => {
    for (const b of buttons) b.disabled = true;
    error.textContent = await work();
    for (const b of buttons) b.disabled = false;
    if (error.textContent || account.user) return;
    closeDialog();
    toast(done);
  } }, label));
  openDialog(h("div", { class: "sheet" }, h("h2", { id: "dialog-title" }, title), h("p", {}, text), error,
    h("div", { class: "row" }, buttons, h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Cancel"))));
}
const signOutSheet = () => askSheet("Sign Out?", "Your log stays in your account either way. On a shared computer, clear it from this browser too.", [
  ["Sign Out", () => accounts.signOut(), "Signed out. Your log is still in this browser."],
  ["Sign Out and Clear", () => accounts.signOut({ clear: true }), "Signed out and cleared this browser."],
]);
const deleteAccountSheet = () => askSheet("Delete Your Account?", "This permanently deletes your account and everything stored in it. The copy in this browser stays. Google will ask you to sign in once more to confirm.", [
  ["Delete Account", () => accounts.remove(), "Your account was deleted. Your log is still in this browser."],
]);

let stale = false; // synced data arrived while someone was busy
function receive(next) {
  Object.assign(state, next);
  stale = $("#dialog").open || $("#main").contains(document.activeElement?.closest("input, select"));
  if (!stale) render();
}
$("#dialog").addEventListener("close", () => stale && render());

// --- You: college, theme, plan, data ---

function pick({ name, colors: [p, s], note }, pressed, onclick) {
  return h("button", { type: "button", class: "pick", "aria-pressed": String(pressed), onclick, style: { "--p": p, "--pi": inkOn(p), "--s": s } },
    h("b", {}, name), note && h("small", {}, note));
}

function chooseCollege(id, next) {
  state.college = id;
  state.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "college-night" : "college-day";
  state.feed = "";
  Object.assign(browse, { tab: null, place: null, day: null, meal: null, text: "" });
  commit();
  render();
  next();
}
function leaveCollege() {
  if (state.theme.startsWith("college-")) state.theme = THEMES[0].id;
  Object.assign(state, { college: null, feed: "" });
  Object.assign(browse, { tab: null, place: null, day: null, meal: null, text: "" });
  commit();
  render();
  toast("Campus removed. Your log is unchanged.");
}

/** First visit: students can add a campus, and everyone else goes straight on. */
function welcomeSheet() {
  openDialog(h("div", { class: "sheet" },
    h("div", { class: "stack" }, h("h2", { id: "dialog-title" }, "Track What You Eat, Anywhere"),
      h("p", {}, "Log food from restaurants, groceries or your own kitchen, and watch your day fill up."),
      h("p", { class: "muted" }, "In college? Add your campus to see what its dining halls are serving.")),
    h("div", { class: "row" }, h("button", { class: "btn", onclick: planSheet }, "Get Started"), h("button", { class: "btn quiet", onclick: () => collegeSheet({ first: true }) }, "Add My Campus"),
      accounts.available && h("button", { class: "link", onclick: () => { closeDialog(); location.hash = "you"; } }, "I Have an Account"))));
}

function collegeSheet({ first = false } = {}) {
  const next = first ? planSheet : closeDialog;
  const other = h("form", {
    class: "fields", hidden: state.college !== "other",
    onsubmit: (e) => {
      e.preventDefault();
      const form = new FormData(e.target);
      state.otherCollege = { name: form.get("name").trim(), colors: [form.get("one"), form.get("two")] };
      chooseCollege("other", next);
    },
  },
  h("label", {}, "College", h("input", { name: "name", required: true, pattern: ".*\\S.*", value: state.otherCollege?.name || "" })),
  h("label", {}, "Main Color", h("input", { type: "color", name: "one", value: state.otherCollege?.colors[0] || "#7A1F3D" })),
  h("label", {}, "Second Color", h("input", { type: "color", name: "two", value: state.otherCollege?.colors[1] || "#F2C14E" })),
  h("button", { class: "btn" }, "Use This College"));
  openDialog(h("div", { class: "sheet" },
    h("div", {}, h("h2", { id: "dialog-title" }, "Add Your Campus"),
      h("p", { class: "muted" }, "You get its dining menus, where they're connected, and a theme in its colors.")),
    h("div", { class: "picks" }, colleges.map((c) => pick({ name: c.name, colors: c.colors, note: c.provider ? "Live Menus" : "Colors Only" }, c.id === state.college, () => chooseCollege(c.id, next))),
      pick({ name: "Somewhere Else", colors: ["#57534E", "#D6D3D1"], note: "Add Yours" }, state.college === "other", () => { other.hidden = false; other.scrollIntoView({ block: "end" }); other.elements.name.focus(); })),
    other,
    h("button", { class: "link", onclick: next }, first ? "Skip" : "Cancel")), { wide: true });
}

/** One choice from a few, as buttons. */
const segments = (label, name, options, value, note) => h("fieldset", { class: "segments" }, h("legend", {}, label),
  h("div", {}, options.map(([v, text]) => h("label", {}, h("input", { type: "radio", name, value: v, checked: v === value }), h("span", {}, text)))), note);

const [SHORTEST, TALLEST] = [42, 90];
/** Height on a ruler: drag or tap it, nudge it an inch, or use the arrow keys. */
function heightPicker(inches) {
  const readout = h("b");
  const metric = h("small");
  const ruler = h("input", { type: "range", name: "height", min: SHORTEST, max: TALLEST, step: 1, value: inches, "aria-label": "Height", oninput: show });
  const nudge = (n) => () => {
    ruler.value = +ruler.value + n;
    ruler.dispatchEvent(new Event("input", { bubbles: true }));
  };
  function show() {
    const n = +ruler.value;
    readout.textContent = core.feetAndInches(n);
    metric.textContent = `${Math.round(n * 2.54)} cm`;
    ruler.setAttribute("aria-valuetext", `${Math.floor(n / 12)} feet ${n % 12} inches`);
    ruler.style.setProperty("--at", (n - SHORTEST) / (TALLEST - SHORTEST));
  }
  show();
  return h("div", { class: "height" },
    h("div", { class: "row between" }, h("div", {}, h("span", { class: "name" }, "Height"), readout, " ", metric),
      h("div", { class: "row" },
        h("button", { type: "button", class: "step less", "aria-label": "One inch shorter", onclick: nudge(-1) }, h("span", {}, "−")),
        h("button", { type: "button", class: "step more", "aria-label": "One inch taller", onclick: nudge(1) }, h("span", {}, "+")))),
    h("div", { class: "ruler", style: { "--inches": TALLEST - SHORTEST } }, ruler,
      [4, 5, 6, 7].map((ft) => h("i", { "aria-hidden": true, style: { "--at": (ft * 12 - SHORTEST) / (TALLEST - SHORTEST) } }, `${ft}′`))));
}

const ACTIVITIES = [
  ["sedentary", "Sitting", "Mostly sitting, little exercise"], ["light", "Light", "Exercise 1 to 3 days a week"], ["moderate", "Moderate", "Exercise 3 to 5 days a week"],
  ["active", "Active", "Hard exercise 6 or 7 days a week"], ["very_active", "Athlete", "Training twice a day, or a physical job"],
];

function planSheet() {
  const plan = state.plan || { weekday: "", weekend: "", protein: "", fiber: 35, fatPercent: 30, carbPercent: 40 };
  const body = state.body || { height: 67, age: "", sex: null, activity: "moderate", goal: "maintain", rest: false };
  const weight = core.weightChanges(state.weights).at(-1)?.weight ?? body.weight ?? "";
  const number = (label, name, value, props = {}) => h("label", {}, label, h("input", { type: "number", min: 1, step: "any", inputmode: "decimal", required: true, name, value, ...props }));
  const activityNote = h("small");
  const goalNote = h("small");
  const rest = h("label", { class: "check" }, h("input", { type: "checkbox", name: "rest", checked: body.rest }), "Eat at Maintenance on Weekends");
  const guided = h("fieldset", { class: "stack", oninput: calculate },
    segments("Goal", "goal", [["cut", "Lose"], ["maintain", "Maintain"], ["bulk", "Gain"]], body.goal, goalNote),
    heightPicker(Math.min(Math.max(body.height, SHORTEST), TALLEST)),
    h("div", { class: "fields pair" }, number("Weight (lb)", "weight", weight, { min: 50, max: 1000 }), number("Age", "age", body.age, { min: 18, max: 110, step: 1, inputmode: "numeric" })),
    segments("Sex, for the Formula", "sex", [["female", "Female"], ["male", "Male"]], body.sex),
    segments("Activity", "activity", ACTIVITIES, body.activity, activityNote),
    rest,
    h("small", {}, "An estimate for adults from the Mifflin-St Jeor formula, not medical advice."));
  for (const radio of guided.querySelectorAll("[name=sex]")) radio.required = true;
  const typed = h("fieldset", { class: "stack", oninput: show },
    h("div", { class: "fields pair" }, number("Weekday Calories", "weekday", plan.weekday), number("Weekend Calories", "weekend", plan.weekend)),
    h("div", { class: "fields pair" }, number("Protein (g)", "protein", plan.protein), number("Fiber (g)", "fiber", plan.fiber)),
    h("div", { class: "fields pair" }, number("Fat (% of Calories)", "fatPercent", plan.fatPercent, { max: 100 }), number("Carbs (% of Calories)", "carbPercent", plan.carbPercent, { max: 100 })));

  const tabs = [["Work It Out", guided], ["Type My Own", typed]].map(([label, part]) => [chip(label, false, () => open(part)), part]);
  for (const [tab] of tabs) tab.type = "button";
  function open(part) {
    for (const [tab, each] of tabs) {
      tab.setAttribute("aria-pressed", String(each === part));
      each.hidden = each.disabled = each !== part; // so hidden boxes can't block saving
    }
  }

  const result = h("div", { class: "result" });
  const error = h("p", { class: "error", role: "alert" });
  const form = h("form", {
    class: "planner", onsubmit: (e) => {
      e.preventDefault();
      const values = read();
      if (values.fatPercent + values.carbPercent > 100) return void (error.textContent = "Fat and carbs add up to more than 100% of calories.");
      state.plan = values;
      if (!guided.disabled) state.body = about();
      commit();
      closeDialog();
      render();
      toast("Targets saved.");
    },
  },
  result,
  h("div", { class: "sheet" }, h("h2", { id: "dialog-title" }, "Daily Targets"), h("div", { class: "chips" }, tabs.map(([tab]) => tab)), guided, typed, error,
    h("div", { class: "row" }, h("button", { class: "btn" }, "Save Targets"), h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Not Now"))));

  const read = () => Object.fromEntries(["weekday", "weekend", "protein", "fiber", "fatPercent", "carbPercent"].map((k) => [k, +form.elements[k].value]));
  function about() {
    const f = form.elements;
    return { weight: +f.weight.value, height: +f.height.value, age: +f.age.value, sex: f.sex.value, activity: f.activity.value, goal: f.goal.value, rest: f.rest.checked };
  }
  function notes() {
    const { goal, activity } = about();
    goalNote.textContent = { cut: "500 calories a day under maintenance", maintain: "Stay where you are", bulk: "300 calories a day over maintenance" }[goal];
    activityNote.textContent = ACTIVITIES.find(([id]) => id === activity)[2];
    rest.hidden = goal === "maintain";
  }
  function calculate() {
    notes();
    const you = about();
    const f = form.elements;
    if (you.sex && f.weight.value && f.age.value && f.weight.validity.valid && f.age.validity.valid) {
      const t = core.calculateTargets(you);
      f.weekday.value = Math.round(t.calories);
      f.weekend.value = Math.round(you.rest ? t.maintenance : t.calories);
      f.protein.value = Math.round(t.protein);
    }
    show();
  }
  function show() {
    error.textContent = "";
    const v = read();
    if (!(v.weekday > 0 && v.weekend > 0)) {
      return result.replaceChildren(h("b", {}, "?"), h("p", {}, guided.disabled ? "Enter your calories to see the day." : "Add your weight, age and sex to see your calories."));
    }
    const shares = [["protein", v.protein, v.protein * 4], ["carbs", (v.carbPercent / 100) * v.weekday / 4, (v.carbPercent / 100) * v.weekday], ["fat", (v.fatPercent / 100) * v.weekday / 9, (v.fatPercent / 100) * v.weekday]];
    const over = shares.reduce((sum, [, , calories]) => sum + calories, 0) - v.weekday;
    result.replaceChildren(...[
      h("b", {}, Math.round(v.weekday)),
      h("p", {}, v.weekday === v.weekend ? "calories a day" : `calories on weekdays, ${round(v.weekend)} on weekends`),
      h("div", { class: "shares" }, shares.map(([name, grams, calories]) => h("div", { style: { "--share": Math.max(calories, 1) } }, h("strong", {}, `${round(grams)}g`), name))),
      over > v.weekday * 0.02 && h("p", {}, `Protein, carbs and fat add up to ${round(over)} calories too many. Lower one under Type My Own.`),
      Math.min(v.weekday, v.weekend) < 1200 && h("p", {}, "This is very low. Check with a doctor before eating this little."),
    ].filter(Boolean));
  }
  open(state.plan && !state.body ? typed : guided);
  notes();
  show();
  openDialog(form, { wide: true });
}

function connectSheet() {
  const error = h("p", { class: "error", role: "alert" });
  const url = h("input", { type: "url", required: true, placeholder: "https://example.edu/menus/", value: state.feed, pattern: "https://.*" });
  openDialog(h("form", {
    class: "sheet", onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = "Checking…";
      const base = url.value.replace(/\/*$/, "/");
      try {
        await data.loadFeed(base);
      } catch {
        return void (error.textContent = "Couldn't read a menu feed there. The address needs index.json and items.json, and must allow other sites to load them.");
      }
      state.feed = base;
      Object.assign(browse, { tab: "campus", place: null, day: null, meal: null });
      commit();
      closeDialog();
      render();
      toast("Menu connected.");
    },
  },
  h("h2", { id: "dialog-title" }, "Connect a Menu"),
  h("p", {}, "Colleges on Nutrislice can be added to the site itself with one entry in colleges.json. For anything else, host a feed and paste its address. ",
    h("a", { href: "https://github.com/SpikemenDan/macro-tracker#connect-another-college", target: "_blank", rel: "noopener" }, "How Both Work")),
  h("label", {}, "Feed Address", url), error,
  h("div", { class: "row" }, h("button", { class: "btn" }, "Connect"),
    state.feed && h("button", { type: "button", class: "btn quiet", onclick: () => { state.feed = ""; commit(); closeDialog(); render(); } }, "Disconnect"),
    h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Cancel"))));
}

function youView() {
  const college = currentCollege();
  const setTheme = (id) => { state.theme = id; commit(); turn(render); };
  const themePick = (t) => pick({ ...t, note: t.dark ? "Dark" : "Light" }, t.id === state.theme, () => setTheme(t.id));
  const custom = state.custom || { colors: ["#6D4AFF", "#B8F35A"], dark: false };
  const customForm = h("form", { class: "row", oninput: () => {
    const [one, two, dark] = customForm.elements;
    state.custom = { colors: [one.value, two.value], dark: dark.checked };
    state.theme = "custom";
    commit();
    applyTheme();
  }, onsubmit: (e) => e.preventDefault() },
  h("label", {}, "Main", h("input", { type: "color", value: custom.colors[0] })), h("label", {}, "Second", h("input", { type: "color", value: custom.colors[1] })),
  h("label", { class: "check" }, h("input", { type: "checkbox", checked: custom.dark }), "Dark"));
  const file = (accept, onread) => h("input", { type: "file", accept, hidden: true, onchange: async (e) => {
    const picked = e.target.files[0];
    e.target.value = "";
    if (!picked) return;
    try {
      onread(await picked.text());
    } catch (error) {
      toast(error instanceof SyntaxError ? "That file isn't a Macro Tracker backup." : error.message);
    }
  } });
  const replaceState = (next) => {
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, next);
    commit();
    render();
  };
  const presets = file(".csv,text/csv", (text) => {
    const { foods, skipped } = core.parsePresets(text);
    if (!foods.length) throw new Error("No foods found in that file.");
    state.foods = [...state.foods.filter((f) => !f.id.startsWith("preset-")), ...foods];
    commit();
    render();
    toast(`Imported ${foods.length} foods.${skipped.length ? ` Skipped ${skipped.length} rows with missing numbers.` : ""}`);
  });
  const backup = file(".json,application/json", (text) => {
    const next = data.clean(JSON.parse(text));
    const old = structuredClone(state);
    replaceState(next);
    toast("Backup restored.", () => replaceState(old));
  });
  const plan = state.plan;
  if (accounts.available) {
    accounts.prepare().catch(() => {}); // ready before the button is pressed
    drawAccount();
  }
  return [
    h("h1", {}, "You"),
    accounts.available && split("Account", "Optional", accountBox),
    split("Theme", "",
      h("div", { class: "picks" }, college && collegeThemes(college).map(themePick), THEMES.map(themePick)),
      h("h3", {}, "Your Own Colors"), customForm),
      split("Daily Targets", "",
        plan ? h("p", {}, `${round(plan.weekday)} calories on weekdays, ${round(plan.weekend)} on weekends. ${round(plan.protein)}g protein, ${round(plan.fiber)}g fiber, ${plan.fatPercent}% fat, ${plan.carbPercent}% carbs.`) : h("p", {}, "Not set yet."),
        h("div", {}, h("button", { class: "btn", onclick: planSheet }, plan ? "Change" : "Set Targets"))),
      split("Campus Dining", "For Students", h("p", {}, college ? college.name : "Add your college to see its dining menus and use its colors."), state.feed && h("small", {}, `Menus from ${state.feed}`),
        h("div", { class: "row" }, h("button", { class: "btn", onclick: collegeSheet }, college ? "Change" : "Add My Campus"), h("button", { class: "btn quiet", onclick: connectSheet }, "Connect a Menu"),
          (college || state.feed) && h("button", { class: "link", onclick: leaveCollege }, "Remove"))),
      split("Food Search Key", "",
        h("p", {}, "Restaurant and grocery search shares a key that allows only a few searches an hour. A free one of your own allows 1,000. ", h("a", { href: "https://fdc.nal.usda.gov/api-key-signup", target: "_blank", rel: "noopener" }, "Get a Key from USDA")),
        h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); state.usdaKey = e.target.elements[0].value.trim(); commit(); toast("Key saved."); } },
          h("div", { style: { flex: "1 1 180px" } }, h("input", { "aria-label": "USDA key", autocomplete: "off", value: state.usdaKey })), h("button", { class: "btn" }, "Save"))),
      split("Your Data", "",
        h("p", {}, account.user ? "What you log, your settings and where you check in are kept in this browser and in your account. Your food search key stays in this browser."
          : "Everything you log, and everywhere you check in, stays in this browser. Nobody else can see it, and it won't appear on your other devices. Download a backup to move it or keep it safe."),
        h("div", { class: "row" },
          h("button", { class: "btn", onclick: () => {
            const { usdaKey, ...rest } = state;
            const link = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(rest, null, 1)], { type: "application/json" })), download: `macro-tracker-${core.isoDay()}.json` });
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          } }, "Download Backup"),
          h("button", { class: "btn quiet", onclick: () => backup.click() }, "Restore Backup"),
          h("button", { class: "btn quiet", onclick: () => presets.click() }, "Import Preset CSV"),
          h("button", { class: "link", onclick: () => confirmErase(replaceState) }, "Erase Everything")), backup, presets),
    h("small", {}, "Not affiliated with any college, restaurant or Nutrislice. The map uses OpenStreetMap data through OpenFreeMap and Photon, which see the area you view and what you search for. Menus and nutrition come from others and can be wrong, so ask staff about allergies."),
  ];
}

function confirmErase(replaceState) {
  openDialog(h("div", { class: "sheet" }, h("h2", { id: "dialog-title" }, "Erase Everything?"),
    h("p", {}, `This deletes your food log, visits, weights, targets and saved foods from this browser${account.user ? ", your account and your other devices" : ""}. It can't be undone unless you have a backup.`),
    h("div", { class: "row" }, h("button", { class: "btn", onclick: () => { data.erase(); replaceState(data.load()); closeDialog(); toast("Everything was erased."); } }, "Erase Everything"), h("button", { class: "btn quiet", onclick: closeDialog }, "Keep My Data"))));
}

// --- Pages ---

const PAGES = {
  today: ["Today", todayView], food: ["Food", foodView], map: ["Map", mapView],
  progress: ["Progress", progressView], you: ["You", youView],
};
const MOVED = { menu: "food", retail: "food" }; // addresses from before these pages merged
function route() {
  const page = location.hash.slice(1);
  return PAGES[page] ? page : MOVED[page] || "today";
}

function render() {
  stale = false;
  applyTheme();
  const page = route();
  if (page !== "map") unfollow();
  $("#nav").replaceChildren(h("span", { class: "brand" }, "Macro Tracker"),
    ...Object.entries(PAGES).map(([id, [name]]) => h("a", { href: `#${id}`, "aria-current": id === page && "page" }, name, id === page && h("i", { class: "mark" }))));
  $("#main").replaceChildren(...PAGES[page][1]().filter(Boolean));
  document.title = `${PAGES[page][0]} · Macro Tracker`;
}

/** Run a change that redraws the page, with a transition where there can be one. */
function turn(change) {
  if (still() || !document.startViewTransition) return change();
  document.startViewTransition(change).ready.catch(() => {}); // a skipped transition still makes the change
}

addEventListener("hashchange", () => {
  if (route() === "today") {
    day = openDay || core.isoDay();
    openDay = null;
  }
  turn(() => { render(); scrollTo(0, 0); });
});
// Another tab saved: take its data rather than overwrite it later.
addEventListener("storage", (e) => {
  if (e.key !== "macro-tracker") return;
  Object.assign(state, data.load());
  if (!$("#dialog").open) render();
});

$(".skip").addEventListener("click", (e) => { e.preventDefault(); $("#main").focus(); });

// Last visit's colors, until the college list arrives.
try {
  paint(JSON.parse(localStorage.getItem("macro-tracker-colors")) || { scheme: "light" });
} catch { /* no saved colors */ }
let signedIn = null;
accounts.start({ onstate: receive, onstatus: () => {
  if (route() !== "you") return;
  // Other parts of the page mention the account too, so redraw it all when that changes.
  if (signedIn !== account.user?.uid && !$("#dialog").open) render();
  else drawAccount();
  signedIn = account.user?.uid;
} });
colleges = await data.loadColleges().catch(() => []);
render();
if (!accounts.remembered() && !state.college && !state.plan && !Object.keys(state.log).length) welcomeSheet();
