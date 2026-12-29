/* Global audio engine + persistent mini player.
 * The <audio> element lives outside <main>, and app.js swaps pages without reloading,
 * so playback continues seamlessly while visitors browse. State (queue, position, volume,
 * shuffle/repeat) is persisted so a full reload restores where the listener left off. */
import { library, onLibrary, getTrack } from "./library.js";
import { recordPlay, isFavorite, toggleFavorite, onUserlib } from "./userlib.js";
import { icon, fmtTime, store, toast, safeUrl } from "./util.js";
import { DEFAULT_ART, ARTIST } from "./config.js";

const STATE_KEY = "cls.player.v2";
const audio = new Audio();
audio.preload = "metadata";
audio.id = "audioEngine";

const saved = store.get(STATE_KEY, {});
export const player = {
  queue: Array.isArray(saved.queue) ? saved.queue : [], // track keys in play order
  original: Array.isArray(saved.original) ? saved.original : [], // order before shuffle
  index: Number.isInteger(saved.index) ? saved.index : -1,
  shuffle: !!saved.shuffle,
  repeat: ["off", "all", "one"].includes(saved.repeat) ? saved.repeat : "off",
  volume: typeof saved.volume === "number" ? saved.volume : 0.85,
  muted: !!saved.muted,
  context: saved.context || "",
  snapshot: saved.snapshot || null, // metadata of current track (for restore before library loads)
  status: "idle", // idle | loading | playing | paused | error
  error: null,
};
audio.volume = player.volume;
audio.muted = player.muted;

const listeners = new Set();
export function onPlayer(fn) { listeners.add(fn); fn(player); return () => listeners.delete(fn); }
function emit() { for (const fn of listeners) fn(player); }

let saveTimer = null;
function persist(now = false) {
  clearTimeout(saveTimer);
  const write = () => store.set(STATE_KEY, {
    queue: player.queue.slice(0, 1000), original: player.original.slice(0, 1000), index: player.index,
    shuffle: player.shuffle, repeat: player.repeat, volume: player.volume, muted: player.muted,
    context: player.context, snapshot: player.snapshot, position: audio.currentTime || 0,
  });
  if (now) write(); else saveTimer = setTimeout(write, 250);
}
// Never lose state when the tab closes / app is backgrounded.
addEventListener("pagehide", () => persist(true));
document.addEventListener("visibilitychange", () => { if (document.hidden) persist(true); });

export function currentTrack() {
  const key = player.queue[player.index];
  if (!key) return null;
  return getTrack(key) || (player.snapshot?.key === key ? player.snapshot : null);
}
export const audioElement = audio;

function shuffled(arr, keepFirst) {
  const a = arr.filter(k => k !== keepFirst);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return keepFirst ? [keepFirst, ...a] : a;
}

let consecutiveErrors = 0;
let pendingSeek = null;

function load(index, autoplay) {
  const key = player.queue[index];
  const t = key && (getTrack(key) || (player.snapshot?.key === key ? player.snapshot : null));
  if (!t) { player.status = "idle"; emit(); return; }
  player.index = index;
  player.snapshot = { key: t.key, title: t.title, artist: t.artist, album: t.album, art: t.art, src: t.src, duration: t.duration };
  player.error = null;
  player.status = autoplay ? "loading" : "paused";
  audio.src = t.src;
  audio.load();
  updateMediaSession(t);
  if (autoplay) {
    audio.play().catch(err => {
      if (err.name === "NotAllowedError") { player.status = "paused"; emit(); }
      else if (err.name !== "AbortError") console.warn(err);
    });
    recordPlay(t.key);
  }
  persist();
  emit();
}

/** Start playing a list of track keys from a given position. */
export function playQueue(keys, startIndex = 0, context = "") {
  keys = keys.filter(Boolean);
  if (!keys.length) return;
  startIndex = Math.max(0, Math.min(startIndex, keys.length - 1));
  player.original = keys.slice();
  player.context = context;
  if (player.shuffle) { player.queue = shuffled(keys, keys[startIndex]); load(0, true); }
  else { player.queue = keys.slice(); load(startIndex, true); }
}

/** Play one track; if keys given, queue the whole list around it. */
export function playTrack(key, keys = null, context = "") {
  const list = keys && keys.includes(key) ? keys : [key];
  if (player.queue[player.index] === key && audio.src) { toggle(); return; }
  playQueue(list, list.indexOf(key), context);
}

export function toggle() {
  if (player.index < 0 || !audio.src) {
    if (player.queue.length) return load(Math.max(0, player.index), true);
    const all = library.tracks.map(t => t.key);
    if (all.length) playQueue(all, 0, "library");
    return;
  }
  if (audio.paused) audio.play().catch(e => { if (e.name !== "AbortError") showError(); });
  else audio.pause();
}
export function pause() { audio.pause(); }

