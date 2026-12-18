/* Founder dashboard — music & gallery management (R2 + Firebase), community moderation, users & bans.
 * The UI is gated client-side for convenience; real enforcement is server-side
 * (database rules + worker token checks), so a tampered client gains nothing. */
import { db, ref, onValue, update, remove, set, push, get, query, orderByChild, limitToLast } from "../firebase.js";
import { onSession, session } from "../auth.js";
import { uploadFile, deleteMedia, checkDuplicate, audioDuration, resizeImage } from "../media.js";
import { h, icon, toast, dialog, fmtTime, fmtSize, filenameToTitle, safeUrl, timeAgo, avatarSrc, uid as makeId } from "../util.js";
import { ARTIST, CHAT_ROOMS, DEFAULT_ART } from "../config.js";

const AUDIO_RE = /\.(mp3|wav|ogg|oga|aac|m4a|flac)$/i;
const IMAGE_RE = /\.(jpe?g|png|gif|webp|avif)$/i;

export function init(main) {
  const root = main.querySelector("#adminRoot");
  let offs = [];
  let booted = false;
  const offS = onSession(s => {
    if (!s.ready) return;
    if (!s.isAdmin) {
      booted = false; offs.forEach(f => f()); offs = [];
      root.className = "auth-gate";
      root.replaceChildren(h("div", { class: "glass card card-glow center-text", style: { maxWidth: "460px" } },
        h("h2", {}, "Founder access only"),
        h("p", { class: "muted" }, s.user ? "This account doesn't have Founder permissions." : "Sign in with the Founder account to manage the site."),
        h("a", { class: "btn btn-primary", href: "login.html?next=music-library-admin.html" }, s.user ? "Switch account" : "Founder sign in")));
      return;
    }
    if (booted) return;
    booted = true;
    root.className = "";
    offs = boot(root);
  });
  return () => { offS(); offs.forEach(f => f()); };
}

function boot(root) {
  const panels = { music: h("div"), gallery: h("div"), community: h("div"), users: h("div") };
  const tabs = h("div", { class: "tabs", role: "tablist" },
    ...[["music", "Music"], ["gallery", "Gallery"], ["community", "Moderation"], ["users", "Users & bans"]].map(([id, label], i) =>
      h("button", { class: `chip${i ? "" : " active"}`, role: "tab", "aria-selected": !i, "data-tab": id, type: "button" }, label)));
  tabs.addEventListener("click", e => {
    const b = e.target.closest("[data-tab]"); if (!b) return;
    tabs.querySelectorAll("[data-tab]").forEach(x => { const on = x === b; x.classList.toggle("active", on); x.setAttribute("aria-selected", on); });
    for (const [id, p] of Object.entries(panels)) p.hidden = id !== b.dataset.tab;
  });
  for (const [id, p] of Object.entries(panels)) p.hidden = id !== "music";
  const warn = session.user.emailVerified ? null : h("p", { class: "muted small" }, "Tip: verify the Founder email address (Profile → resend verification) to harden the account.");
  root.replaceChildren(tabs, warn, h("div", { style: { marginTop: "16px" } }, ...Object.values(panels)));
  return [
    mediaPanel(panels.music, { kind: "music", path: "music", label: "track", accept: "audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac", re: AUDIO_RE }),
    mediaPanel(panels.gallery, { kind: "gallery", path: "gallery", label: "image", accept: "image/jpeg,image/png,image/gif,image/webp,image/avif", re: IMAGE_RE }),
    communityPanel(panels.community),
    usersPanel(panels.users),
  ];
}

