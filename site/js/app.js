import * as core from "./core.js";
import * as data from "./data.js";
import { THEMES, collegeThemes, findTheme, inkOn, palette } from "./themes.js";
import { foodEmoji } from "./emoji.js";

const $ = (selector) => document.querySelector(selector);
const round = (n) => Math.round(n).toLocaleString();
const MEALS = ["Breakfast", "Lunch", "Dinner", "Snack"];
const LABELS = { calories: "Calories", fat: "Fat", carbs: "Carbs", fiber: "Fiber", protein: "Protein" };
const CHAINS = ["McDonald's", "Chick-fil-A", "Taco Bell", "Subway", "Wendy's", "Burger King", "Popeyes", "KFC", "Domino's", "Pizza Hut"];

const state = data.load();
let colleges = [];
let day = core.isoDay(); // the day shown on Today
const browse = { place: {}, day: {}, meal: null, sort: "menu", text: "" };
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
    return { id: "other", team: state.otherCollege.name, emoji: "🎓", ...state.otherCollege };
  }
  return colleges.find((c) => c.id === state.college) || null;
}

function commit() {
  try {
    data.save(state);
  } catch {
    toast("This browser couldn't save your data. Its storage may be full or turned off.");
  }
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
  return theme;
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
}
const closeDialog = () => $("#dialog").close();
$("#dialog").addEventListener("click", (e) => e.target === e.currentTarget && closeDialog());

function celebrate() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (let i = 0; i < 26; i++) {
    const angle = Math.random() * Math.PI * 2;
    const reach = 140 + Math.random() * 320;
    const bit = h("span", {
      class: "confetti", "aria-hidden": true,
      style: { "--x": `${Math.cos(angle) * reach}px`, "--y": `${Math.sin(angle) * reach}px`, "--r": `${Math.random() * 720 - 360}deg` },
    }, ["💪", "🎉", "🍗", currentCollege()?.emoji || "⭐"][i % 4]);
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
function guessMeal() {
  const hour = new Date().getHours();
  return hour < 4 ? "Snack" : hour < 11 ? "Breakfast" : hour < 16 ? "Lunch" : hour < 22 ? "Dinner" : "Snack";
}

/** Ask how much, then log it. `portions` and `edit` ({iso, entry}) are optional. */
function logSheet(food, { meal, place = "", date = core.isoDay(), portions = null, note = "", edit = null } = {}) {
  let per = food.per;
  let serving = food.serving;
  const meals = [...new Set([...MEALS, ...(meal ? [meal] : [])])];
  const amount = h("input", { type: "number", min: 0.01, step: "any", inputmode: "decimal", required: true, "aria-label": "Servings", value: edit ? edit.entry.servings : 1, oninput: update });
  const mealBox = h("select", {}, meals.map((m) => h("option", { value: m }, m)));
  mealBox.value = meal || guessMeal();
  const dateBox = h("input", { type: "date", required: true, value: edit ? edit.iso : date, oninput: update });
  const facts = h("div", { class: "facts" });
  const after = h("p", { class: "muted" });
  const step = (n) => {
    amount.value = Math.max(0.25, Math.round(((+amount.value || 0) + n) * 100) / 100);
    update();
  };
  function update() {
    const now = core.scale(per, +amount.value || 0);
    facts.replaceChildren(...core.MACROS.map((m) => h("div", {}, h("b", {}, round(now[m])), m === "calories" ? "cal" : `g ${m}`)));
    if (!state.plan || !core.isDay(dateBox.value)) return after.replaceChildren();
    const others = entriesOn(dateBox.value).filter((e) => e !== edit?.entry);
    const left = core.planForDay(state.plan, dateBox.value).calories - core.totals(others).calories - now.calories;
    after.textContent = left >= 0 ? `Leaves ${round(left)} calories for the day.` : `Puts the day ${round(-left)} calories over.`;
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
      const goal = state.plan?.protein;
      if (goal && before < goal && core.totals(entriesOn(iso)).protein >= goal) {
        celebrate();
        toast(`Protein target reached: ${round(goal)} g!`);
      } else {
        toast(edit ? "Saved." : `${food.name} is on your plate.`, edit ? null : () => {
          setEntries(iso, entriesOn(iso).filter((x) => x.key !== entry.key));
          render();
        });
      }
    },
  },
  h("div", { class: "row" }, h("span", { class: "pic", "aria-hidden": true }, foodEmoji(food.name)),
    h("div", { style: { flex: 1 } }, h("h2", { id: "dialog-title" }, food.name),
      h("small", {}, [portionBox ? "" : serving && `1 serving = ${serving}`, place].filter(Boolean).join(" · ")))),
  portionBox,
  note && h("p", { class: "error" }, note),
  h("label", {}, "Servings", h("div", { class: "stepper" },
    h("button", { type: "button", "aria-label": "Less", onclick: () => step(-0.5) }, "−"), amount,
    h("button", { type: "button", "aria-label": "More", onclick: () => step(0.5) }, "+"))),
  facts, after,
  h("div", { class: "fields" }, h("label", {}, "Meal", mealBox), h("label", {}, "Day", dateBox)),
  h("div", { class: "row between" },
    h("button", { class: "btn" }, edit ? "Save" : "Add to plate"),
    edit && h("button", {
      type: "button", class: "btn quiet", onclick: () => {
        const list = entriesOn(edit.iso);
        setEntries(edit.iso, list.filter((x) => x !== edit.entry));
        closeDialog();
        render();
        toast(`Removed ${food.name}.`, () => { setEntries(edit.iso, list); render(); });
      },
    }, "Remove"),
    h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Cancel"))));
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
        if (route() === "retail") render();
      }
      logSheet(food, context);
    },
  },
  h("h2", { id: "dialog-title" }, "Enter macros"),
  h("p", { class: "muted" }, "Copy them from the label or the restaurant's website, for one serving."),
  h("label", {}, "Food", h("input", { name: "name", required: true, pattern: ".*\\S.*", value: name })),
  h("label", {}, "Serving size", h("input", { name: "serving", placeholder: "1 bowl" })),
  h("div", { class: "fields" }, box("Calories", "calories", true), box("Fat (g)", "fat"), box("Carbs (g)", "carbs"), box("Fiber (g)", "fiber"), box("Protein (g)", "protein", true)),
  h("label", { class: "check" }, h("input", { type: "checkbox", name: "keep", checked: true }), "Keep in My foods"),
  h("div", { class: "row" }, h("button", { class: "btn" }, "Next"), h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Cancel"))));
}