export function next(auto = false) {
  if (!player.queue.length) return;
  if (auto && player.repeat === "one") { audio.currentTime = 0; audio.play().catch(() => {}); return; }
  let i = player.index + 1;
  if (i >= player.queue.length) {
    if (player.repeat === "all" || !auto) {
      if (player.shuffle) player.queue = shuffled(player.original, null);
      i = 0;
    } else { audio.pause(); audio.currentTime = 0; player.status = "paused"; emit(); return; }
  }
  load(i, true);
}

export function prev() {
  if (!player.queue.length) return;
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  load((player.index - 1 + player.queue.length) % player.queue.length, true);
}

export function seek(sec) { if (isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(sec, audio.duration)); }
export function setVolume(v) {
  player.volume = Math.max(0, Math.min(1, v)); audio.volume = player.volume;
  if (player.volume > 0 && audio.muted) { audio.muted = player.muted = false; }
  persist(); emit();
}
export function toggleMute() { audio.muted = player.muted = !player.muted; persist(); emit(); }

export function toggleShuffle() {
  player.shuffle = !player.shuffle;
  const cur = player.queue[player.index];
  if (player.shuffle) { player.original = player.queue.slice(); player.queue = shuffled(player.queue, cur); player.index = cur ? 0 : -1; }
  else if (player.original.length) { player.queue = player.original.slice(); player.index = Math.max(0, player.queue.indexOf(cur)); }
  persist(); emit();
}
export function cycleRepeat() {
  player.repeat = { off: "all", all: "one", one: "off" }[player.repeat];
  persist(); emit();
}

export function addToQueue(key, playNext = false) {
  if (!player.queue.length) { playQueue([key], 0, "queue"); return; }
  const at = playNext ? player.index + 1 : player.queue.length;
  player.queue.splice(at, 0, key);
  player.original.push(key);
  persist(); emit();
  toast(playNext ? "Playing next" : "Added to queue", "success", 1800);
}
export function removeFromQueue(i) {
  if (i === player.index || i < 0 || i >= player.queue.length) return;
  const [key] = player.queue.splice(i, 1);
  const oi = player.original.indexOf(key); if (oi >= 0) player.original.splice(oi, 1);
  if (i < player.index) player.index--;
  persist(); emit();
}
export function jumpTo(i) { if (i >= 0 && i < player.queue.length) load(i, true); }

function showError() {
  player.status = "error";
  player.error = "This track couldn't be played.";
  emit();
}

/* ── Audio events ── */
audio.addEventListener("playing", () => { player.status = "playing"; consecutiveErrors = 0; emit(); });
audio.addEventListener("pause", () => { if (player.status !== "error") player.status = "paused"; persist(); emit(); });
audio.addEventListener("waiting", () => { if (!audio.paused) { player.status = "loading"; emit(); } });
audio.addEventListener("ended", () => next(true));
audio.addEventListener("loadedmetadata", () => {
  if (pendingSeek != null) { try { audio.currentTime = Math.min(pendingSeek, audio.duration - 1); } catch { /* ignore */ } pendingSeek = null; }
  emit();
});
audio.addEventListener("timeupdate", () => { persist(); tick(); });
audio.addEventListener("error", () => {
  if (!audio.src || audio.src === location.href) return;
  consecutiveErrors++;
  showError();
  const t = currentTrack();
  toast(`Couldn't play “${t?.title || "track"}”${consecutiveErrors < player.queue.length ? " — skipping" : ""}`, "error");
  if (consecutiveErrors < Math.min(player.queue.length, 5)) setTimeout(() => next(false), 1200);
});

/* ── Media Session (lock screen / headset / car controls) ── */
function updateMediaSession(t) {
  if (!("mediaSession" in navigator)) return;
  const art = new URL(safeUrl(t.art, DEFAULT_ART), location.href).href;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title, artist: t.artist || ARTIST, album: t.album || ARTIST,
    artwork: [{ src: art, sizes: "512x512" }],
  });
}
if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch { /* unsupported */ } };
  set("play", () => toggle());
  set("pause", () => pause());
  set("previoustrack", () => prev());
  set("nexttrack", () => next());
  set("seekto", d => seek(d.seekTime));
  set("seekbackward", d => seek(audio.currentTime - (d.seekOffset || 10)));
  set("seekforward", d => seek(audio.currentTime + (d.seekOffset || 10)));
}

/* ── Restore previous session (paused, at saved position) ── */
if (player.index >= 0 && player.queue[player.index] && player.snapshot) {
  pendingSeek = saved.position || 0;
  load(player.index, false);
}
// When the catalogue arrives, refresh metadata (titles/art may have been edited by the Founder).
onLibrary(() => { const t = currentTrack(); if (t) { updateMediaSession(t); emit(); } });

