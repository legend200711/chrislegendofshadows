/* Authentication + public profile + online status. */
import { auth, authMod, db, ref, onValue, set, update, get, serverTimestamp, onDisconnect } from "./firebase.js";
import { FOUNDER_EMAILS } from "./config.js";

const listeners = new Set();
export const session = { user: null, profile: null, isAdmin: false, banned: false, ready: false };

let profileUnsub = null, banUnsub = null, connUnsub = null;
let pendingName = null; // display name chosen at registration, used when the profile is first created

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
    banUnsub = onValue(ref(db, `moderation/bans/${user.uid}`), s => { session.banned = s.exists(); emit(); }, () => {});
    connUnsub = trackPresence(user.uid);
  }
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
  const name = (pendingName || user.displayName || fallback).trim().slice(0, 40) || fallback;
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

export async function register(name, email, password) {
  const displayName = name.trim().slice(0, 40);
  pendingName = displayName;
  const cred = await authMod.createUserWithEmailAndPassword(auth, email.trim(), password);
  await authMod.updateProfile(cred.user, { displayName }).catch(() => {});
  authMod.sendEmailVerification(cred.user).catch(() => {});
  return cred;
}

export function signInWithGoogle() {
  return authMod.signInWithPopup(auth, new authMod.GoogleAuthProvider());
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
