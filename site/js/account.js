// Signing in, and keeping this browser matched with the account.
// Firebase loads only if someone has signed in here, or opens the You page.
import * as data from "./data.js";
import { CONFIG } from "./firebase.js";
import { exchange, flatten, merge, same, unflatten } from "./sync.js";

const SDK = "https://www.gstatic.com/firebasejs/13.5.1/firebase-";
const HERE = "macro-tracker-signed-in";

export const available = !!CONFIG;
/** status: out, syncing, synced, error, or other (this browser holds someone else's log). */
export const account = { user: null, status: "out", error: "", at: null };

let firebase = null;
let loading = null;
let running = null;
let again = false;
let timer;
let onstatus = () => {};
let onstate = () => {};

/** Whether someone is signed in here, known before Firebase loads. */
export const remembered = () => available && !!localStorage.getItem(HERE);

/** Start up. `onstatus` runs when `account` changes, `onstate(next)` when synced data arrives. */
export function start(handlers) {
  ({ onstatus, onstate } = handlers);
  if (!available) return;
  if (remembered()) prepare().catch(() => update({ status: "error", error: "Couldn't reach your account." }));
  addEventListener("online", () => sync());
  document.addEventListener("visibilitychange", () => sync());
}

function update(changes) {
  Object.assign(account, changes);
  onstatus();
}

/** Load Firebase. Do this before the sign-in button is pressed, or its window may be blocked. */
export function prepare() {
  loading ??= (async () => {
    const [app, auth, store] = await Promise.all(["app", "auth", "firestore-lite"].map((name) => import(`${SDK}${name}.js`)));
    const project = app.initializeApp(CONFIG);
    firebase = { auth, store, session: auth.getAuth(project), db: store.getFirestore(project) };
    if (CONFIG.emulator) {
      auth.connectAuthEmulator(firebase.session, "http://127.0.0.1:9099", { disableWarnings: true });
      store.connectFirestoreEmulator(firebase.db, "127.0.0.1", 8080);
    }
    auth.onAuthStateChanged(firebase.session, (user) => {
      if (user) localStorage.setItem(HERE, "1");
      else localStorage.removeItem(HERE);
      update({ user: user && { uid: user.uid, name: user.displayName || "", email: user.email || "" }, status: user ? "syncing" : "out", error: "", at: null });
      if (user) sync();
    });
    await firebase.session.authStateReady();
  })();
  loading.catch(() => (loading = null));
  return loading;
}

function explain(error) {
  return {
    "auth/popup-blocked": "Your browser blocked the sign-in window. Allow pop-ups for this site, then try again.",
    "auth/network-request-failed": "Couldn't reach Google. Check your connection.",
    "auth/unauthorized-domain": "This address isn't allowed to sign in yet. Add it in Firebase under Authentication > Settings > Authorized domains.",
    "auth/user-mismatch": "That's a different Google account.",
    "permission-denied": "Your account refused the sync.",
    "resource-exhausted": "Syncing is over its free limit for today. Your log is safe here and will sync later.",
  }[error.code] || "Couldn't reach your account. Your log is safe here and will sync later.";
}
const cancelled = (error) => ["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(error.code);

function google() {
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}
/** Returns an error message, or "" if signed in or cancelled. */
export async function signIn() {
  try {
    if (!firebase) await prepare();
    await firebase.auth.signInWithPopup(firebase.session, google());
    return "";
  } catch (error) {
    return cancelled(error) ? "" : explain(error);
  }
}

const place = (uid, name) => (name ? firebase.store.doc(firebase.db, "users", uid, "parts", name) : firebase.store.doc(firebase.db, "users", uid));
const transact = (uid) => (work) => firebase.store.runTransaction(firebase.db, (tx) => work(
  async (name) => (await tx.get(place(uid, name))).data(),
  (name, value) => tx.set(place(uid, name), value),
));

/** Sync now. Safe to call at any time; overlapping calls join up. */
export function sync() {
  clearTimeout(timer);
  if (!account.user || !firebase || account.status === "other") return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  const work = () => syncOnce(account.user.uid);
  // Two tabs share one saved copy, so they take turns.
  running = (navigator.locks ? navigator.locks.request("macro-tracker-sync", work) : work()).catch(async (error) => {
    if (error.code === "gone") {
      data.setBase(null);
      await firebase.session.signOut();
    } else update({ status: "error", error: explain(error) });
  }).finally(() => {
    running = null;
    if (again && account.status === "synced") {
      again = false;
      return sync();
    }
    again = false;
  });
  return running;
}

async function syncOnce(uid) {
  if (account.user?.uid !== uid) return;
  // Read what's saved, not the page's copy, so another tab's changes aren't taken for deletions.
  const local = flatten(data.load());
  const base = data.getBase();
  if (base && base.uid !== uid) return update({ status: "other" });
  update({ status: "syncing", error: "" });
  const agreed = await exchange(transact(uid), uid, local, base);
  if (account.user?.uid !== uid) return;
  // Something may have been logged while that ran.
  const now = data.load();
  const flat = merge(local, flatten(now), agreed.flat);
  const next = data.clean({ ...unflatten(flat), track: now.track, usdaKey: now.usdaKey });
  data.save(next);
  data.setBase(agreed);
  if (!same(flat, agreed.flat)) again = true;
  update({ status: "synced", at: new Date() });
  if (!same(flat, flatten(now))) onstate(next);
}

/** Something was saved. Sync once things settle. */
export function changed() {
  if (!account.user) return;
  clearTimeout(timer);
  timer = setTimeout(sync, 2500);
}

/** Settle whose log this is, after signing in where another account was used. */
export function adopt({ keep }) {
  if (!keep) {
    data.erase();
    onstate(data.load());
  }
  data.setBase(null);
  update({ status: "syncing" });
  return sync();
}

/** Returns an error message, or "". With `clear`, this browser's copy goes too, once it's safely in the account. */
export async function signOut({ clear = false } = {}) {
  if (clear) {
    await sync();
    if (account.status !== "synced") return "Your latest changes haven't reached your account yet, so nothing was cleared. Try again when you're online.";
  }
  await firebase.session.signOut();
  if (clear) {
    data.erase();
    data.setBase(null);
    onstate(data.load());
  }
  return "";
}

/** Delete the account and everything stored with it. This browser keeps its copy. Returns an error message, or "". */
export async function remove() {
  try {
    const user = firebase.session.currentUser;
    await firebase.auth.reauthenticateWithPopup(user, google()); // Google requires a fresh sign-in for this
    await running;
    account.status = "other"; // no more syncs
    await firebase.store.runTransaction(firebase.db, async (tx) => {
      const index = (await tx.get(place(user.uid, ""))).data();
      for (const name of Object.keys(index?.revs || {})) tx.delete(place(user.uid, name));
      tx.delete(place(user.uid, ""));
    });
    data.setBase(null);
    await firebase.auth.deleteUser(user);
    return "";
  } catch (error) {
    if (account.user) update({ status: "error", error: "" });
    return cancelled(error) ? "" : `Your account wasn't fully deleted. ${explain(error)}`;
  }
}