// --- Shared pieces ---

const macroLine = (per) => h("span", { class: "macro-line" },
  h("b", {}, `${round(per.protein)}g protein`), ` · ${round(per.carbs)}g carbs · ${round(per.fat)}g fat`);

function foodRow(food, { onclick, needed = 0, detail = food.serving, servings = 1 }) {
  const per = food.per && core.scale(food.per, servings);
  const ratio = per && core.proteinRatio(per);
  return h("li", {}, h("button", { class: "food", onclick },
    h("span", { class: "pic", "aria-hidden": true }, foodEmoji(food.name)),
    h("span", {}, h("strong", {}, food.name, needed > 0 && ratio >= needed && h("span", { class: "good" }, "fits")),
      detail && h("small", {}, detail, h("br")),
      per ? macroLine(per) : h("span", { class: "macro-line" }, "No nutrition published. Tap to enter it.")),
    h("span", { class: "cal" }, per ? [round(per.calories), h("br"), h("small", {}, "cal")] : "＋")));
}
const empty = (pic, title, text, ...actions) => h("div", { class: "empty" },
  h("span", { class: "pic", "aria-hidden": true }, pic), h("h2", {}, title), h("p", { class: "muted" }, text), h("div", { class: "row" }, actions));
const chip = (label, pressed, onclick) => h("button", { class: "chip", "aria-pressed": String(pressed), onclick }, label);

/** Protein ratio today's remaining food must average, or 0 if there's no need. */
function neededToday() {
  if (!state.plan) return 0;
  const today = core.isoDay();
  return core.ratioNeeded(core.planForDay(state.plan, today), core.totals(entriesOn(today))) || 0;
}

// --- Today ---

function plateView(entries, share) {
  const length = 2 * Math.PI * 47;
  const ring = svg("circle", { class: "fill", cx: 50, cy: 50, r: 47, "stroke-dasharray": length, "stroke-dashoffset": length });
  // Wait for the empty ring to paint so it animates to its value.
  requestAnimationFrame(() => requestAnimationFrame(() => ring.setAttribute("stroke-dashoffset", length * (1 - Math.min(share, 1)))));
  if (share <= 0) ring.setAttribute("stroke", "none"), (ring.style.stroke = "none");
  const shown = entries.slice(-12);
  return h("div", { class: "plate" },
    svg("svg", { viewBox: "0 0 100 100", "aria-hidden": "true" }, svg("circle", { class: "track", cx: 50, cy: 50, r: 47 }), ring),
    h("div", { class: "dish" },
      shown.length ? shown.map((entry, i) => {
        // Sunflower spacing fills the plate evenly at any count.
        const reach = shown.length === 1 ? 0 : 33 * Math.sqrt((i + 0.5) / shown.length);
        const angle = i * 2.39996;
        return h("button", {
          class: "bite", title: entry.name, "aria-label": `Edit ${entry.name}`, onclick: () => editEntry(day, entry),
          style: { left: `${50 + reach * Math.cos(angle)}%`, top: `${50 + reach * Math.sin(angle)}%`, "animation-delay": `${i * 60}ms, ${-i * 700}ms` },
        }, foodEmoji(entry.name));
      }) : h("p", {}, "Your plate's empty. Go get something good.")));
}

const editEntry = (iso, entry) => logSheet(entry, { meal: entry.meal, place: entry.place, edit: { iso, entry } });

function countUp(el, to) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden) return void (el.textContent = round(to));
  const start = performance.now();
  (function tick(now) {
    const t = Math.min((now - start) / 800, 1);
    el.textContent = round(to * (1 - (1 - t) ** 3));
    if (t < 1 && el.isConnected) requestAnimationFrame(tick);
  })(start);
  // Never leave a half-counted number if frames stop.
  setTimeout(() => (el.textContent = round(to)), 900);
}

