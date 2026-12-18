/* Per-listener music data: favorites, recently played, playlists.
 * Guests: stored in localStorage. Signed-in: stored privately in Firebase /userData/<uid>
 * (guest data is merged into the account on first sign-in, then cleared locally). */
import { db, ref, onValue, set, update, remove } from "./firebase.js";
import { onSession } from "./auth.js";
import { store, uid as makeId } from "./util.js";

const LOCAL_KEY = "cls.userlib.v1";
const RECENT_MAX = 30;
const listeners = new Set();

export const userlib = { favorites: {}, recent: {}, playlists: {}, remote: false };
let currentUid = null, unsub = null;

function loadLocal() {
  const d = store.get(LOCAL_KEY, {});
  userlib.favorites = d.favorites || {};
  userlib.recent = d.recent || {};
  userlib.playlists = d.playlists || {};
  userlib.remote = false;
}
function saveLocal() {
  if (!currentUid) store.set(LOCAL_KEY, { favorites: userlib.favorites, recent: userlib.recent, playlists: userlib.playlists });
}
function emit() { for (const fn of listeners) fn(userlib); }

loadLocal();

onSession(async s => {
  const nextUid = s.user && !s.user.isAnonymous ? s.user.uid : null;
  if (nextUid === currentUid) return;
  unsub?.(); unsub = null;
  currentUid = nextUid;
  if (!currentUid) { loadLocal(); emit(); return; }

  // Merge guest data into the account once.
  const local = store.get(LOCAL_KEY, {});
  const patch = {};
  for (const [k, v] of Object.entries(local.favorites || {})) patch[`favorites/${k}`] = v;
  for (const [k, v] of Object.entries(local.recent || {})) patch[`recent/${k}`] = v;
  for (const [k, v] of Object.entries(local.playlists || {})) patch[`playlists/${k}`] = v;
  if (Object.keys(patch).length) {
    try { await update(ref(db, `userData/${currentUid}`), patch); store.del(LOCAL_KEY); }
    catch (e) { console.warn("merge guest library failed", e); }
  }
  unsub = onValue(ref(db, `userData/${currentUid}`), snap => {
    const d = snap.val() || {};
    userlib.favorites = d.favorites || {};
    userlib.recent = d.recent || {};
    userlib.playlists = d.playlists || {};
    userlib.remote = true;
    emit();
  }, err => console.warn("userData", err));
});

export function onUserlib(fn) { listeners.add(fn); fn(userlib); return () => listeners.delete(fn); }

async function write(path, value) {
  if (currentUid) {
    const r = ref(db, `userData/${currentUid}/${path}`);
    return value === null ? remove(r) : set(r, value);
  }
  // local: apply to in-memory object
  const parts = path.split("/");
  let obj = userlib;
  for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]] ??= {};
  if (value === null) delete obj[parts.at(-1)]; else obj[parts.at(-1)] = value;
  saveLocal();
  emit();
}

export const isFavorite = key => !!userlib.favorites[key];
export function toggleFavorite(key) { return write(`favorites/${key}`, isFavorite(key) ? null : Date.now()); }

export function recordPlay(key) {
  write(`recent/${key}`, Date.now());
  const entries = Object.entries(userlib.recent).sort((a, b) => b[1] - a[1]);
  for (const [k] of entries.slice(RECENT_MAX)) write(`recent/${k}`, null);
}
export function recentKeys() { return Object.entries(userlib.recent).sort((a, b) => b[1] - a[1]).map(([k]) => k); }
export function clearRecent() { return currentUid ? remove(ref(db, `userData/${currentUid}/recent`)) : (userlib.recent = {}, saveLocal(), emit()); }

export function playlistList() {
  return Object.entries(userlib.playlists).map(([id, p]) => ({ id, ...p, tracks: Object.values(p.tracks || {}) }))
    .sort((a, b) => (b.updated || b.created) - (a.updated || a.created));
}
export async function createPlaylist(name, tracks = []) {
  const id = makeId();
  await write(`playlists/${id}`, { name: name.trim().slice(0, 60), created: Date.now(), updated: Date.now(), tracks });
  return id;
}
export async function renamePlaylist(id, name) {
  const p = userlib.playlists[id]; if (!p) return;
  await write(`playlists/${id}`, { ...p, name: name.trim().slice(0, 60), updated: Date.now() });
}
export async function setPlaylistTracks(id, tracks) {
  const p = userlib.playlists[id]; if (!p) return;
  await write(`playlists/${id}`, { ...p, tracks: tracks.slice(0, 500), updated: Date.now() });
}
export async function addToPlaylist(id, key) {
  const p = userlib.playlists[id]; if (!p) return false;
  const tracks = Object.values(p.tracks || {});
  if (tracks.includes(key)) return false;
  await setPlaylistTracks(id, [...tracks, key]);
  return true;
}
export function deletePlaylist(id) { return write(`playlists/${id}`, null); }
