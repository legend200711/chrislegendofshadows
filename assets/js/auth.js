/* Authentication.
 * Visitors never see a sign-in screen: the first time they post, react or report, the browser is
 * signed in anonymously (an invisible per-browser guest ID) so the database rules can still enforce
 * rate limits, "edit/delete only your own" and bans. Only the Founder signs in with email/password. */
import { auth, authMod, db, ref, onValue, set, update, get, serverTimestamp, onDisconnect } from "./firebase.js";
import { FOUNDER_EMAILS } from "./config.js";
import { store } from "./util.js";

const listeners = new Set();
export const session = { user: null, profile: null, isAdmin: false, banned: false, ready: false };

let profileUnsub = null, banUnsub = null, connUnsub = null;

function emit() { for (const fn of listeners) { try { fn(session); } catch (e) { console.error(e); } } }

/** Subscribe to session changes. Calls immediately once ready. Returns unsubscribe. */
export function onSession(fn) {
  listeners.add(fn);
  if (session.ready) fn(session);
  return () => listeners.delete(fn);
}

export function isFounderUser(user) {
  return !!user && !!user.email && FOUNDER_EMAILS.includes(user.email.toLowerCase());
}

authMod.onAuthStateChanged(auth, async user => {
  profileUnsub?.(); banUnsub?.(); connUnsub?.();
  profileUnsub = banUnsub = connUnsub = null;
  session.user = user;
  session.isAdmin = isFounderUser(user);
  session.profile = null;
  session.banned = false;

  if (user && !user.isAnonymous) {
    await ensureProfile(user).catch(e => console.warn("profile", e));
    profileUnsub = onValue(ref(db, `users/${user.uid}`), s => { session.profile = s.val(); emit(); });
    connUnsub = trackPresence(user.uid);
  }
  if (user) banUnsub = onValue(ref(db, `moderation/bans/${user.uid}`), s => { session.banned = s.exists(); emit(); }, () => {});
  session.ready = true;
  emit();
});

/** Create the public profile on first sign-in (Founder/legacy accounts included). */
async function ensureProfile(user) {
  const r = ref(db, `users/${user.uid}`);
  const snap = await get(r);
  if (snap.exists()) return;
  // Never derive the public name from the email address (that would publish part of it).
  const fallback = isFounderUser(user) ? "Chris" : `Legend ${user.uid.slice(0, 4).toUpperCase()}`;
  const name = (user.displayName || fallback).trim().slice(0, 40) || fallback;
  const prof = { displayName: name, createdAt: Date.now() };
  if (user.photoURL?.startsWith("https://")) prof.photoURL = user.photoURL;
  await set(r, prof);
}

/** Online status: /status/<uid> = online while connected; Firebase flips it to offline on disconnect. */
function trackPresence(uid) {
  const statusRef = ref(db, `status/${uid}`);
  return onValue(ref(db, ".info/connected"), snap => {
    if (snap.val() !== true) return;
    onDisconnect(statusRef).set({ state: "offline", last: serverTimestamp() })
      .then(() => set(statusRef, { state: "online", last: serverTimestamp() }))
      .catch(() => {});
  });
}

export async function signOut() {
  const u = session.user;
  if (u) await set(ref(db, `status/${u.uid}`), { state: "offline", last: serverTimestamp() }).catch(() => {});
  await authMod.signOut(auth);
}

export function signIn(email, password) {
  return authMod.signInWithEmailAndPassword(auth, email.trim(), password);
}

/* ── Guests ── */
const GUEST_NAME = "cls.guestName";
export const guestName = () => String(store.get(GUEST_NAME, "") || "").slice(0, 40);
export const setGuestName = name => store.set(GUEST_NAME, String(name || "").trim().slice(0, 40));
export const isGuest = () => !session.user || session.user.isAnonymous;

/** Make sure this browser has an identity the rules can check (signs in anonymously once, invisibly). */
export async function ensureGuest() {
  if (session.user) return session.user;
  const cred = await authMod.signInAnonymously(auth);
  // wait until the session (incl. ban state listener) reflects the new user
  if (session.user?.uid !== cred.user.uid) await new Promise(res => { const off = onSession(s => { if (s.user?.uid === cred.user.uid) { off(); res(); } }); });
  return cred.user;
}

/** Guest sign-in is refused when Firebase's Anonymous provider is switched off
 *  (newer SDKs report "admin-restricted-operation", older ones "operation-not-allowed"). */