function todayView() {
  const theme = applyTheme();
  const entries = entriesOn(day);
  const eaten = core.totals(entries);
  const target = state.plan && core.planForDay(state.plan, day);
  const left = target ? target.calories - eaten.calories : eaten.calories;
  const number = h("div", { class: "big" }, round(Math.abs(left)));
  requestAnimationFrame(() => countUp(number, Math.abs(left)));
  const needed = target && core.ratioNeeded(target, eaten);
  const hour = new Date().getHours();
  const greeting = day !== core.isoDay() ? dayName(day) : hour < 4 ? "Up late?" : hour < 11 ? "Good morning!" : hour < 16 ? "Good afternoon!" : "Good evening!";
  const run = core.streak(state.log, core.isoDay());
  const meals = [...new Set(entries.map((e) => e.meal))].sort((a, b) => (MEALS.indexOf(a) + 9) % 9 - (MEALS.indexOf(b) + 9) % 9);

  return [
    h("div", { class: "row between" },
      h("div", { class: "daybar" },
        h("button", { "aria-label": "Previous day", onclick: () => { day = core.addDays(day, -1); render(); } }, "←"),
        h("h2", {}, dayName(day)),
        h("button", { "aria-label": "Next day", disabled: day >= core.isoDay(), onclick: () => { day = core.addDays(day, 1); render(); } }, "→")),
      run > 1 && h("strong", {}, `🔥 ${run} days in a row`)),
    h("section", { class: `hero pattern-${theme.pattern}` },
      plateView(entries, target ? eaten.calories / target.calories : 0),
      h("div", {},
        h("h1", {}, greeting), number,
        h("p", {}, target ? (left >= 0 ? `calories left of ${round(target.calories)}` : `calories over ${round(target.calories)}`) : "calories so far"),
        h("div", { class: "glasses" }, ["protein", "carbs", "fat", "fiber"].map((m) =>
          h("div", { class: "glass-wrap" },
            h("div", { class: "glass", "aria-hidden": true },
              target && eaten[m] > 0 && h("div", { class: "liquid", style: { "--color": `var(--c-${m})`, "--level": `${Math.min(eaten[m] / target[m], 1) * 90}%` } })),
            h("b", {}, LABELS[m]), target ? `${round(eaten[m])} / ${round(target[m])}g` : `${round(eaten[m])}g`))),
        target && h("p", {}, needed === null ? "You're out of calories with protein still to go. Pick the leanest thing you can find."
          : needed === 0 ? "Protein target met. The rest is up to you."
          : `Look for food with at least ${needed.toFixed(1)}g of protein per 100 calories.`),
        h("div", { class: "row", style: { "margin-top": "16px" } },
          h("a", { class: "btn hero-btn", href: "#menu", style: { "text-decoration": "none" } }, "See what's cooking"),
          !target && h("button", { class: "btn hero-btn", onclick: planSheet }, "Set my targets")))),
    ...meals.map((meal) => {
      const list = entries.filter((e) => e.meal === meal);
      return h("section", {}, h("div", { class: "row between station" }, h("h2", {}, meal), h("strong", {}, `${round(core.totals(list).calories)} cal`)),
        h("ul", { class: "foods" }, list.map((e) => foodRow(e, {
          servings: e.servings, detail: [`${e.servings} × ${e.serving || "serving"}`, e.place].filter(Boolean).join(" · "), onclick: () => editEntry(day, e),
        }))));
    }),
  ];
}

// --- Menus: dining halls, and campus retail ---

