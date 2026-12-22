// Merging one person's data across devices. No page or network code.
//
// Data is flattened to { "log/2026-12-20/<key>": entry, "weights/2026-12-20": 170, ... }
// so two devices can change different things and both changes survive. Each device
// keeps the last version it agreed with the account (`base`) to tell a deletion
// from something it hasn't seen yet.

const SETTINGS = ["theme", "custom", "college", "otherCollege", "feed", "plan", "body"];

/** Everything that follows the account. `track` and `usdaKey` stay on the device. */
export function flatten(state) {
  const flat = {};
  const put = (key, value) => {
    let free = key;
    for (let n = 2; Object.hasOwn(flat, free); n++) free = `${key}#${n}`;
    flat[free] = value;
  };
  for (const key of SETTINGS) if (state[key]) put(`settings/${key}`, state[key]);
  for (const [meal, days] of Object.entries(state.meals)) put(`meals/${meal}`, days);
  for (const [day, pounds] of Object.entries(state.weights)) put(`weights/${day}`, pounds);
  for (const [day, entries] of Object.entries(state.log)) for (const e of entries) put(`log/${day}/${e.key}`, e);
  for (const food of state.foods) put(`foods/${food.id}`, food);
  for (const pin of state.pins) put(`pins/${pin.key}`, pin);
  for (const visit of state.visits) put(`visits/${visit.at.slice(0, 4)}/${visit.key}`, visit);
  return flat;
}

/** The reverse. Pass the result through `clean` before using it. */
export function unflatten(flat) {
  const out = { meals: {}, weights: {}, log: {}, foods: [], pins: [], visits: [] };
  for (const [key, value] of Object.entries(flat)) {
    const [kind, name] = key.split("/");
    if (kind === "settings") out[name] = value;
    else if (kind === "meals" || kind === "weights") out[kind][name] = value;
    else if (kind === "log") (out.log[name] ??= []).push(value);
    else if (["foods", "pins", "visits"].includes(kind)) out[kind].push(value);
  }
  return out;
}

const canon = (value) => JSON.stringify(value, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
export const same = (a, b) => a === b || canon(a) === canon(b);

/**
 * Combine two versions that both came from `base`. If both changed the same
 * thing, `local` wins, except that an edit beats a deletion. With no base
 * (a device's first sync) nothing counts as deleted, and `remote` wins.
 */
export function merge(base, local, remote) {
  const out = {};
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const [l, r, b] = [local[key], remote[key], base?.[key]];
    const kept = !base ? r ?? l : same(l, b) ? r : same(r, b) ? l : l ?? r;
    if (kept !== undefined) out[key] = kept;
  }
  return out;
}

/** Which stored document an item belongs in, so each stays well under Firestore's 1 MB. */
function partOf(key) {
  const [kind, name] = key.split("/");
  if (kind === "log") return `log-${name.slice(0, 7)}`;
  if (kind === "visits") return `visits-${name}`;
  if (kind === "foods") return `foods-${[...name].reduce((sum, c) => sum + c.codePointAt(0), 0) % 8}`;
  return "main";
}
function split(flat) {
  const parts = {};
  for (const [key, value] of Object.entries(flat)) (parts[partOf(key)] ??= {})[key] = value;
  return parts;
}

/**
 * One sync. `transact(work)` runs `work(get, set)` as a transaction, where get and
 * set take a part's name, or "" for the index of revisions. Only parts that changed
 * are read or written. Returns the new base.
 */
export function exchange(transact, uid, local, base) {
  return transact(async (get, set) => {
    const index = await get("");
    if (base && !index) throw Object.assign(new Error("This account was deleted."), { code: "gone" });
    const revs = { ...index?.revs };
    const before = split(base?.flat || {});
    const remote = Object.fromEntries(await Promise.all(Object.keys(revs).map(async (name) =>
      [name, base?.revs[name] === revs[name] ? before[name] || {} : JSON.parse((await get(name))?.data || "{}")])));
    const flat = merge(base?.flat, local, Object.assign({}, ...Object.values(remote)));
    const wanted = split(flat);
    let changed = !index;
    for (const name of new Set([...Object.keys(wanted), ...Object.keys(remote)])) {
      if (same(wanted[name] || {}, remote[name] || {})) continue;
      set(name, { data: JSON.stringify(wanted[name] || {}) });
      revs[name] = crypto.randomUUID().slice(0, 8);
      changed = true;
    }
    if (changed) set("", { revs });
    return { uid, revs, flat };
  });
}
