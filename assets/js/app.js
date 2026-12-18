/* App shell — loaded by every page.
 *  • Renders the header / mobile drawer / footer / mini player once.
 *  • Client-side navigation: same-site links are fetched and only <main> is swapped, so the
 *    audio engine (and Firebase connections) persist → uninterrupted music between pages.
 *    Every page is still a complete HTML document, so direct links, refreshes, crawlers and
 *    no-JS visitors all work exactly as before.
 *  • Firebase-dependent modules load dynamically, so the site still renders if they fail. */
import { h, $, $$, icon, toast, avatarSrc } from "./util.js";
import { startFx } from "./fx.js";
import { SOCIAL, ARTIST, TAWK_SRC } from "./config.js";

const NAV = [
  { href: "index.html", label: "Home" },
  { href: "about.html", label: "About" },
  { href: "music.html", label: "Music" },
  { href: "music-player.html", label: "Player" },
  { href: "gallery.html", label: "Gallery" },
  { href: "chat.html", label: "Chat" },
];

const main = $("#app");
let mainRef = main;
let cleanup = null;
let closeMenu = () => {};
document.addEventListener("click", () => closeMenu());
let core = null; // { player, auth } once loaded

/* ───────────────────────── Header / drawer / footer ───────────────────────── */
function pageFile(url = location.href) {
  const p = new URL(url, location.href).pathname.split("/").pop();
  return p === "" ? "index.html" : decodeURIComponent(p);
}

function renderHeader() {
  const header = $("#siteHeader");
  header.innerHTML = "";
  const links = NAV.map(n => h("a", { href: n.href, class: "nav-link", "data-nav": n.href }, n.label));
  header.append(
    h("a", { href: "index.html", class: "brand", "aria-label": `${ARTIST} — home` },
      h("span", { class: "brand-mark", html: icon("bolt") }),
      h("span", { class: "brand-text" }, h("span", { class: "brand-name" }, "Chris"), h("span", { class: "brand-sub" }, "Legend of Shadows"))),
    h("nav", { class: "nav-desktop", "aria-label": "Main" }, ...links),
    h("div", { class: "header-actions" },
      h("div", { id: "accountSlot", class: "account-slot" }),
      h("button", { class: "icon-btn menu-btn", id: "menuBtn", "aria-label": "Open menu", "aria-expanded": "false", "aria-controls": "drawer", html: icon("menu") })),
  );

  const drawer = h("div", { id: "drawer", class: "drawer", hidden: true },
    h("div", { class: "drawer-backdrop", "data-close": "" }),
    h("aside", { class: "drawer-panel glass", "aria-label": "Menu" },
      h("div", { class: "row between center" },
        h("span", { class: "eyebrow" }, "Navigate"),
        h("button", { class: "icon-btn", "data-close": "", "aria-label": "Close menu", html: icon("close") })),
      h("nav", { class: "drawer-nav", "aria-label": "Mobile" },
        ...NAV.map(n => h("a", { href: n.href, class: "drawer-link", "data-nav": n.href }, n.label))),
      h("div", { id: "drawerAccount", class: "drawer-account" }),
      h("div", { class: "drawer-social" }, ...SOCIAL.slice(0, 2).map(s => h("a", { href: s.url, target: "_blank", rel: "noopener", class: "chip" }, s.label)))));
  document.body.append(drawer);

  const btn = $("#menuBtn");
  const open = v => {
    drawer.hidden = !v; btn.setAttribute("aria-expanded", v);
    document.body.classList.toggle("drawer-open", v);
    if (v) drawer.querySelector(".drawer-link")?.focus();
  };
  btn.onclick = () => open(drawer.hidden);
  drawer.addEventListener("click", e => { if (e.target.closest("[data-close]") || e.target.closest("a")) open(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !drawer.hidden) { open(false); btn.focus(); } });
  addEventListener("scroll", () => header.classList.toggle("scrolled", scrollY > 8), { passive: true });
}