/* ═══════════════════ Music / Gallery ═══════════════════ */
function mediaPanel(panel, cfg) {
  const isMusic = cfg.kind === "music";
  let pending = [];
  let items = [];

  const input = h("input", { type: "file", multiple: true, accept: cfg.accept, "aria-label": `Choose ${cfg.label} files` });
  const zone = h("div", { class: "drop-zone" }, input,
    h("div", { html: icon(isMusic ? "music" : "upload"), style: { width: "36px", margin: "0 auto 8px", color: "var(--blue-bright)" } }),
    h("strong", {}, `Tap or drop ${cfg.label}s here`),
    h("p", { class: "muted small", style: { margin: "4px 0 0" } }, isMusic ? "MP3 · WAV · OGG · M4A/AAC · FLAC — up to 100 MB each" : "JPG · PNG · WebP · GIF · AVIF — up to 25 MB each"));
  const albumIn = h("input", { class: "field", placeholder: "Album / project (optional)", maxlength: 120 });
  const artistIn = h("input", { class: "field", value: ARTIST, maxlength: 120, "aria-label": "Artist" });
  const pendingList = h("ul", { class: "admin-list" });
  const uploadBtn = h("button", { class: "btn btn-primary", type: "button", onclick: uploadAll }, `Upload to R2`);
  const clearBtn = h("button", { class: "btn btn-ghost", type: "button", onclick: () => { pending = []; renderPending(); } }, "Clear");
  const pendingBox = h("div", { class: "stack", hidden: true },
    isMusic ? h("div", { class: "edit-grid" }, artistIn, albumIn) : null,
    pendingList, h("div", { class: "row gap" }, uploadBtn, clearBtn));
  const libList = h("ul", { class: "admin-list" });
  const libStat = h("span", { class: "muted small" });

  panel.append(
    h("section", { class: "glass card stack" }, h("h2", {}, isMusic ? "Upload music" : "Upload gallery images"), zone, pendingBox),
    h("section", { class: "glass card stack", style: { marginTop: "16px" } },
      h("div", { class: "row between center" }, h("h2", { style: { margin: 0 } }, isMusic ? "Music library" : "Gallery"), libStat),
      h("p", { class: "muted small" }, "Use the arrows to set display order. Deleting removes the entry and, if you choose, the file in R2."),
      libList));

  zone.addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", e => { e.preventDefault(); zone.classList.remove("over"); addFiles([...e.dataTransfer.files]); });
  input.addEventListener("change", () => { addFiles([...input.files]); input.value = ""; });

  async function addFiles(files) {
    const ok = files.filter(f => cfg.re.test(f.name));
    if (ok.length < files.length) toast(`${files.length - ok.length} file(s) skipped — unsupported type`, "error");
    for (const file of ok) {
      const entry = { id: makeId(), file, title: filenameToTitle(file.name), status: "ready", progress: 0, error: "", duration: 0 };
      if (isMusic) audioDuration(file).then(d => { entry.duration = d; renderPending(); });
      pending.push(entry);
    }
    renderPending();
  }

  function renderPending() {
    pendingBox.hidden = !pending.length;
    pendingList.replaceChildren(...pending.map(p => {
      const title = h("input", { class: "field", value: p.title, maxlength: 200, "aria-label": "Title", disabled: p.status === "uploading" || p.status === "done", oninput: e => { p.title = e.target.value; } });
      const bar = h("div", { class: "progress" }, h("span", { style: { width: `${Math.round(p.progress * 100)}%` } }));
      const statusTxt = { ready: `${fmtSize(p.file.size)}${p.duration ? " · " + fmtTime(p.duration) : ""}`, uploading: `Uploading ${Math.round(p.progress * 100)}%`, done: "✓ Uploaded", error: `✗ ${p.error}`, skipped: "Skipped (duplicate)" }[p.status];
      return h("li", { class: "admin-item", style: { gridTemplateColumns: "minmax(0,1fr) auto" } },
        h("div", { class: "meta stack", style: { marginTop: 0 } }, title, bar, h("span", { class: `tiny ${p.status === "error" ? "form-msg error" : "muted"}` }, `${p.file.name} · ${statusTxt}`)),
        p.status === "uploading" || p.status === "done" ? h("span") :
          h("button", { class: "icon-btn sm", type: "button", "aria-label": "Remove from upload list", html: icon("close"), onclick: () => { pending = pending.filter(x => x !== p); renderPending(); } }));
    }));
    uploadBtn.textContent = `Upload ${pending.filter(p => p.status === "ready" || p.status === "error").length} to R2`;
  }

  async function uploadAll() {
    uploadBtn.disabled = true;
    const queue = pending.filter(p => p.status === "ready" || p.status === "error");
    let ok = 0, failed = 0;
    for (const p of queue) {
      try {
        const dup = await checkDuplicate(cfg.kind, p.file.name);
        if (dup.exists && !await dialog({ title: "Duplicate file", message: `“${p.file.name}” already exists in R2. Upload another copy?`, okText: "Upload anyway" })) { p.status = "skipped"; renderPending(); continue; }
        p.status = "uploading"; renderPending();
        const res = await uploadFile(p.file, cfg.kind, { onProgress: f => { p.progress = f; renderPending(); } });
        const base = { id: p.id, title: (p.title.trim() || filenameToTitle(p.file.name)).slice(0, 200), src: res.url, type: p.file.type || "", added: new Date().toISOString(),
          r2Key: res.key, fileSize: res.size, uploadedBy: session.user.email, savedAt: Date.now() };
        const entry = isMusic ? { ...base, artist: artistIn.value.trim() || ARTIST, album: albumIn.value.trim(), art: "", duration: p.duration || null } : base;
        await set(push(ref(db, cfg.path)), entry);
        p.status = "done"; p.progress = 1; ok++;
      } catch (e) {
        console.error(e); p.status = "error"; p.error = e.message || "Failed"; failed++;
      }
      renderPending();
    }
    uploadBtn.disabled = false;
    toast(`${ok} uploaded${failed ? ` · ${failed} failed (tap Upload to retry)` : ""}`, failed ? "error" : "success");
    setTimeout(() => { pending = pending.filter(p => p.status !== "done" && p.status !== "skipped"); renderPending(); }, 2500);
  }

  function renderLib() {
    libStat.textContent = `${items.length} ${cfg.label}${items.length === 1 ? "" : "s"}`;
    if (!items.length) { libList.replaceChildren(h("li", { class: "empty" }, `No ${cfg.label}s yet.`)); return; }
    libList.replaceChildren(...items.map((it, i) => h("li", { class: "admin-item", style: { gridTemplateColumns: "44px minmax(0,1fr) auto" } },
      h("img", { src: isMusic ? (safeUrl(it.art) || DEFAULT_ART) : safeUrl(it.src), alt: "", loading: "lazy" }),
      h("div", { class: "meta" }, h("strong", {}, it.title || "Untitled", it.featured ? " ★" : ""),
        h("span", { class: "muted tiny" }, [isMusic ? it.album || it.artist : null, it.duration ? fmtTime(it.duration) : null, it.fileSize ? fmtSize(it.fileSize) : null, it.added ? new Date(it.added).toLocaleDateString() : null].filter(Boolean).join(" · "))),
      h("div", { class: "row", style: { flexWrap: "nowrap" } },
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Move up", html: icon("up"), disabled: i === 0, onclick: () => move(i, -1) }),
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Move down", html: icon("down"), disabled: i === items.length - 1, onclick: () => move(i, 1) }),
        h("button", { class: "icon-btn sm", type: "button", "aria-label": `Edit ${it.title}`, html: icon("edit"), onclick: () => edit(it) }),
        h("button", { class: "icon-btn sm", type: "button", "aria-label": `Delete ${it.title}`, html: icon("trash"), onclick: () => del(it) })))));
  }

  async function move(i, d) {
    const arr = items.slice(); const [x] = arr.splice(i, 1); arr.splice(i + d, 0, x);
    const patch = {}; arr.forEach((it, idx) => { patch[`${cfg.path}/${it.key}/order`] = idx; });
    await update(ref(db), patch).catch(() => toast("Couldn't reorder.", "error"));
  }

  async function edit(it) {
    const f = {
      title: h("input", { class: "field", value: it.title || "", maxlength: 200, required: true }),
      artist: h("input", { class: "field", value: it.artist || ARTIST, maxlength: 120 }),
      album: h("input", { class: "field", value: it.album || "", maxlength: 120 }),
      year: h("input", { class: "field", value: it.year || "", maxlength: 4, inputmode: "numeric", placeholder: "Year" }),
      genre: h("input", { class: "field", value: it.genre || "", maxlength: 60, placeholder: "Genre" }),
      art: h("input", { class: "field", value: it.art || "", maxlength: 600, placeholder: "https://… artwork URL" }),
      featured: h("input", { type: "checkbox", checked: !!it.featured }),
    };
    const artFile = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", hidden: true });
    const artMsg = h("span", { class: "muted tiny" });
    artFile.onchange = async () => {
      const file = artFile.files[0]; if (!file) return;
      try {
        artMsg.textContent = "Uploading artwork…";
        const small = await resizeImage(file, { max: 1000, square: true });
        const res = await uploadFile(small, "artwork", { onProgress: p => { artMsg.textContent = `Uploading ${Math.round(p * 100)}%`; } });
        f.art.value = res.url; artMsg.textContent = "Artwork uploaded ✓";
      } catch (e) { artMsg.textContent = e.message; }
    };
    const lbl = (t, el) => h("label", { class: "stack", style: { marginTop: 0 } }, h("span", { class: "label" }, t), el);
    const saved = await new Promise(resolve => {
      const close = v => { dlg.close(); dlg.remove(); resolve(v); };
      const dlg = h("dialog", { class: "modal glass", style: { width: "min(640px, calc(100% - 24px))" } },
        h("form", { class: "modal-body", onsubmit: e => { e.preventDefault(); close(true); } },
          h("h3", { class: "modal-title" }, `Edit ${cfg.label}`),
          h("div", { class: "edit-grid" },
            lbl("Title", f.title),
            isMusic ? lbl("Artist", f.artist) : null, isMusic ? lbl("Album", f.album) : null,
            isMusic ? lbl("Year", f.year) : null, isMusic ? lbl("Genre", f.genre) : null),
          isMusic ? h("div", { class: "stack" }, lbl("Artwork URL", f.art),
            h("div", { class: "row center gap-sm" }, h("button", { class: "btn btn-sm", type: "button", onclick: () => artFile.click() }, "Upload artwork"), artFile, artMsg)) : null,
          isMusic ? h("label", { class: "row center gap-sm" }, f.featured, "Feature on the home page") : null,
          h("div", { class: "row end gap" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => close(false) }, "Cancel"),
            h("button", { class: "btn btn-primary", type: "submit" }, "Save"))));
      dlg.addEventListener("cancel", e => { e.preventDefault(); close(false); });
      document.body.append(dlg); dlg.showModal();
    });
    if (!saved) return;
    const title = f.title.value.trim();
    if (!title) return toast("Title can't be empty.", "error");
    const art = f.art.value.trim();
    if (art && !art.startsWith("https://")) return toast("Artwork URL must start with https://", "error");
    const patch = isMusic
      ? { title, artist: f.artist.value.trim() || ARTIST, album: f.album.value.trim(), year: f.year.value.trim(), genre: f.genre.value.trim(), art, featured: f.featured.checked }
      : { title };
    update(ref(db, `${cfg.path}/${it.key}`), patch).then(() => toast("Saved", "success")).catch(() => toast("Couldn't save.", "error"));
  }

  async function del(it) {
    const choice = await new Promise(resolve => {
      const close = v => { dlg.close(); dlg.remove(); resolve(v); };
      const dlg = h("dialog", { class: "modal glass" }, h("div", { class: "modal-body" },
        h("h3", { class: "modal-title" }, `Delete “${it.title}”?`),
        h("p", { class: "muted" }, "Remove it from the site. You can also permanently delete the file from R2 storage."),
        h("div", { class: "stack" },
          it.r2Key ? h("button", { class: "btn btn-danger btn-block", type: "button", onclick: () => close("both") }, "Delete entry + R2 file") : null,
          h("button", { class: "btn btn-block", type: "button", onclick: () => close("entry") }, "Remove from site only"),
          h("button", { class: "btn btn-ghost btn-block", type: "button", onclick: () => close(null) }, "Cancel"))));
      dlg.addEventListener("cancel", e => { e.preventDefault(); close(null); });
      document.body.append(dlg); dlg.showModal();
    });
    if (!choice) return;
    try {
      if (choice === "both") await deleteMedia(it.r2Key);
      await remove(ref(db, `${cfg.path}/${it.key}`));
      toast("Deleted", "success");
    } catch (e) { toast(e.message || "Delete failed", "error"); }
  }

  return onValue(ref(db, cfg.path), snap => {
    items = Object.entries(snap.val() || {}).map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || String(b.added || "").localeCompare(String(a.added || "")));
    renderLib();
  }, err => { libList.replaceChildren(h("li", { class: "empty" }, `Couldn't load: ${err.message}`)); });
}