function menuSection(type) {
  const box = h("section", { class: "stack" }, h("p", { class: "muted" }, "Loading menus…"));
  const college = currentCollege();
  const base = data.feedURL(state, college);
  if (!base) {
    box.replaceChildren(college
      ? empty(college.emoji, `${college.name}'s menus aren't connected yet`, "You can still use every other part of the tracker. Search chains and groceries, or enter food yourself.",
        type === "dining" && h("a", { class: "btn", href: "#retail", style: { "text-decoration": "none" } }, "Find food"), h("button", { class: "btn quiet", onclick: connectSheet }, "Connect a menu"))
      : empty("🎓", "Which college?", "Pick yours to see what its dining halls are serving.", h("button", { class: "btn", onclick: collegeSheet }, "Choose college")));
    return box;
  }
  fill().catch(() => box.replaceChildren(empty("🔌", "Menus didn't load", "Check your connection, then try again.", h("button", { class: "btn", onclick: render }, "Try again"))));
  return box;

  async function fill() {
    const feed = await data.loadFeed(base);
    const days = feed.index.days;
    const places = feed.index.locations.filter((l) => l.type === type);
    if (!days.length || !places.length) {
      return box.replaceChildren(empty("🏫", type === "retail" ? "No campus shops posted" : "No dining halls posted",
        type === "retail" ? "Search chains and groceries below." : "Some colleges only post their shops and cafes. Check Retail, or come back when dining reopens.",
        type === "dining" && h("a", { class: "btn", href: "#retail", style: { "text-decoration": "none" } }, "Go to Retail")));
    }
    const today = core.isoDay();
    const openOn = async (d) => {
      const menu = await data.loadDay(feed, d);
      return [menu, places.filter((p) => menu[p.id])];
    };
    if (!days.includes(browse.day[type])) {
      // Today if anything is open, else the next open day, else the latest one.
      const order = [...days.filter((d) => d >= today), ...days.filter((d) => d < today).reverse()];
      browse.day[type] = order[0];
      for (const d of order) {
        if ((await openOn(d))[1].length) {
          browse.day[type] = d;
          break;
        }
      }
    }
    const shown = browse.day[type];
    const [menu, open] = await openOn(shown);
    const place = open.find((p) => p.id === browse.place[type]) || open[0];
    const meals = place ? menu[place.id] : [];
    const mealNames = meals.map(([name]) => name);
    if (!mealNames.includes(browse.meal)) {
      const guess = guessMeal();
      browse.meal = mealNames.includes(guess) ? guess : mealNames[0];
    }
    const list = h("div", { class: "stack" });
    const search = h("input", { type: "search", placeholder: "Search this menu", "aria-label": "Search this menu", value: browse.text, oninput: () => { browse.text = search.value; showFoods(); } });
    const sort = h("select", { "aria-label": "Sort", onchange: () => { browse.sort = sort.value; showFoods(); } },
      h("option", { value: "menu" }, "By station"), h("option", { value: "ratio" }, "Best protein ratio"), h("option", { value: "protein" }, "Most protein"), h("option", { value: "calories" }, "Fewest calories"));
    sort.value = browse.sort;

    function showFoods() {
      const stations = meals.find(([name]) => name === browse.meal)?.[1] || [];
      const text = browse.text.trim().toLowerCase();
      const groups = stations.map(([name, ids]) => [name, ids.map(feed.item).filter((f) => f && f.name.toLowerCase().includes(text))]).filter(([, foods]) => foods.length);
      const needed = neededToday();
      const context = { meal: browse.meal === "All Day" || type === "retail" ? null : browse.meal, place: place?.name, date: shown > today ? shown : today };
      const rows = (foods) => h("ul", { class: "foods" }, foods.map((food) => foodRow(food, {
        needed, onclick: () => (food.per ? logSheet(food, context) : customSheet(food.name, context)),
      })));
      if (!groups.length) return list.replaceChildren(h("p", { class: "muted" }, text ? "Nothing on this menu matches." : "Closed."));
      if (browse.sort === "menu") return list.replaceChildren(...groups.map(([name, foods]) => h("div", {}, name && h("h3", { class: "station" }, name), rows(foods))));
      const unique = [...new Map(groups.flatMap(([, foods]) => foods).filter((f) => f.per).map((f) => [f.id, f])).values()];
      const score = { ratio: (f) => -(core.proteinRatio(f.per) ?? 0), protein: (f) => -f.per.protein, calories: (f) => f.per.calories }[browse.sort];
      list.replaceChildren(rows(unique.sort((a, b) => score(a) - score(b))));
    }

    const pickDay = h("select", { "aria-label": "Day", onchange: () => { browse.day[type] = pickDay.value; render(); } }, days.map((d) => h("option", { value: d }, dayName(d))));
    pickDay.value = shown;
    showFoods();
    box.replaceChildren(...[
      shown !== today && h("p", {}, `Showing ${dayName(shown)}.${days.includes(today) ? "" : " Nothing is posted for today."}`) || "",
      open.length > 0 && h("div", { class: "chips" }, open.map((p) => chip(p.name, p === place, () => { browse.place[type] = p.id; render(); }))),
      place ? h("div", { class: "chips" }, mealNames.map((m) => chip(m, m === browse.meal, () => { browse.meal = m; render(); }))) : h("p", { class: "muted" }, "Everything here is closed that day."),
      h("div", { class: "fields" }, pickDay, place && search, place && sort),
      place ? list : "",
      h("small", {}, `Menus updated ${new Date(feed.index.generated).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. “Fits” marks food that gets you to today's protein target.`),
    ].filter(Boolean));
  }
}

function menuView() {
  const college = currentCollege();
  return [h("div", { class: "row between" }, h("h1", {}, college ? `${college.emoji} ${college.name} dining` : "Dining halls"),
    college && h("button", { class: "link", onclick: collegeSheet }, "Change college")), menuSection("dining")];
}

// --- Retail: campus shops, chains and groceries, my foods ---