export function guestDisabled(err) {
  return ["auth/admin-restricted-operation", "auth/operation-not-allowed"].includes(err?.code);
}

/** One wording for every failed post / reaction / report, so visitors see the real reason. */
export function postErrorMessage(err, { wait = "Please wait a few seconds between messages." } = {}) {
  console.warn("post failed:", err?.code || "", err?.message || err);
  if (guestDisabled(err)) return "Posting isn't switched on yet — please check back soon.";
  if (/permission[_ ]denied/i.test(`${err?.code || ""} ${err?.message || ""}`)) return wait;
  if (err?.code === "auth/network-request-failed" || !navigator.onLine) return "You seem to be offline. Check your connection and try again.";
  if (err?.code === "auth/too-many-requests") return "Too many attempts from this device. Please wait a minute and try again.";
  return "Couldn't send right now. Please try again in a moment.";
}

const RATE_WINDOW = { chat: 2000, comment: 15000, report: 10000 }; // must match tools/build-rules.mjs

/** Like postErrorMessage, but when the database refused a write it finds out *why*: a refusal looks
 *  the same whether it was the anti-spam limit or out-of-date rules, so read back our own rate-limit
 *  stamp (the current rules allow that read; older rules don't, which tells us they need deploying). */
export async function explainPostError(err, { kind, wait } = {}) {
  const denied = /permission[_ ]denied/i.test(`${err?.code || ""} ${err?.message || ""}`);
  if (!denied || !session.user) return postErrorMessage(err, { wait });
  console.warn("post refused by the database:", err?.message || err);
  try {
    const last = (await get(ref(db, `rateLimits/${session.user.uid}`))).val()?.[kind];
    if (kind && typeof last === "number" && Date.now() - last < RATE_WINDOW[kind] + 5000) return wait || "Please wait a few seconds between messages.";
    if (session.banned) return "You can't post here right now.";
    return "Your message couldn't be posted. Please try again.";
  } catch {
    console.warn("The database rules look out of date — deploy firebase-rules.json (see DEPLOYMENT.md).");
    return "Posting isn't available right now — please check back soon.";
  }
}

/** Client-side check matching the database rules' reserved-name list (the rules are what enforce it). */
export function reservedName(name) {
  const n = String(name || "").toLowerCase().trim();
  return !session.isAdmin && /^(.*chris.*legend.*|.*legend of shadows.*|chris|the founder|founder|admin|administrator|moderator|mod|staff|official)$/.test(n);
}

export function resetPassword(email) {
  return authMod.sendPasswordResetEmail(auth, email.trim());
}

export function sendVerification() {
  return session.user ? authMod.sendEmailVerification(session.user) : Promise.reject(new Error("Not signed in"));
}

export async function updateMyProfile(fields) {
  const u = session.user;
  if (!u) throw new Error("Not signed in");
  const clean = { updatedAt: Date.now() };
  if (fields.displayName != null) clean.displayName = String(fields.displayName).trim().slice(0, 40);
  if (fields.bio != null) clean.bio = String(fields.bio).slice(0, 300);
  if (fields.photoURL !== undefined) clean.photoURL = fields.photoURL || null;
  await update(ref(db, `users/${u.uid}`), clean);
  if (clean.displayName) await authMod.updateProfile(u, { displayName: clean.displayName }).catch(() => {});
}

export function displayName() {
  if (isGuest()) return guestName() || "Shadow";
  return session.profile?.displayName || session.user?.displayName || "Shadow";
}

/** Human-friendly Firebase Auth error messages. */
export function authErrorMessage(err) {
  const code = err?.code || "";
  const map = {
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/wrong-password": "Incorrect email or password.",
    "auth/user-not-found": "Incorrect email or password.",
    "auth/invalid-email": "That email address doesn't look right.",
    "auth/email-already-in-use": "An account with this email already exists. Try signing in.",
    "auth/weak-password": "Password must be at least 8 characters.",
    "auth/too-many-requests": "Too many attempts. Please wait a minute and try again.",
    "auth/network-request-failed": "Network error — check your connection.",
    "auth/popup-closed-by-user": "Sign-in window was closed.",
    "auth/popup-blocked": "Your browser blocked the sign-in window. Allow pop-ups and try again.",
    "auth/operation-not-allowed": "This sign-in method isn't enabled yet. Please use email and password.",
    "auth/unauthorized-domain": "This domain isn't authorised for sign-in yet.",
  };
  return map[code] || "Something went wrong. Please try again.";
}
