/* Gallery: bundled images + Firebase /gallery (R2) images, masonry grid, accessible lightbox, guestbook. */
import { db, ref, onValue } from "../firebase.js";
import { mountComments } from "../comments.js";
import { h, icon, safeUrl } from "../util.js";
import { STATIC_GALLERY } from "../config.js";

export function init(main) {
  const grid = main.querySelector("#galleryGrid");
  let items = STATIC_GALLERY.slice();
  let box = null;

  function render() {
    grid.replaceChildren(...items.map((it, i) => h("button", { class: "gitem", type: "button", "aria-label": `View ${it.title}`, onclick: () => open(i) },
      h("figure", { style: { margin: 0 } },
        h("img", { src: it.thumb || it.src, alt: it.title, loading: i < 4 ? "eager" : "lazy", decoding: "async", width: it.w || 600, height: it.h || 600 }),
        h("figcaption", {}, it.title)))));
  }

  function open(i) {
    close();
    let idx = i;
    const img = h("img", { alt: "" });
    const cap = h("span", { class: "muted small" });
    const show = () => { const it = items[idx]; img.src = it.src; img.alt = it.title; cap.textContent = `${it.title} · ${idx + 1} / ${items.length}`; };
    const go = d => { idx = (idx + d + items.length) % items.length; show(); };
    const opener = document.activeElement;
    box = h("div", { class: "lightbox", role: "dialog", "aria-modal": "true", "aria-label": "Image viewer" },
      h("div", { class: "lightbox-top" }, cap, h("button", { class: "icon-btn", "aria-label": "Close", html: icon("close"), onclick: close })),
      h("div", { class: "lightbox-stage", onclick: e => { if (e.target === e.currentTarget) close(); } }, img),
      h("div", { class: "lightbox-nav" },
        h("button", { class: "btn", type: "button", onclick: () => go(-1) }, "‹ Prev"),
        h("button", { class: "btn", type: "button", onclick: () => go(1) }, "Next ›")));
    const onKey = e => { if (e.key === "Escape") close(); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    let sx = null;
    box.addEventListener("touchstart", e => { sx = e.touches[0].clientX; }, { passive: true });
    box.addEventListener("touchend", e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); sx = null; });
    document.addEventListener("keydown", onKey);
    box._cleanup = () => { document.removeEventListener("keydown", onKey); opener?.focus?.(); };
    document.body.append(box);
    document.body.style.overflow = "hidden";
    show();
    box.querySelector("button").focus();
  }
  function close() { if (!box) return; box._cleanup(); box.remove(); box = null; document.body.style.overflow = ""; }

  render();
  const off = onValue(ref(db, "gallery"), snap => {
    const remote = Object.entries(snap.val() || {})
      .map(([key, g]) => ({ id: key, title: String(g.title || "Untitled"), src: safeUrl(g.src), order: g.order, added: String(g.added || "") }))
      .filter(g => g.src.startsWith("https://"))
      .sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || b.added.localeCompare(a.added));
    items = [...remote, ...STATIC_GALLERY];
    render();
  }, err => console.warn("gallery", err));
  const offComments = mountComments(main.querySelector("#commentsRoot"));
  return () => { off(); offComments(); close(); };
}