function usdaSection() {
  const results = h("div", { class: "stack" });
  const input = h("input", { type: "search", "aria-label": "Search restaurants and groceries", placeholder: "Big Mac, Core Power, bagel…", value: usda.text, required: true });
  const search = async (text) => {
    if (!text.trim() || usda.busy) return;
    Object.assign(usda, { text, results: null, error: "", busy: true });
    input.value = text;
    show();
    try {
      usda.results = await data.searchUSDA(text, state.usdaKey);
    } catch (error) {
      usda.error = error instanceof TypeError ? "Couldn't reach USDA. Check your connection." : error.message;
    }
    usda.busy = false;
    show();
  };
  async function choose(food) {
    let { portions } = food;
    let note = "";
    if (food.needsPortions) {
      toast("Getting portion sizes…");
      portions = await data.usdaPortions(food.fdcId, state.usdaKey).catch((error) => {
        note = `Couldn't get portion sizes, so this is per 100 g. ${error instanceof TypeError ? "Check your connection." : error.message}`;
        return [];
      });
    }
    const options = [...portions, { label: "100 g", grams: 100 }].map((p) => ({ serving: p.label, per: core.perPortion(food.per100, p.grams) }));
    logSheet({ id: food.id, name: food.name, ...options[0] }, { portions: options, note });
  }
  function show() {
    results.replaceChildren(usda.busy ? h("p", { class: "muted" }, "Searching…")
      : usda.error ? h("p", { class: "error" }, usda.error)
      : !usda.results ? "" : !usda.results.length ? h("p", {}, "No matches. Try fewer words, or enter the macros yourself.")
      : h("ul", { class: "foods" }, usda.results.map((food) => {
        const portion = food.portions[0];
        const shown = { name: food.name, per: portion ? core.perPortion(food.per100, portion.grams) : food.per100 };
        return foodRow(shown, { detail: [food.brand, portion ? portion.label : "per 100 g, tap for portions"].filter(Boolean).join(" · "), onclick: () => choose(food) });
      })));
  }
  show();
  return h("section", { class: "stack" },
    h("h2", {}, "Chains and groceries"),
    h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); search(input.value); } }, h("div", { style: { flex: "1 1 220px" } }, input), h("button", { class: "btn" }, "Search")),
    h("div", { class: "chips" }, CHAINS.map((name) => chip(name, usda.text === name, (e) => {
      for (const c of e.target.parentNode.children) c.setAttribute("aria-pressed", String(c === e.target));
      search(name);
    }))),
    results,
    h("small", {}, "From USDA FoodData Central. Restaurant entries can be a few years old, so check the chain's own numbers if it matters."));
}

function retailView() {
  const find = h("input", { type: "search", placeholder: "Search my foods", "aria-label": "Search my foods", oninput: show });
  const mine = h("div");
  function show() {
    const text = find.value.trim().toLowerCase();
    const matches = state.foods.filter((f) => f.name.toLowerCase().includes(text))
      .sort((a, b) => (core.proteinRatio(b.per) ?? 0) - (core.proteinRatio(a.per) ?? 0));
    mine.replaceChildren(h("ul", { class: "foods" }, matches.slice(0, 60).map((f) => foodRow(f, { onclick: () => logSheet(f) }))),
      matches.length > 60 ? h("p", { class: "muted" }, `Showing 60 of ${matches.length}. Search to narrow it down.`) : "");
  }
  show();
  return [
    h("h1", {}, "Retail and more"),
    h("section", { class: "stack" }, h("h2", {}, "On campus"), menuSection("retail")),
    usdaSection(),
    h("section", { class: "stack" },
      h("div", { class: "row between" }, h("h2", {}, "My foods"), h("button", { class: "btn", onclick: () => customSheet() }, "Enter macros")),
      state.foods.length ? [find, mine] : h("p", { class: "muted" }, "Food you enter is kept here. You can also import a preset list under You.")),
  ];
}

// --- Progress ---

function lineChart(points) {
  const [w, height] = [600, 190];
  const values = points.map((p) => p.weight);
  const low = Math.min(...values) - 1;
  const high = Math.max(...values) + 1;
  const first = +core.parseDay(points[0].day);
  const span = +core.parseDay(points.at(-1).day) - first || 1;
  const x = (p) => 42 + ((+core.parseDay(p.day) - first) / span) * (w - 60);
  const y = (v) => 12 + (1 - (v - low) / (high - low)) * (height - 42);
  const label = (tx, ty, text, anchor = "start") => svg("text", { x: tx, y: ty, "text-anchor": anchor }, text);
  return svg("svg", { class: "chart", viewBox: `0 0 ${w} ${height}`, role: "img", "aria-label": `Weight from ${values[0]} to ${values.at(-1)} pounds` },
    ...[high - 1, low + 1].flatMap((v) => [svg("line", { x1: 42, x2: w - 18, y1: y(v), y2: y(v), stroke: "var(--c-line)" }), label(0, y(v) + 4, v.toFixed(1))]),
    svg("polyline", { points: points.map((p) => `${x(p)},${y(p.weight)}`).join(" "), fill: "none", stroke: "var(--c-accent-fill)", "stroke-width": 3.5, "stroke-linejoin": "round", "stroke-linecap": "round" }),
    svg("circle", { cx: x(points.at(-1)), cy: y(values.at(-1)), r: 6, fill: "var(--c-accent-fill)" }),
    label(42, height - 4, dayName(points[0].day)), label(w - 18, height - 4, dayName(points.at(-1).day), "end"));
}

function calorieChart() {
  const days = Array.from({ length: 14 }, (_, i) => core.addDays(core.isoDay(), i - 13));
  const eaten = days.map((d) => core.totals(entriesOn(d)).calories);
  const goals = days.map((d) => (state.plan ? core.planForDay(state.plan, d).calories : 0));
  const top = Math.max(...eaten, ...goals, 1) * 1.05;
  const [w, height, base] = [600, 190, 160];
  return svg("svg", { class: "chart", viewBox: `0 0 ${w} ${height}`, role: "img", "aria-label": "Calories for the last 14 days" },
    ...days.flatMap((d, i) => {
      const x = i * (w / 14) + 5;
      const bar = (eaten[i] / top) * 150;
      const goal = base - (goals[i] / top) * 150;
      const tip = svg("title", {}, `${dayName(d)}: ${round(eaten[i])} calories`);
      return [
        svg("rect", { x, y: base - bar, width: 32, height: bar, rx: 7, fill: "var(--c-accent-fill)" }, tip),
        ...(goals[i] ? [svg("line", { x1: x - 3, x2: x + 35, y1: goal, y2: goal, stroke: "var(--c-ink)", "stroke-width": 2.5 })] : []),
        (() => { const t = svg("text", { x: x + 16, y: 180, "text-anchor": "middle" }); t.textContent = core.parseDay(d).getDate(); return t; })(),
      ];
    }));
}