/* ═══════════════════ Mini player UI ═══════════════════ */
const ticks = new Set();
/** Register a per-timeupdate renderer (used by the big player on the Music page). */
export function onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); }
function tick() { for (const fn of ticks) fn(audio); }

export function mountMiniPlayer(root) {
  root.className = "mini-player glass";
  root.setAttribute("aria-label", "Music player");
  root.innerHTML = `
    <div class="mp-progress" aria-hidden="true"><span class="mp-progress-fill"></span></div>
    <a class="mp-track" href="music.html#player" aria-label="Open full player">
      <img class="mp-art" alt="" width="48" height="48" src="${DEFAULT_ART}">
      <span class="mp-meta"><span class="mp-title">Nothing playing</span><span class="mp-artist">${ARTIST}</span></span>
    </a>
    <div class="mp-controls">
      <button class="icon-btn mp-fav" aria-label="Add to favorites">${icon("heart")}</button>
      <button class="icon-btn mp-prev" aria-label="Previous track">${icon("prev")}</button>
      <button class="icon-btn mp-play play-btn" aria-label="Play">${icon("play")}</button>
      <button class="icon-btn mp-next" aria-label="Next track">${icon("next")}</button>
    </div>
    <div class="mp-extra">
      <span class="mp-time">0:00 / 0:00</span>
      <button class="icon-btn mp-shuffle" aria-label="Shuffle" aria-pressed="false">${icon("shuffle")}</button>
      <button class="icon-btn mp-repeat" aria-label="Repeat: off">${icon("repeat")}</button>
      <button class="icon-btn mp-mute" aria-label="Mute">${icon("volume")}</button>
      <input class="mp-vol range" type="range" min="0" max="100" aria-label="Volume">
    </div>`;
  const q = s => root.querySelector(s);
  q(".mp-play").onclick = toggle;
  q(".mp-prev").onclick = prev;
  q(".mp-next").onclick = () => next();
  q(".mp-shuffle").onclick = toggleShuffle;
  q(".mp-repeat").onclick = cycleRepeat;
  q(".mp-mute").onclick = toggleMute;
  q(".mp-vol").oninput = e => setVolume(e.target.value / 100);
  q(".mp-fav").onclick = () => { const t = currentTrack(); if (t) toggleFavorite(t.key); };
  root.querySelector(".mp-progress").onclick = e => {
    const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * audio.duration);
  };

  const render = () => {
    const t = currentTrack();
    document.body.classList.toggle("has-player", !!t);
    root.hidden = !t;
    if (!t) return;
    q(".mp-title").textContent = t.title;
    q(".mp-artist").textContent = t.artist || ARTIST;
    const art = safeUrl(t.art, DEFAULT_ART);
    if (q(".mp-art").getAttribute("src") !== art) q(".mp-art").src = art;
    const playing = player.status === "playing" || player.status === "loading";
    q(".mp-play").innerHTML = icon(playing ? "pause" : "play");
    q(".mp-play").setAttribute("aria-label", playing ? "Pause" : "Play");
    q(".mp-play").classList.toggle("is-loading", player.status === "loading");
    root.classList.toggle("is-playing", player.status === "playing");
    q(".mp-shuffle").setAttribute("aria-pressed", player.shuffle);
    q(".mp-shuffle").classList.toggle("on", player.shuffle);
    q(".mp-repeat").innerHTML = icon(player.repeat === "one" ? "repeat1" : "repeat");
    q(".mp-repeat").classList.toggle("on", player.repeat !== "off");
    q(".mp-repeat").setAttribute("aria-label", `Repeat: ${player.repeat}`);
    q(".mp-mute").innerHTML = icon(player.muted || player.volume === 0 ? "mute" : "volume");
    q(".mp-vol").value = player.muted ? 0 : Math.round(player.volume * 100);
    const fav = isFavorite(t.key);
    q(".mp-fav").innerHTML = icon(fav ? "heartFill" : "heart");
    q(".mp-fav").classList.toggle("on", fav);
    q(".mp-fav").setAttribute("aria-label", fav ? "Remove from favorites" : "Add to favorites");
    renderTime();
  };
  const renderTime = () => {
    const d = audio.duration || currentTrack()?.duration || 0;
    q(".mp-progress-fill").style.transform = `scaleX(${d ? audio.currentTime / d : 0})`;
    q(".mp-time").textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(d)}`;
  };
  onPlayer(render);
  onUserlib(render);
  onTick(renderTime);
}

/* Global keyboard shortcuts (ignored while typing). */
document.addEventListener("keydown", e => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  if (!currentTrack()) return;
  if (e.code === "Space") { e.preventDefault(); toggle(); }
  else if (e.key === "ArrowRight" && e.shiftKey) next();
  else if (e.key === "ArrowLeft" && e.shiftKey) prev();
  else if (e.key.toLowerCase() === "m") toggleMute();
});

