/* Comments / guestbook component (Firebase /comments).
 * Ownership is enforced by the database rules: only the author can edit/delete their comment;
 * the Founder can delete any comment. The UI mirrors those rules (no buttons that would fail). */
import { db, ref, query, orderByChild, limitToLast, onValue, update, remove, push, serverTimestamp } from "./firebase.js";
import { onSession, session, displayName, isGuest, guestName, setGuestName, ensureGuest, reservedName } from "./auth.js";
import { h, icon, timeAgo, toast, dialog, avatarSrc, spamCheck, isDenied } from "./util.js";

const MAX = 1000;

export function mountComments(root, { path = "comments", limit = 100 } = {}) {
  const listEl = h("div", { class: "comment-list", "aria-live": "polite" });
  const formWrap = h("div");
  root.replaceChildren(formWrap, listEl);
  let data = {};

  function renderForm(s) {
    formWrap.replaceChildren();
    if (s.banned) { formWrap.append(h("div", { class: "empty" }, "You can't post here right now.")); return; }
    const guest = isGuest();
    // Guests just type a name (remembered on this device) — no sign-in screen.
    const nameIn = guest ? h("input", { class: "field", id: "commentName", maxlength: 40, required: true, autocomplete: "nickname",
      placeholder: "Your name", "aria-label": "Your name", value: guestName() }) : null;
    const ta = h("textarea", { class: "field", maxlength: MAX, placeholder: "Write something to the Legend…", "aria-label": "Your message", required: true });
    const count = h("span", { class: "muted tiny" }, `0 / ${MAX}`);
    const msg = h("p", { class: "form-msg", role: "status" });
    const btn = h("button", { class: "btn btn-primary", type: "submit" }, "Send to the Shadow Realm");
    ta.addEventListener("input", () => { count.textContent = `${ta.value.length} / ${MAX}`; });
    const form = h("form", { class: "stack", onsubmit: async e => {
      e.preventDefault();
      const text = ta.value.trim();
      msg.className = "form-msg error";
      if (nameIn) {
        const n = nameIn.value.trim();
        if (n.length < 2) { msg.textContent = "Enter a name (at least 2 characters)."; nameIn.focus(); return; }
        if (reservedName(n)) { msg.textContent = "That name is reserved — please pick another."; nameIn.focus(); return; }
        setGuestName(n);
      }
      if (!text) { msg.textContent = "Write a message first."; return; }
      const spam = spamCheck(text); if (spam) { msg.textContent = spam; return; }
      btn.disabled = true; msg.className = "form-msg"; msg.textContent = "Sending…";
      try {
        await ensureGuest();
        if (session.banned) throw Object.assign(new Error("banned"), { banned: true });
        const key = push(ref(db, path)).key;
        const entry = { uid: session.user.uid, name: displayName(), message: text, time: serverTimestamp() };
        const photo = isGuest() ? null : session.profile?.photoURL; if (typeof photo === "string" && photo.startsWith("https://")) entry.photoURL = photo;
        // Clear now (the list updates instantly); put the text back if the server refuses it.
        ta.value = ""; count.textContent = `0 / ${MAX}`;
        try { await update(ref(db), { [`${path}/${key}`]: entry, [`rateLimits/${session.user.uid}/comment`]: serverTimestamp() }); }
        catch (err) { if (!ta.value) { ta.value = text; count.textContent = `${text.length} / ${MAX}`; } throw err; }
        msg.className = "form-msg success"; msg.textContent = "✦ Message received by the shadows.";
      } catch (err) {
        console.warn(err);
        msg.className = "form-msg error";
        msg.textContent = err?.banned ? "You can't post here right now."
          : err?.code === "auth/operation-not-allowed" ? "Posting isn't switched on yet — please try again later."
          : isDenied(err) ? "Please wait a few seconds between messages." : "Couldn't send. Check your connection and try again.";
      } finally { btn.disabled = false; }
    } },
      guest
        ? h("div", { class: "row center gap" }, h("label", { class: "muted small", for: "commentName" }, "Posting as"), nameIn)
        : h("div", { class: "row center gap" }, h("img", { class: "avatar avatar-md", alt: "", src: avatarSrc(s.profile || { displayName: displayName() }, s.user.uid) }),
            h("span", { class: "muted small" }, "Posting as ", h("strong", {}, displayName()))),
      ta, h("div", { class: "row between center gap" }, count, btn), msg);
    formWrap.append(form);
  }

  function renderList() {
    const entries = Object.entries(data).sort((a, b) => (b[1].time || 0) - (a[1].time || 0));
    listEl.replaceChildren();
    if (!entries.length) { listEl.append(h("div", { class: "empty" }, "No messages yet — be the first.")); return; }
    for (const [id, c] of entries) {
      const mine = session.user && c.uid === session.user.uid;
      const actions = h("div", { class: "comment-actions" });
      if (mine) actions.append(
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Edit your message", title: "Edit", html: icon("edit"), onclick: async () => {
          const v = await dialog({ title: "Edit message", input: { value: c.message, multiline: true, maxlength: MAX }, okText: "Save" });
          if (v == null || !v.trim() || v.trim() === c.message) return;
          update(ref(db, `${path}/${id}`), { message: v.trim().slice(0, MAX), edited: serverTimestamp() }).catch(() => toast("Couldn't edit.", "error"));
        } }));
      if (mine || session.isAdmin) actions.append(
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Delete message", title: "Delete", html: icon("trash"), onclick: async () => {
          if (!await dialog({ title: "Delete this message?", okText: "Delete", danger: true })) return;
          remove(ref(db, `${path}/${id}`)).then(() => toast("Deleted")).catch(() => toast("Couldn't delete.", "error"));
        } }));
      if (!mine) actions.append(
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Report message", title: "Report", html: icon("flag"), onclick: () => report("comment", `${path}/${id}`) }));
      const nameEl = h("span", { class: "comment-name" }, c.name || "Shadow");
      listEl.append(h("article", { class: "comment glass" },
        h("img", { class: "avatar avatar-md", alt: "", loading: "lazy", src: avatarSrc({ photoURL: c.photoURL, displayName: c.name }, c.uid || id) }),
        h("div", {},
          h("div", { class: "comment-head" }, nameEl, h("span", { class: "muted tiny" }, timeAgo(c.time), c.edited ? " · edited" : "")),
          h("p", { class: "comment-text" }, c.message || ""),
          actions)));
    }
  }

  const offData = onValue(query(ref(db, path), orderByChild("time"), limitToLast(limit)), snap => { data = snap.val() || {}; renderList(); },
    err => { console.warn(err); listEl.replaceChildren(h("div", { class: "empty" }, "Comments couldn't load right now.")); });
  let formSig = null; // rebuild the form only when who-can-post changes, never while someone is typing
  const offSession = onSession(s => {
    // a guest's invisible ID appearing on first post must not rebuild the form
    const sig = `${s.ready}|${isGuest() ? "guest" : s.user.uid}|${s.banned}`;
    if (sig !== formSig) { formSig = sig; renderForm(s); }
    renderList();
  });
  return () => { offData(); offSession(); };
}

/** File a moderation report (rate-limited server-side). */
export async function report(type, path) {
  const reason = await dialog({ title: "Report to the Founder", message: "What's wrong with this content?", input: { placeholder: "Spam, harassment, …", maxlength: 300 }, okText: "Send report" });
  if (reason == null) return;
  try {
    await ensureGuest();
    const key = push(ref(db, "reports")).key;
    await update(ref(db), {
      [`reports/${key}`]: { uid: session.user.uid, type, path, reason: reason.trim().slice(0, 300), time: serverTimestamp() },
      [`rateLimits/${session.user.uid}/report`]: serverTimestamp(),
    });
    toast("Report sent. Thank you.", "success");
  } catch { toast("Couldn't send the report — try again in a few seconds.", "error"); }
}