function progressView() {
  const weights = core.weightChanges(state.weights);
  const latest = weights.at(-1);
  const year = new Date().getFullYear();
  const wrapped = core.yearInFood(state.log, year);
  const rank = (pairs, unit) => h("ol", { class: "rank" }, pairs.map(([name, n]) => h("li", {}, h("span", {}, name), `${n} ${unit}${n === 1 ? "" : "s"}`, h("i", { style: { "--w": `${(n / pairs[0][1]) * 100}%` } }))));
  const days = [...new Set([...Object.keys(state.log), ...Object.keys(state.weights)])].sort().reverse().slice(0, 30);
  const byDay = new Map(weights.map((w) => [w.day, w]));
  const pounds = h("input", { type: "number", step: "any", min: 1, max: 2000, required: true, inputmode: "decimal", placeholder: latest ? latest.weight : "lb", "aria-label": "Weight in pounds" });
  const when = h("input", { type: "date", required: true, value: core.isoDay(), max: core.isoDay(), "aria-label": "Day" });
  return [
    h("h1", {}, "Progress"),
    h("div", { class: "two" },
      h("section", { class: "panel" }, h("h2", {}, "Weight"),
        latest && h("p", {}, h("strong", {}, `${latest.weight} lb`), weights.length > 1 ? `, ${Math.abs(latest.net).toFixed(1)} lb ${latest.net >= 0 ? "down" : "up"} since ${dayName(weights[0].day)}` : ""),
        weights.length > 1 && lineChart(weights),
        h("form", { class: "fields", onsubmit: (e) => { e.preventDefault(); state.weights[when.value] = +pounds.value; commit(); render(); toast("Weight saved."); } }, pounds, when, h("button", { class: "btn" }, "Save weight"))),
      h("section", { class: "panel" }, h("h2", {}, "Last 14 days"), calorieChart(), h("small", {}, state.plan ? "Bars are calories eaten. Lines are your target." : "Bars are calories eaten."))),
    h("section", { class: "panel" }, h("h2", {}, `Food Wrapped ${year}, so far`),
      wrapped.days ? [h("p", {}, `${wrapped.items} foods over ${wrapped.days} day${wrapped.days === 1 ? "" : "s"}, and ${round(wrapped.protein)}g of protein.`),
        h("div", { class: "two" }, wrapped.places.length > 0 && h("div", { class: "stack" }, h("h3", {}, "Where you ate most"), rank(wrapped.places, "meal")),
          h("div", { class: "stack" }, h("h3", {}, "What you ate most"), rank(wrapped.foods, "time")))]
        : h("p", { class: "muted" }, "Log some food and your year starts taking shape here.")),
    days.length > 0 && h("section", { class: "panel" }, h("h2", {}, "Day by day"), h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, ["Day", "Weight", "Lost", "Net", "Cal", "Fat", "Carbs", "Fiber", "Protein"].map((t) => h("th", {}, t)))),
      h("tbody", {}, days.map((d) => {
        const w = byDay.get(d);
        const t = state.log[d] && core.totals(state.log[d]);
        return h("tr", {}, h("td", {}, dayName(d)), ["weight", "lost", "net"].map((k) => h("td", {}, w ? w[k].toFixed(1) : "")), core.MACROS.map((m) => h("td", {}, t ? round(t[m]) : "")));
      }))))),
  ].filter(Boolean);
}

// --- You: college, theme, plan, data ---

function swatch({ name, colors: [p, s], note, pic }, pressed, onclick) {
  return h("button", { type: "button", class: "swatch", "aria-pressed": String(pressed), onclick, style: { "--p": p, "--pi": inkOn(p), "--s": s } },
    pic && h("span", { "aria-hidden": true }, pic), name, note && h("small", {}, note));
}

function chooseCollege(id, next) {
  state.college = id;
  state.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "college-night" : "college-day";
  state.feed = "";
  Object.assign(browse, { place: {}, day: {}, meal: null, text: "" });
  commit();
  render();
  next();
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
  h("label", {}, "Main color", h("input", { type: "color", name: "one", value: state.otherCollege?.colors[0] || "#7A1F3D" })),
  h("label", {}, "Second color", h("input", { type: "color", name: "two", value: state.otherCollege?.colors[1] || "#F2C14E" })),
  h("button", { class: "btn" }, "Use this college"));
  openDialog(h("div", { class: "sheet" },
    h("div", {}, h("h2", { id: "dialog-title" }, first ? "Hungry? Pick your college." : "Pick your college"),
      h("p", { class: "muted" }, "You'll get its menus, where they're connected, and its colors.")),
    h("div", { class: "swatches" }, colleges.map((c) => swatch({ name: c.name, colors: c.colors, pic: c.emoji, note: c.provider ? "Live menus" : "Colors only" }, c.id === state.college, () => chooseCollege(c.id, next))),
      swatch({ name: "Somewhere else", colors: ["#57534E", "#D6D3D1"], pic: "🎓", note: "Add yours" }, state.college === "other", () => { other.hidden = false; other.scrollIntoView({ block: "end" }); other.elements.name.focus(); })),
    other,
    h("button", { class: "link", onclick: next }, first ? "Skip for now" : "Cancel")), { wide: true });
}