function markActive() {
  const cur = pageFile();
  const alias = { "chat room.html": "chat.html" }[cur] || cur;
  $$("[data-nav]").forEach(a => {
    const on = a.dataset.nav === alias;
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
}

function renderFooter() {
  const f = $("#siteFooter");
  f.innerHTML = "";
  f.append(
    h("div", { class: "footer-inner" },
      h("div", { class: "footer-brand" },
        h("div", { class: "footer-title" }, "Stay Legendary"),
        h("p", { class: "muted small" }, "Cinematic dark-fantasy music forged in shadow and lightning.")),
      h("nav", { class: "footer-links", "aria-label": "Footer" }, ...NAV.map(n => h("a", { href: n.href }, n.label))),
      h("div", { class: "footer-social" },
        ...SOCIAL.map(s => h("a", { href: s.url, target: "_blank", rel: "noopener", class: "chip" }, s.label)),
        h("button", { class: "chip chip-accent", type: "button", onclick: openLiveChat }, "Contact"))),
    h("div", { class: "footer-base small muted row between center" }, h("span", {}, `© ${new Date().getFullYear()} ${ARTIST}. All rights reserved.`),
      h("a", { class: "founder-link", href: "login.html?next=music-library-admin.html", title: "Founder sign in", "aria-label": "Founder sign in" }, "☽")));
}

/* Account UI (filled once auth loads) */
function renderAccount(s) {
  const slot = $("#accountSlot"), da = $("#drawerAccount");
  if (!slot) return;
  slot.innerHTML = ""; da.innerHTML = "";
  // Visitors never need to sign in (they chat and comment as guests), so there is no Sign in button.
  // Only the Founder signs in, via the discreet ☽ link in the footer.
  if (!s.user || s.user.isAnonymous) return;
  const name = s.profile?.displayName || s.user.displayName || "Me";
  const img = h("img", { class: "avatar avatar-sm", alt: "", src: avatarSrc(s.profile || { displayName: name }, s.user.uid) });
  const menu = h("div", { class: "menu glass", role: "menu", hidden: true },
    h("div", { class: "menu-head" }, h("strong", {}, name), s.isAdmin ? h("span", { class: "badge badge-green" }, "Founder") : null),
    h("a", { href: "profile.html", role: "menuitem" }, "My profile"),
    h("a", { href: "music.html#playlists", role: "menuitem" }, "My playlists"),
    s.isAdmin ? h("a", { href: "music-library-admin.html", role: "menuitem" }, "Founder dashboard") : null,
    h("button", { role: "menuitem", onclick: () => core.auth.signOut().then(() => toast("Signed out")) }, "Sign out"));
  const trigger = h("button", { class: "account-btn", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": "Account menu" }, img);
  trigger.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; trigger.setAttribute("aria-expanded", !menu.hidden); };
  closeMenu = () => { menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); };
  menu.addEventListener("click", () => { menu.hidden = true; });
  slot.append(trigger, menu);
  da.append(
    h("div", { class: "row center gap" }, img.cloneNode(), h("strong", {}, name)),
    h("a", { href: "profile.html", class: "drawer-link" }, "My profile"),
    s.isAdmin ? h("a", { href: "music-library-admin.html", class: "drawer-link" }, "Founder dashboard") : null,
    h("button", { class: "btn btn-ghost btn-block", onclick: () => core.auth.signOut().then(() => toast("Signed out")) }, "Sign out"));
}

/* ───────────────────────── Live chat (contact) ───────────────────────── */
export function openLiveChat() {
  if (window.Tawk_API?.maximize) { window.Tawk_API.maximize(); return; }
  window.Tawk_API = window.Tawk_API || {};
  window.Tawk_API.onLoad = () => window.Tawk_API.maximize();
  if (!document.getElementById("tawkScript")) {
    toast("Opening live chat…", "info", 2000);
    const s = h("script", { id: "tawkScript", src: TAWK_SRC, async: true, charset: "UTF-8", crossorigin: "*" });
    s.onerror = () => toast("Live chat couldn't load. Please try again later.", "error");
    document.body.append(s);
  }
}
window.openLiveChat = openLiveChat;

/* ───────────────────────── Router ───────────────────────── */
const pageCache = new Map();
/** Deploy id stamped into every page by the Pages workflow ("dev" when served locally). */
const buildOf = d => d.querySelector('meta[name="build"]')?.content || "";
function fetchPage(url) {
  const key = url.split("#")[0];
  if (!pageCache.has(key)) {
    pageCache.set(key, fetch(key, { credentials: "same-origin" }).then(r => {
      if (!r.ok || !(r.headers.get("content-type") || "").includes("text/html")) throw new Error(`HTTP ${r.status}`);
      return r.text();
    }).catch(e => { pageCache.delete(key); throw e; }));
  }
  return pageCache.get(key);
}

function routable(a, e) {
  if (!a || e?.defaultPrevented || (e && (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey))) return false;
  if (a.target && a.target !== "_self") return false;
  if (a.hasAttribute("download") || a.dataset.noRouter != null) return false;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return false;
  if (!/(\.html|\/)$/.test(url.pathname)) return false;
  if (url.pathname === location.pathname && url.search === location.search && url.hash) return false; // in-page anchor
  return url;
}

let navToken = 0;
async function navigate(url, { push = true, scroll = 0 } = {}) {
  const token = ++navToken;
  document.body.classList.add("is-navigating");
  try {
    const html = await fetchPage(url.href);
    if (token !== navToken) return;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const next = doc.querySelector("#app");
    if (!next) throw new Error("no #app");
    const meta = doc.querySelector('meta[http-equiv="refresh"]');
    if (meta) throw new Error("redirect page");
    // The site was redeployed while this tab was open: the scripts already loaded here are the old
    // version and can't be mixed with the new page's scripts, so do one real page load instead.
    if (buildOf(doc) !== buildOf(document)) { pageCache.clear(); throw new Error("new version deployed"); }

    if (push) {
      history.replaceState({ ...history.state, scroll: scrollY }, "");
      history.pushState({ scroll: 0 }, "", url.href);
    }
    const swap = () => {
      cleanup?.(); cleanup = null;
      mainRef.replaceWith(next);
      document.title = doc.title;
      const desc = doc.querySelector('meta[name="description"]')?.content;
      if (desc) $('meta[name="description"]')?.setAttribute("content", desc);
      const canon = doc.querySelector('link[rel="canonical"]')?.href;
      if (canon) $('link[rel="canonical"]')?.setAttribute("href", canon);
      mainRef = next;
      markActive();
      if (url.hash && $(url.hash)) $(url.hash).scrollIntoView(); else scrollTo(0, scroll);
      return bootPage(next);
    };
    if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await document.startViewTransition(swap).updateCallbackDone;
    } else await swap();
    next.focus({ preventScroll: true });
  } catch (err) {
    console.warn("client navigation failed, falling back:", err.message);
    location.href = url.href;
  } finally {
    if (token === navToken) document.body.classList.remove("is-navigating");
  }
}
document.addEventListener("click", e => {
  const a = e.target.closest("a[href]");
  const url = routable(a, e);
  if (!url) return;
  e.preventDefault();
  if (url.href === location.href) { scrollTo({ top: 0, behavior: "smooth" }); return; }
  navigate(url);
});
const prefetch = e => { const a = e.target.closest?.("a[href]"); const url = routable(a); if (url) fetchPage(url.href).catch(() => {}); };
document.addEventListener("pointerover", prefetch, { passive: true });
document.addEventListener("touchstart", prefetch, { passive: true });
addEventListener("popstate", e => navigate(new URL(location.href), { push: false, scroll: e.state?.scroll || 0 }));
history.scrollRestoration = "manual";

/** Programmatic navigation that keeps the music playing. */
export function navigateTo(href) {
  const url = new URL(href, location.href);
  if (url.origin === location.origin) navigate(url); else location.assign(url.href);
}

/* ───────────────────────── Page modules ───────────────────────── */
async function bootPage(el) {
  const page = el.dataset.page;
  if (!page) return;
  try {
    const mod = await import(`./pages/${page}.js`);
    const ret = await mod.init?.(el, core);
    if (el === mainRef) cleanup = typeof ret === "function" ? ret : null;
    else if (typeof ret === "function") ret(); // navigated away while booting
  } catch (err) {
    console.error(`page "${page}" failed`, err);
    // Most likely a just-deployed update half-loaded (old cached script + new one). Refresh once to
    // load a consistent version; the guard stops a reload loop if something is really broken.
    const key = "cls.reloadedFor", mark = `${location.pathname}|${buildOf(document)}`;
    let tried = null; try { tried = sessionStorage.getItem(key); } catch {}
    if (tried !== mark) { try { sessionStorage.setItem(key, mark); } catch {} location.reload(); return; }
    el.querySelectorAll("[data-loading]").forEach(n => { n.textContent = "Live content is unavailable right now. Please refresh to try again."; });
  }
}

/* ───────────────────────── Service worker ───────────────────────── */
function registerSW() {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" && location.hostname !== "localhost") return;
  navigator.serviceWorker.register("sw.js").then(reg => {
    const offer = w => {
      const bar = h("div", { class: "update-bar glass", role: "status" },
        h("span", {}, "A new version of the site is ready."),
        h("button", { class: "btn btn-sm btn-primary", onclick: () => { w.postMessage("skipWaiting"); bar.remove(); } }, "Update"),
        h("button", { class: "icon-btn", "aria-label": "Dismiss", html: icon("close"), onclick: () => bar.remove() }));
      document.body.append(bar);
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      w?.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) offer(w); });
    });
  }).catch(() => {});
  // Reload only when an existing worker is replaced (the visitor clicked "Update"); the very first
  // install also fires controllerchange (clients.claim) and must not reload the page mid-visit.
  let reloaded = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}

/* ───────────────────────── Boot ───────────────────────── */
(async function boot() {
  renderHeader();
  renderFooter();
  markActive();
  const fx = $("#fx");
  if (fx) startFx(fx);

  try {
    const [player, auth] = await Promise.all([import("./player.js"), import("./auth.js")]);
    core = { player, auth };
    const bar = $("#playerBar");
    if (bar) player.mountMiniPlayer(bar);
    auth.onSession(renderAccount);
  } catch (err) {
    console.error("live features failed to load", err);
    document.body.append(h("div", { class: "offline-bar" }, "Live features (music, chat, comments) couldn't load. Check your connection and refresh."));
  }
  await bootPage(main);
  registerSW();
})();
