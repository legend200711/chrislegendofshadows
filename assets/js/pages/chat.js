/* Shadow Chat — real-time rooms with presence, reactions, edit/delete own messages,
 * reporting, and Founder moderation (delete any, ban). All permissions enforced in firebase-rules.json. */
import { db, ref, query, orderByChild, limitToLast, onValue, update, set, remove, push,
  serverTimestamp, onDisconnect } from "../firebase.js";
import { onSession, session, displayName, isGuest, guestName, setGuestName, ensureGuest, reservedName } from "../auth.js";
import { report } from "../comments.js";
import { h, icon, toast, dialog, avatarSrc, spamCheck, timeAgo, isDenied } from "../util.js";
import { CHAT_ROOMS } from "../config.js";

const MAX = 500;
const REACTIONS = { fire: "🔥", laugh: "😂", skull: "💀", heart: "❤️", bolt: "⚡" };
const EMOJIS = ["💀", "🔥", "😂", "😈", "👻", "💯", "❤️", "⚡", "🥶", "👑", "🐺", "🌙", "🎧", "🎶", "⚔️", "🖤", "💙", "💚"];

export function init(main) {
  const root = main.querySelector("#chatRoot");
  let room = sessionStorage.getItem("cls.chatRoom") || "LOBBY";
  if (!CHAT_ROOMS.some(r => r.id === room)) room = "LOBBY";
  let msgs = {}, reactions = {}, presence = {};
  let offMsgs = () => {}, offReacts = () => {}, offPresence = () => {}, leavePresence = () => {};
  let heartbeat = null, atBottom = true, unread = 0;
  let closePop = () => {};
  const onDocClick = () => closePop();
  document.addEventListener("click", onDocClick);

  /* ── Layout ── */
  const roomBtns = CHAT_ROOMS.map(r => h("button", { class: "room-btn", type: "button", "data-room": r.id, onclick: () => switchRoom(r.id) },
    h("strong", {}, `# ${r.label}`), h("small", {}, r.desc)));
  const onlineList = h("ul", { class: "online-list", "aria-label": "Online in this room" });
  const onlineCount = h("span", { class: "badge badge-green" }, "0");
  const roomTabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Rooms" },
    ...CHAT_ROOMS.map(r => h("button", { class: "chip", type: "button", role: "tab", "data-room": r.id, onclick: () => switchRoom(r.id) }, `# ${r.label}`)));
  const feed = h("div", { class: "chat-feed", role: "log", "aria-live": "polite", "aria-label": "Messages" });
  const pill = h("button", { class: "btn btn-sm btn-primary new-pill", type: "button", hidden: true, onclick: () => scrollBottom(true) }, "New messages ↓");
  const composeWrap = h("div");
  root.replaceChildren(
    h("aside", { class: "glass chat-side" },
      h("p", { class: "eyebrow" }, "Rooms"), h("div", { class: "stack", style: { marginTop: 0 } }, ...roomBtns),
      h("div", { class: "row between center" }, h("p", { class: "eyebrow", style: { margin: 0 } }, "Online now"), onlineCount),
      onlineList),
    h("section", { class: "glass chat-main", style: { position: "relative" } },
      h("div", { class: "chat-top" }, roomTabs, h("span", { class: "muted small mobile-online" })),
      feed, composeWrap, pill));
  const mobileOnline = root.querySelector(".mobile-online");

  // Touch screens have no hover: tap a message to show its react / edit / report buttons.
  let openKey = null;
  feed.addEventListener("click", e => {
    if (e.target.closest("button, a")) return;
    const m = e.target.closest(".msg[data-key]"); if (!m) return;
    openKey = openKey === m.dataset.key ? null : m.dataset.key;
    feed.querySelectorAll(".msg.tools-open").forEach(x => x.classList.remove("tools-open"));
    if (openKey) m.classList.add("tools-open");
  });
  feed.addEventListener("scroll", () => {
    atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    if (atBottom) { unread = 0; pill.hidden = true; }
  }, { passive: true });
  function scrollBottom(smooth) { feed.scrollTo({ top: feed.scrollHeight, behavior: smooth ? "smooth" : "auto" }); unread = 0; pill.hidden = true; }

  /* ── Compose ── */
  function renderCompose(s) {
    composeWrap.replaceChildren();
    if (s.banned) { composeWrap.append(h("div", { class: "chat-gate muted" }, "You've been restricted from chatting.")); return; }
    // Guests chat by just choosing a name (remembered on this device) — no sign-in screen.
    nameIn = isGuest() ? h("input", { class: "field chat-name", id: "chatName", maxlength: 40, autocomplete: "nickname", placeholder: "Your name",
      "aria-label": "Your name", value: guestName(), onchange: () => { const n = nameIn.value.trim(); if (n.length >= 2 && !reservedName(n)) { setGuestName(n); joinPresence(); } } }) : null;
    if (nameIn) composeWrap.append(h("div", { class: "chat-as row center gap-sm" }, h("label", { class: "muted small", for: "chatName" }, "Chatting as"), nameIn));
    const ta = h("textarea", { class: "field grow", rows: 1, maxlength: MAX, placeholder: `Message #${room.toLowerCase()}…`, "aria-label": "Message" });
    const pop = h("div", { class: "emoji-pop glass", hidden: true },
      ...EMOJIS.map(e => h("button", { type: "button", "aria-label": `Insert ${e}`, onclick: () => { insert(ta, e); pop.hidden = true; ta.focus(); } }, e)));
    const emojiBtn = h("button", { class: "icon-btn", type: "button", "aria-label": "Emoji", html: icon("smile"), onclick: e => { e.stopPropagation(); pop.hidden = !pop.hidden; } });
    const sendBtn = h("button", { class: "icon-btn play-btn", type: "submit", "aria-label": "Send", html: icon("send"), style: { width: "44px", height: "44px" } });
    const form = h("form", { class: "chat-compose", onsubmit: e => { e.preventDefault(); send(ta, sendBtn); } }, ta, emojiBtn, sendBtn, pop);
    ta.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(120, ta.scrollHeight) + "px"; });
    closePop = () => { pop.hidden = true; };
    composeWrap.append(form);
  }
  function insert(ta, text) {
    const [a, b] = [ta.selectionStart ?? ta.value.length, ta.selectionEnd ?? ta.value.length];
    ta.value = (ta.value.slice(0, a) + text + ta.value.slice(b)).slice(0, MAX);
    ta.selectionStart = ta.selectionEnd = a + text.length;
  }

  let lastSent = "", nameIn = null;
  async function send(ta, btn) {
    const text = ta.value.trim();
    if (!text) return;
    if (nameIn) {
      const n = nameIn.value.trim();
      if (n.length < 2) { toast("Choose a name first (at least 2 characters).", "error"); return nameIn.focus(); }
      if (reservedName(n)) { toast("That name is reserved — please pick another.", "error"); return nameIn.focus(); }
      setGuestName(n);
    }
    const spam = spamCheck(text);
    if (spam) return toast(spam, "error");
    if (text === lastSent) return toast("You just sent that.", "info");
    btn.disabled = true;
    try {
      if (!session.user) await ensureGuest(); // presence joins via the session listener
      if (session.banned) { toast("You've been restricted from chatting.", "error"); return; }
      const key = push(ref(db, `rooms/${room}/messages`)).key;
      const m = { uid: session.user.uid, name: displayName(), message: text.slice(0, MAX), time: serverTimestamp() };
      if (session.profile?.photoURL?.startsWith("https://")) m.photoURL = session.profile.photoURL;
      // Clear now (the message appears instantly); put the text back if the server refuses it.
      ta.value = ""; ta.style.height = "auto";
      const write = update(ref(db), { [`rooms/${room}/messages/${key}`]: m, [`rateLimits/${session.user.uid}/chat`]: serverTimestamp() });
      scrollBottom(false);
      await write;
      lastSent = text;
    } catch (e) {
      console.warn(e);
      if (!ta.value) ta.value = text;
      toast(e?.code === "auth/operation-not-allowed" ? "Chat isn't switched on yet — please try again later." : isDenied(e) ? "Slow down — wait a moment between messages." : "Message failed to send. Check your connection.", "error");
    } finally { btn.disabled = false; ta.focus(); }
  }

  /* ── Messages ── */
  let renderQueued = false;
  function queueRender() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; renderFeed(); }); } }

  function renderFeed() {
    const wasBottom = atBottom;
    const entries = Object.entries(msgs).sort((a, b) => (a[1].time || 0) - (b[1].time || 0));
    feed.replaceChildren();
    if (!entries.length) feed.append(h("div", { class: "empty", style: { margin: "auto" } }, `No messages in #${room.toLowerCase()} yet. Say hello!`));
    let prev = null;
    for (const [key, m] of entries) {
      const mine = !!session.user && m.uid === session.user.uid;
      const cont = prev && prev.uid && prev.uid === m.uid && (m.time - prev.time) < 5 * 60 * 1000;
      prev = m;
      const tools = h("div", { class: "msg-tools" });
      if (!session.banned) {
        for (const [id, emo] of Object.entries(REACTIONS).slice(0, 3))
          tools.append(h("button", { class: "icon-btn sm", type: "button", "aria-label": `React ${emo}`, onclick: () => react(key, id) }, emo));
      }
      if (mine) tools.append(
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Edit message", html: icon("edit"), onclick: () => editMsg(key, m) }));
      if (mine || session.isAdmin) tools.append(
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Delete message", html: icon("trash"), onclick: () => deleteMsg(key) }));
      if (!mine) tools.append(
        h("button", { class: "icon-btn sm", type: "button", "aria-label": "Report message", html: icon("flag"), onclick: () => report("chat", `rooms/${room}/messages/${key}`) }));
      if (session.isAdmin && m.uid && !mine) tools.append(
        h("button", { class: "icon-btn sm", type: "button", "aria-label": `Ban ${m.name}`, title: "Ban user", onclick: () => banUser(m.uid, m.name) }, "⛔"));

      const r = reactions[key] || {};
      const reacts = h("div", { class: "reactions" }, ...Object.entries(REACTIONS).filter(([id]) => r[id] && Object.keys(r[id]).length).map(([id, emo]) => {
        const users = Object.keys(r[id]); const me = session.user && users.includes(session.user.uid);
        return h("button", { class: `react${me ? " mine" : ""}`, type: "button", "aria-pressed": me, "aria-label": `${emo} ${users.length}`, onclick: () => react(key, id) }, emo, String(users.length));
      }));
      const name = h("span", { class: "msg-name" }, m.name || "Shadow");
      feed.append(h("div", { class: `msg${mine ? " mine" : ""}${cont ? " cont" : ""}${key === openKey ? " tools-open" : ""}`, "data-key": key },
        h("img", { class: "avatar avatar-sm", alt: "", loading: "lazy", src: avatarSrc({ photoURL: m.photoURL, displayName: m.name }, m.uid || key) }),
        h("div", { style: { minWidth: 0 } },
          h("div", { class: "msg-head" }, name, h("time", { class: "muted tiny", datetime: new Date(m.time || 0).toISOString(), title: new Date(m.time || 0).toLocaleString() }, timeAgo(m.time)),
            m.edited ? h("span", { class: "muted tiny" }, "(edited)") : null),
          h("div", { class: "msg-text" }, m.message || ""),
          reacts),
        tools));
    }
    if (wasBottom) scrollBottom(false);
  }

  async function react(key, id) {
    try { await ensureGuest(); } catch { return toast("Couldn't react.", "error"); }
    if (session.banned) return;
    const r = ref(db, `rooms/${room}/reactions/${key}/${id}/${session.user.uid}`);
    const has = reactions[key]?.[id]?.[session.user.uid];
    (has ? remove(r) : set(r, true)).catch(() => toast("Couldn't react.", "error"));
  }
  async function editMsg(key, m) {
    const v = await dialog({ title: "Edit message", input: { value: m.message, multiline: true, maxlength: MAX }, okText: "Save" });
    if (v == null || !v.trim() || v.trim() === m.message) return;
    update(ref(db, `rooms/${room}/messages/${key}`), { message: v.trim().slice(0, MAX), edited: serverTimestamp() }).catch(() => toast("Couldn't edit.", "error"));
  }
  async function deleteMsg(key) {
    if (!await dialog({ title: "Delete this message?", okText: "Delete", danger: true })) return;
    try {
      // One atomic write: the rules check message ownership against the data *before* the delete.
      await update(ref(db), { [`rooms/${room}/messages/${key}`]: null, [`rooms/${room}/reactions/${key}`]: null });
    } catch { toast("Couldn't delete.", "error"); }
  }
  async function banUser(uid, name) {
    const reason = await dialog({ title: `Ban ${name}?`, message: "They will no longer be able to chat, comment or react. You can unban from the dashboard.", input: { placeholder: "Reason (optional)", maxlength: 300 }, okText: "Ban", danger: true });
    if (reason == null) return;
    set(ref(db, `moderation/bans/${uid}`), { time: Date.now(), reason: reason.slice(0, 300), name: String(name || "").slice(0, 40) })
      .then(() => toast(`${name} banned`, "success")).catch(() => toast("Ban failed.", "error"));
  }

  /* ── Presence ── */
  function renderOnline() {
    const now = Date.now();
    const list = Object.entries(presence).filter(([, p]) => now - (p.ts || 0) < 5 * 60 * 1000);
    onlineCount.textContent = String(list.length);
    mobileOnline.textContent = `${list.length} online`;
    onlineList.replaceChildren(...(list.length ? list.map(([uid, p]) => h("li", {},
      h("span", { class: "dot" }), h("img", { class: "avatar", style: { width: "26px", height: "26px" }, alt: "", src: avatarSrc({ photoURL: p.photoURL, displayName: p.name }, uid) }),
      h("span", {}, p.name))) : [h("li", { class: "muted small" }, "Nobody here yet — say hello!")]));
  }
  function joinPresence() {
    leavePresence();
    const s = session;
    if (!s.user) return; // guests appear once they've chatted (that's when their guest ID is created)
    const pRef = ref(db, `rooms/${room}/presence/${s.user.uid}`);
    const write = () => {
      const p = { name: displayName(), ts: serverTimestamp() };
      if (!isGuest() && s.profile?.photoURL?.startsWith("https://")) p.photoURL = s.profile.photoURL;
      set(pRef, p).catch(() => {});
    };
    onDisconnect(pRef).remove().catch(() => {});
    write();
    heartbeat = setInterval(write, 2 * 60 * 1000);
    const vis = () => { if (document.visibilityState === "visible") write(); };
    document.addEventListener("visibilitychange", vis);
    leavePresence = () => {
      clearInterval(heartbeat); document.removeEventListener("visibilitychange", vis);
      remove(pRef).catch(() => {}); onDisconnect(pRef).cancel().catch(() => {});
      leavePresence = () => {};
    };
  }

  function switchRoom(id) {
    room = id; sessionStorage.setItem("cls.chatRoom", id);
    root.querySelectorAll("[data-room]").forEach(b => { const on = b.dataset.room === id; b.classList.toggle("active", on); if (b.getAttribute("role") === "tab") b.setAttribute("aria-selected", on); });
    offMsgs(); offReacts(); offPresence();
    msgs = {}; reactions = {}; presence = {}; atBottom = true;
    feed.replaceChildren(h("div", { class: "spinner" }));
    offMsgs = onValue(query(ref(db, `rooms/${room}/messages`), orderByChild("time"), limitToLast(150)), snap => {
      const before = Object.keys(msgs).length;
      msgs = snap.val() || {};
      if (!atBottom && Object.keys(msgs).length > before) { unread++; pill.hidden = false; }
      queueRender();
    }, err => { console.warn(err); feed.replaceChildren(h("div", { class: "empty" }, "Chat couldn't load. Check your connection and refresh.")); });
    offReacts = onValue(ref(db, `rooms/${room}/reactions`), snap => { reactions = snap.val() || {}; queueRender(); }, () => {});
    offPresence = onValue(ref(db, `rooms/${room}/presence`), snap => { presence = snap.val() || {}; renderOnline(); }, () => {});
    joinPresence();
    renderCompose(session);
  }

  let composeSig = null; // rebuild the composer only when who-can-post changes, never mid-typing
  let presenceSig = null;
  const offSession = onSession(s => {
    // a guest's invisible ID appearing on first message must not rebuild the composer
    const sig = `${s.ready}|${isGuest() ? "guest" : s.user.uid}|${s.banned}`;
    if (sig !== composeSig) { composeSig = sig; renderCompose(s); }
    const pSig = `${s.user?.uid}|${s.profile?.displayName}|${s.profile?.photoURL}`;
    if (pSig !== presenceSig) { presenceSig = pSig; joinPresence(); }
    queueRender();
  });
  switchRoom(room);
  const tick = setInterval(() => { renderOnline(); }, 60 * 1000);
  return () => { offMsgs(); offReacts(); offPresence(); offSession(); leavePresence(); clearInterval(tick); document.removeEventListener("click", onDocClick); };
}