function planSheet() {
  const plan = state.plan || { weekday: "", weekend: "", protein: "", fiber: 35, fatPercent: 30, carbPercent: 40 };
  const box = (label, name, props = {}) => h("label", {}, label, h("input", { type: "number", min: 1, step: "any", inputmode: "decimal", required: true, name, value: plan[name], ...props }));
  const choose = (label, name, options) => h("label", {}, label, h("select", { name }, options.map(([v, t]) => h("option", { value: v }, t))));
  const error = h("p", { class: "error", role: "alert" });
  const form = h("form", {
    class: "stack", onsubmit: (e) => {
      e.preventDefault();
      const values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, +v]));
      if (values.fatPercent + values.carbPercent > 100) return void (error.textContent = "Fat and carbs add up to more than 100% of calories.");
      state.plan = values;
      commit();
      closeDialog();
      render();
      toast("Targets saved.");
    },
  },
  h("div", { class: "fields" }, box("Weekday calories", "weekday"), box("Weekend calories", "weekend"), box("Protein (g)", "protein")),
  h("div", { class: "fields" }, box("Fiber (g)", "fiber"), box("Fat (% of calories)", "fatPercent", { max: 100 }), box("Carbs (% of calories)", "carbPercent", { max: 100 })),
  error,
  h("div", { class: "row" }, h("button", { class: "btn" }, "Save targets"), h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Not now")));
  const number = (label, name, props) => h("label", {}, label, h("input", { type: "number", name, required: true, min: 1, step: "any", inputmode: "decimal", ...props }));
  const calculator = h("form", {
    class: "stack", onsubmit: (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const t = core.calculateTargets({ ...f, weight: +f.weight, height: +f.feet * 12 + +f.inches, age: +f.age });
      form.elements.weekday.value = Math.round(t.calories);
      form.elements.weekend.value = Math.round(f.rest ? t.maintenance : t.calories);
      form.elements.protein.value = Math.round(t.protein);
      e.target.parentNode.open = false;
      form.elements.weekday.focus();
    },
  },
  h("div", { class: "fields" }, number("Weight (lb)", "weight", { min: 50, max: 1000 }), number("Height (ft)", "feet", { min: 3, max: 8, step: 1 }), number("and inches", "inches", { min: 0, max: 11.9 }), number("Age", "age", { min: 18, max: 110, step: 1 })),
  h("div", { class: "fields" },
    choose("Sex, for the formula", "sex", [["male", "Male"], ["female", "Female"]]),
    choose("Activity", "activity", [["sedentary", "Mostly sitting"], ["light", "Light, 1–3 days a week"], ["moderate", "Moderate, 3–5 days"], ["active", "Active, 6–7 days"], ["very_active", "Very active"]]),
    choose("Goal", "goal", [["maintain", "Maintain"], ["cut", "Lose weight"], ["bulk", "Gain weight"]])),
  h("label", { class: "check" }, h("input", { type: "checkbox", name: "rest" }), "Eat at maintenance on weekends"),
  h("div", {}, h("button", { class: "btn quiet" }, "Fill in my targets")),
  h("small", {}, "An estimate for adults from the Mifflin-St Jeor formula, not medical advice."));
  openDialog(h("div", { class: "sheet" }, h("h2", { id: "dialog-title" }, "Your daily targets"),
    h("details", { open: !state.plan }, h("summary", {}, h("strong", {}, "Work it out for me")), h("div", { style: { height: "12px" } }), calculator), form));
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
      Object.assign(browse, { place: {}, day: {}, meal: null });
      commit();
      closeDialog();
      render();
      toast("Menu connected.");
    },
  },
  h("h2", { id: "dialog-title" }, "Connect a menu"),
  h("p", {}, "Colleges on Nutrislice can be added to the site itself with one entry in colleges.json. For anything else, host a feed and paste its address. ",
    h("a", { href: "https://github.com/SpikemenDan/macro-tracker#connect-another-college", target: "_blank", rel: "noopener" }, "How both work")),
  h("label", {}, "Feed address", url), error,
  h("div", { class: "row" }, h("button", { class: "btn" }, "Connect"),
    state.feed && h("button", { type: "button", class: "btn quiet", onclick: () => { state.feed = ""; commit(); closeDialog(); render(); } }, "Disconnect"),
    h("button", { type: "button", class: "btn quiet", onclick: closeDialog }, "Cancel"))));
}

