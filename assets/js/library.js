/* Music catalogue: Firebase /music (metadata) → R2 URLs (audio).
 * Cached in localStorage so the library renders instantly and survives brief offline periods.
 * Data schema (unchanged from the original site, extra fields optional):
 *   { id, title, artist, album, src, art, type, duration, added, r2Key, fileSize, order?, year?, genre?, featured? }
 */
import { db, ref, onValue } from "./firebase.js";
import { store, safeUrl } from "./util.js";
import { ARTIST, DEFAULT_ART } from "./config.js";

const CACHE_KEY = "cls.libraryCache.v2";
const listeners = new Set();
export const library = { tracks: normalize(store.get(CACHE_KEY, null) || {}), loaded: false, error: null };

function normalize(data) {
  return Object.entries(data || {})
    .map(([key, t]) => ({
      key,
      id: key,
      title: String(t.title || "Untitled"),
      artist: String(t.artist || ARTIST),
      album: String(t.album || ""),
      genre: String(t.genre || ""),
      year: t.year ? String(t.year) : "",
      src: safeUrl(t.src),
      art: safeUrl(t.art) || DEFAULT_ART,
      hasArt: !!safeUrl(t.art),
      duration: Number(t.duration) || 0,
      added: String(t.added || ""),
      order: Number.isFinite(Number(t.order)) ? Number(t.order) : null,
      featured: !!t.featured,
      raw: t,
    }))
    .filter(t => t.src)
    .sort(defaultSort);
}

export function defaultSort(a, b) {
  if (a.order != null || b.order != null) return (a.order ?? 1e9) - (b.order ?? 1e9);
  return b.added.localeCompare(a.added); // newest first
}

onValue(ref(db, "music"), snap => {
  const data = snap.val() || {};
  store.set(CACHE_KEY, data);
  library.tracks = normalize(data);
  library.loaded = true;
  library.error = null;
  emit();
}, err => {
  console.warn("library load failed", err);
  library.error = err;
  library.loaded = true;
  emit();
});

function emit() { for (const fn of listeners) fn(library); }

export function onLibrary(fn) {
  listeners.add(fn);
  fn(library);
  return () => listeners.delete(fn);
}

export function getTrack(key) { return library.tracks.find(t => t.key === key) || null; }

export function searchTracks(tracks, q) {
  q = q.trim().toLowerCase();
  if (!q) return tracks;
  return tracks.filter(t => [t.title, t.artist, t.album, t.genre, t.year].some(f => f.toLowerCase().includes(q)));
}
