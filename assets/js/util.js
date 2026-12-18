/* Small shared helpers. No dependencies. */

/** Create an element: h("div", { class: "x", onclick: fn }, child, "text") — children are text-safe. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v; // only ever used with trusted, static markup
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Only allow http(s), relative and blob URLs — blocks javascript:/data: injection from stored data. */
export function safeUrl(u, fallback = "") {
  if (typeof u !== "string" || !u.trim()) return fallback;
  try {
    const url = new URL(u, location.href);
    if (["https:", "http:", "blob:"].includes(url.protocol)) return url.href;
  } catch { /* fallthrough */ }
  return fallback;
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function timeAgo(ts) {
  if (!ts) return "";
  const d = (Date.now() - ts) / 1000;
  if (d < 45) return "just now";
  if (d < 3600) return `${Math.round(d / 60)}m ago`;
  if (d < 86400) return `${Math.round(d / 3600)}h ago`;
  if (d < 86400 * 7) return `${Math.round(d / 86400)}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function filenameToTitle(name) {
  return String(name).replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").replace(/\s{2,}/g, " ").trim()
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function fmtSize(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

export function debounce(fn, ms = 200) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

/* ── Local storage (JSON, failure-tolerant: private mode / quota) ── */
export const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ } },
  del(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

/* ── Toasts ── */
export function toast(msg, type = "info", ms = 3200) {
  let wrap = document.getElementById("toasts");
  if (!wrap) { wrap = h("div", { id: "toasts", class: "toasts", role: "status", "aria-live": "polite" }); document.body.append(wrap); }
  const t = h("div", { class: `toast toast-${type}` }, msg);
  wrap.append(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 400); }, ms);
}

/* ── Modal dialog (promise-based confirm / prompt) ── */
export function dialog({ title, message = "", input = null, okText = "OK", cancelText = "Cancel", danger = false }) {
  return new Promise(resolve => {
    const field = input ? h(input.multiline ? "textarea" : "input", {
      class: "field", value: input.value || "", placeholder: input.placeholder || "", maxlength: input.maxlength || 200,
      "aria-label": input.label || title,
    }) : null;
    if (field && input.multiline) field.value = input.value || "";
    const close = val => { dlg.close(); dlg.remove(); resolve(val); };
    const dlg = h("dialog", { class: "modal glass" },
      h("form", { method: "dialog", class: "modal-body", onsubmit: e => { e.preventDefault(); close(field ? field.value : true); } },
        h("h3", { class: "modal-title" }, title),
        message ? h("p", { class: "muted" }, message) : null,
        field,
        h("div", { class: "row end gap" },
          cancelText ? h("button", { type: "button", class: "btn btn-ghost", onclick: () => close(input ? null : false) }, cancelText) : null,
          h("button", { type: "submit", class: `btn ${danger ? "btn-danger" : "btn-primary"}` }, okText))));
    dlg.addEventListener("cancel", e => { e.preventDefault(); close(input ? null : false); });
    document.body.append(dlg);
    dlg.showModal();
    (field || dlg.querySelector("button[type=submit]")).focus();
  });
}

/* ── Generated avatar (initials on a brand gradient) as an SVG data URL ── */
export function initialsAvatar(name = "?", seed = "") {
  const initials = String(name).trim().split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  let hash = 0;
  for (const c of seed + name) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  const hue = 190 + (Math.abs(hash) % 140); // blues → greens
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},90%,45%)"/><stop offset="1" stop-color="#020617"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-family="Arial,sans-serif" font-size="26" font-weight="700" fill="#e6f6ff">${esc(initials)}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

export function avatarSrc(profile, uidSeed = "") {
  const u = safeUrl(profile?.photoURL);
  return u && u.startsWith("https://") ? u : initialsAvatar(profile?.displayName || profile?.name || "?", uidSeed);
}

/** Basic client-side content checks (server rules enforce length/rate; this blocks obvious spam early). */
export function spamCheck(text) {
  const links = (text.match(/https?:\/\/|www\./gi) || []).length;
  if (links > 2) return "Too many links in one message.";
  if (/(.)\1{14,}/.test(text)) return "Please don't spam repeated characters.";
  return null;
}

export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** SVG icon set (inline, no network). */
const ICONS = {
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
  next: '<path d="M6 6l8.5 6L6 18zM16 6h2v12h-2z"/>',
  prev: '<path d="M18 6l-8.5 6L18 18zM6 6h2v12H6z"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  repeat: '<path d="M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  repeat1: '<path d="M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><text x="12" y="15.5" font-size="8" text-anchor="middle" font-family="Arial" font-weight="700" fill="currentColor">1</text>',
  volume: '<path d="M4 9v6h4l5 5V4L8 9zM16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  mute: '<path d="M4 9v6h4l5 5V4L8 9z"/><path d="M17 9l5 6M22 9l-5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  heart: '<path d="M12 21s-7.5-4.6-10-9.5C.5 8 2.5 4 6.5 4c2.2 0 3.6 1.2 5.5 3.3C13.9 5.2 15.3 4 17.5 4 21.5 4 23.5 8 22 11.5 19.5 16.4 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  heartFill: '<path d="M12 21s-7.5-4.6-10-9.5C.5 8 2.5 4 6.5 4c2.2 0 3.6 1.2 5.5 3.3C13.9 5.2 15.3 4 17.5 4 21.5 4 23.5 8 22 11.5 19.5 16.4 12 21 12 21z"/>',
  queue: '<path d="M3 6h13M3 12h13M3 18h9M18 14v7l4-3.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  close: '<path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  search: '<circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  expand: '<path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  user: '<circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  send: '<path d="M3 11l18-8-8 18-2-8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  smile: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  upload: '<path d="M12 16V4M6 10l6-6 6 6M4 20h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  music: '<path d="M9 18V5l12-2v13" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="16" r="3" fill="none" stroke="currentColor" stroke-width="2"/>',
};
export function icon(name, cls = "") {
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${ICONS[name] || ""}</svg>`;
}
export function iconEl(name, cls = "") {
  const t = document.createElement("template"); t.innerHTML = icon(name, cls); return t.content.firstChild;
}

/** True when a Firebase write was refused by the security rules (rate limit, ban, ownership). */
export function isDenied(err) {
  return /permission[_ ]denied/i.test(`${err?.code || ""} ${err?.message || ""}`);
}