function youView() {
  const college = currentCollege();
  const setTheme = (id) => { state.theme = id; commit(); render(); };
  const themeSwatch = (t) => swatch({ ...t, note: t.dark ? "Dark" : "Light" }, t.id === state.theme, () => setTheme(t.id));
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
  return [
    h("h1", {}, "You"),
    h("section", { class: "stack" },
      h("h2", {}, "Theme"),
      college ? [h("h3", {}, `${college.name} colors`), h("div", { class: "swatches" }, collegeThemes(college).map(themeSwatch)), h("h3", {}, "More themes")]
        : h("p", {}, h("button", { class: "link", onclick: collegeSheet }, "Pick your college"), " to unlock its colors."),
      h("div", { class: "swatches" }, THEMES.map(themeSwatch)),
      h("h3", {}, "Make your own"), customForm),
    h("div", { class: "two" },
      h("section", { class: "panel" }, h("h2", {}, "College"), h("p", {}, college ? `${college.emoji} ${college.name}` : "Not chosen yet"), state.feed && h("small", {}, `Menus from ${state.feed}`),
        h("div", { class: "row" }, h("button", { class: "btn", onclick: collegeSheet }, college ? "Change" : "Choose"), h("button", { class: "btn quiet", onclick: connectSheet }, "Connect a menu"))),
      h("section", { class: "panel" }, h("h2", {}, "Daily targets"),
        plan ? h("p", {}, `${round(plan.weekday)} calories on weekdays, ${round(plan.weekend)} on weekends. ${round(plan.protein)}g protein, ${round(plan.fiber)}g fiber, ${plan.fatPercent}% fat, ${plan.carbPercent}% carbs.`) : h("p", {}, "Not set yet"),
        h("div", {}, h("button", { class: "btn", onclick: planSheet }, plan ? "Change" : "Set targets"))),
      h("section", { class: "panel" }, h("h2", {}, "Food search key"),
        h("p", {}, "Chain and grocery search shares a key that allows only a few searches an hour. A free one of your own allows 1,000. ", h("a", { href: "https://fdc.nal.usda.gov/api-key-signup", target: "_blank", rel: "noopener" }, "Get a key from USDA")),
        h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); state.usdaKey = e.target.elements[0].value.trim(); commit(); toast("Key saved."); } },
          h("div", { style: { flex: "1 1 180px" } }, h("input", { "aria-label": "USDA key", autocomplete: "off", value: state.usdaKey })), h("button", { class: "btn" }, "Save"))),
      h("section", { class: "panel" }, h("h2", {}, "Your data"),
        h("p", {}, "Everything you log stays in this browser. Nobody else can see it, and it won't appear on your other devices. Download a backup to move it or keep it safe."),
        h("div", { class: "row" },
          h("button", { class: "btn", onclick: () => {
            const { usdaKey, ...rest } = state;
            const link = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(rest, null, 1)], { type: "application/json" })), download: `macro-tracker-${core.isoDay()}.json` });
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          } }, "Download backup"),
          h("button", { class: "btn quiet", onclick: () => backup.click() }, "Restore backup"),
          h("button", { class: "btn quiet", onclick: () => presets.click() }, "Import preset CSV"),
          h("button", { class: "link", onclick: () => confirmErase(replaceState) }, "Erase everything")), backup, presets)),
    h("small", {}, "Not affiliated with any college, restaurant or Nutrislice. Menus and nutrition come from each college and can be wrong, so ask dining staff about allergies."),
  ];
}

function confirmErase(replaceState) {
  openDialog(h("div", { class: "sheet" }, h("h2", { id: "dialog-title" }, "Erase everything?"),
    h("p", {}, "This deletes your food log, weights, targets and saved foods from this browser. It can't be undone unless you have a backup."),
    h("div", { class: "row" }, h("button", { class: "btn", onclick: () => { data.erase(); replaceState(data.load()); closeDialog(); toast("Everything was erased."); } }, "Erase everything"), h("button", { class: "btn quiet", onclick: closeDialog }, "Keep my data"))));
}

// --- Pages ---

const PAGES = {
  today: ["🍽️", "Today", todayView], menu: ["🧑‍🍳", "Menus", menuView], retail: ["🛍️", "Retail", retailView],
  progress: ["📈", "Progress", progressView], you: ["🎨", "You", youView],
};
const route = () => (PAGES[location.hash.slice(1)] ? location.hash.slice(1) : "today");

function render() {
  applyTheme();
  const page = route();
  $("#nav").replaceChildren(h("span", { class: "brand" }, `${currentCollege()?.emoji || "🍽️"} Macro Tracker`),
    ...Object.entries(PAGES).map(([id, [pic, name]]) => h("a", { href: `#${id}`, "aria-current": id === page && "page" }, h("span", { "aria-hidden": true }, pic), name)));
  $("#main").replaceChildren(...PAGES[page][2]().filter(Boolean));
  document.title = `${PAGES[page][1]} · Macro Tracker`;
}

addEventListener("hashchange", () => {
  if (!PAGES[location.hash.slice(1)] && location.hash) return; // the skip link
  if (route() === "today") day = core.isoDay();
  render();
  scrollTo(0, 0);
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
colleges = await data.loadColleges().catch(() => []);
render();
if (!state.college && !state.plan && !Object.keys(state.log).length) collegeSheet({ first: true });