/* ═══════════════════ Moderation ═══════════════════ */
function communityPanel(panel) {
  const reportsList = h("ul", { class: "admin-list" });
  const chatList = h("ul", { class: "admin-list" });
  const commentList = h("ul", { class: "admin-list" });
  const roomSel = h("select", { class: "field", style: { maxWidth: "200px" }, "aria-label": "Room" }, ...CHAT_ROOMS.map(r => h("option", { value: r.id }, `# ${r.label}`)));
  const purgeBtn = h("button", { class: "btn btn-sm btn-danger", type: "button" }, "Purge messages older than…");
  panel.append(
    h("section", { class: "glass card stack" }, h("h2", {}, "Reports"), reportsList),
    h("section", { class: "glass card stack", style: { marginTop: "16px" } },
      h("div", { class: "row between center gap" }, h("h2", { style: { margin: 0 } }, "Chat messages"), h("div", { class: "row gap-sm" }, roomSel, purgeBtn)), chatList),
    h("section", { class: "glass card stack", style: { marginTop: "16px" } }, h("h2", {}, "Guestbook comments"), commentList));

  const row = (avatarProfile, seed, title, sub, actions) => h("li", { class: "admin-item" },
    h("img", { src: avatarSrc(avatarProfile, seed), alt: "", style: { borderRadius: "50%" } }),
    h("div", { class: "meta" }, h("strong", {}, title), h("span", { class: "muted tiny", style: { whiteSpace: "pre-wrap", wordBreak: "break-word" } }, sub)),
    h("div", { class: "row", style: { flexWrap: "nowrap" } }, ...actions));
  const delBtn = (path, label = "Delete") => h("button", { class: "icon-btn sm", type: "button", "aria-label": label, title: label, html: icon("trash"), onclick: async () => {
    if (!await dialog({ title: `${label}?`, okText: "Delete", danger: true })) return;
    // deleting a chat message also clears its reactions
    const patch = { [path]: null };
    const m = path.match(/^rooms\/(\w+)\/messages\/([\w-]+)$/); if (m) patch[`rooms/${m[1]}/reactions/${m[2]}`] = null;
    update(ref(db), patch).then(() => toast("Deleted")).catch(() => toast("Couldn't delete.", "error"));
  } });
  const banBtn = (uid, name) => uid ? h("button", { class: "icon-btn sm", type: "button", title: "Ban user", "aria-label": `Ban ${name}`, onclick: () => ban(uid, name) }, "⛔") : null;

  const offR = onValue(query(ref(db, "reports"), orderByChild("time"), limitToLast(100)), async snap => {
    const list = Object.entries(snap.val() || {}).sort((a, b) => b[1].time - a[1].time);
    if (!list.length) { reportsList.replaceChildren(h("li", { class: "empty" }, "No open reports. 🎉")); return; }
    const rows = await Promise.all(list.map(async ([id, r]) => {
      const target = await get(ref(db, r.path)).then(s => s.val()).catch(() => null);
      const sub = `${r.type} · ${timeAgo(r.time)} · reason: ${r.reason || "—"}\n${target ? `“${String(target.message || target.displayName || "").slice(0, 200)}” — ${target.name || ""}` : "(content already removed)"}`;
      return row({ displayName: "!" }, id, "Report", sub, [
        target ? delBtn(r.path, "Delete reported content") : null,
        target?.uid ? banBtn(target.uid, target.name) : null,
        h("button", { class: "btn btn-sm", type: "button", onclick: () => remove(ref(db, `reports/${id}`)) }, "Dismiss")]);
    }));
    reportsList.replaceChildren(...rows);
  }, () => reportsList.replaceChildren(h("li", { class: "empty" }, "Couldn't load reports.")));

  let offC = () => {};
  const watchRoom = () => {
    offC();
    offC = onValue(query(ref(db, `rooms/${roomSel.value}/messages`), orderByChild("time"), limitToLast(60)), snap => {
      const list = Object.entries(snap.val() || {}).sort((a, b) => (b[1].time || 0) - (a[1].time || 0));
      chatList.replaceChildren(...(list.length ? list.map(([k, m]) => row({ photoURL: m.photoURL, displayName: m.name }, m.uid || k, `${m.name || "Shadow"} · ${timeAgo(m.time)}`, m.message || "",
        [delBtn(`rooms/${roomSel.value}/messages/${k}`, "Delete message"), banBtn(m.uid, m.name)])) : [h("li", { class: "empty" }, "No messages.")]));
    });
  };
  roomSel.onchange = watchRoom; watchRoom();
  purgeBtn.onclick = async () => {
    const days = await dialog({ title: `Purge #${roomSel.value.toLowerCase()}`, message: "Delete chat messages older than this many days:", input: { value: "7", maxlength: 4 }, okText: "Purge", danger: true });
    const n = Number(days); if (!days || !(n >= 0)) return;
    const cutoff = Date.now() - n * 86400000;
    const snap = await get(ref(db, `rooms/${roomSel.value}/messages`));
    const patch = {};
    for (const [k, m] of Object.entries(snap.val() || {})) if ((m.time || 0) < cutoff) { patch[`rooms/${roomSel.value}/messages/${k}`] = null; patch[`rooms/${roomSel.value}/reactions/${k}`] = null; }
    const count = Object.keys(patch).length / 2;
    if (!count) return toast("Nothing to purge.");
    update(ref(db), patch).then(() => toast(`Purged ${count} messages`, "success")).catch(e => toast(e.message, "error"));
  };

  const offCm = onValue(query(ref(db, "comments"), orderByChild("time"), limitToLast(100)), snap => {
    const list = Object.entries(snap.val() || {}).sort((a, b) => (b[1].time || 0) - (a[1].time || 0));
    commentList.replaceChildren(...(list.length ? list.map(([k, c]) => row({ photoURL: c.photoURL, displayName: c.name }, c.uid || k, `${c.name || "Shadow"} · ${timeAgo(c.time)}`, c.message || "",
      [delBtn(`comments/${k}`, "Delete comment"), banBtn(c.uid, c.name)])) : [h("li", { class: "empty" }, "No comments.")]));
  });
  return () => { offR(); offC(); offCm(); };
}

async function ban(uid, name) {
  const reason = await dialog({ title: `Ban ${name || "user"}?`, message: "They won't be able to chat, comment, react or report.", input: { placeholder: "Reason (optional)", maxlength: 300 }, okText: "Ban", danger: true });
  if (reason == null) return;
  set(ref(db, `moderation/bans/${uid}`), { time: Date.now(), reason: reason.slice(0, 300), name: String(name || "").slice(0, 40) })
    .then(() => toast("User banned", "success")).catch(e => toast(e.message, "error"));
}

/* ═══════════════════ Users & bans ═══════════════════ */
function usersPanel(panel) {
  const search = h("input", { class: "field", type: "search", placeholder: "Search users…", "aria-label": "Search users" });
  const userList = h("ul", { class: "admin-list" });
  const banList = h("ul", { class: "admin-list" });
  panel.append(
    h("section", { class: "glass card stack" }, h("h2", {}, "Banned users"), banList),
    h("section", { class: "glass card stack", style: { marginTop: "16px" } }, h("h2", {}, "Accounts"),
      h("p", { class: "muted small", style: { margin: 0 } }, "Visitors post as guests and have no account here. To ban a guest, use ⛔ next to their message in Moderation or in the chat."),
      search, userList));
  let users = {}, bans = {}, status = {};
  const paint = () => {
    const banned = Object.entries(bans);
    banList.replaceChildren(...(banned.length ? banned.map(([uid, b]) => h("li", { class: "admin-item" },
      h("img", { src: avatarSrc(users[uid] || { displayName: b.name }, uid), alt: "", style: { borderRadius: "50%" } }),
      h("div", { class: "meta" }, h("strong", {}, users[uid]?.displayName || b.name || uid), h("span", { class: "muted tiny" }, `Banned ${timeAgo(b.time)}${b.reason ? " · " + b.reason : ""}`)),
      h("button", { class: "btn btn-sm", type: "button", onclick: () => remove(ref(db, `moderation/bans/${uid}`)).then(() => toast("Unbanned", "success")) }, "Unban"))) : [h("li", { class: "empty" }, "Nobody is banned.")]));
    const q = search.value.trim().toLowerCase();
    const list = Object.entries(users).filter(([, u]) => !q || String(u.displayName || "").toLowerCase().includes(q))
      .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0)).slice(0, 200);
    userList.replaceChildren(...(list.length ? list.map(([uid, u]) => h("li", { class: "admin-item" },
      h("img", { src: avatarSrc(u, uid), alt: "", style: { borderRadius: "50%" } }),
      h("div", { class: "meta" }, h("strong", {}, u.displayName || "Shadow", status[uid]?.state === "online" ? " · online" : ""),
        h("span", { class: "muted tiny" }, `Joined ${u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "?"}`)),
      h("div", { class: "row gap-sm center", style: { flexWrap: "nowrap" } },
        h("a", { class: "btn btn-sm btn-ghost", href: `profile.html?u=${encodeURIComponent(uid)}` }, "View"),
        uid === session.user.uid ? null : bans[uid] ? h("span", { class: "badge badge-red" }, "banned") : h("button", { class: "btn btn-sm btn-danger", type: "button", onclick: () => ban(uid, u.displayName) }, "Ban")))) : [h("li", { class: "empty" }, "No users found.")]));
  };
  search.oninput = paint;
  const a = onValue(ref(db, "users"), s => { users = s.val() || {}; paint(); });
  const b = onValue(ref(db, "moderation/bans"), s => { bans = s.val() || {}; paint(); }, () => {});
  const c = onValue(ref(db, "status"), s => { status = s.val() || {}; paint(); });
  return () => { a(); b(); c(); };
}
