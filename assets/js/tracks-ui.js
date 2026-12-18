/* Reusable track list / track cards with live "now playing" state. */
import { h, icon, fmtTime, toast, dialog } from "./util.js";
import { player, onPlayer, playTrack, addToQueue } from "./player.js";
import { isFavorite, toggleFavorite, onUserlib, playlistList, addToPlaylist, createPlaylist } from "./userlib.js";

const eq = () => h("span", { class: "eq", "aria-hidden": "true" }, h("span"), h("span"), h("span"));

/** Ask which playlist to add a track to (or create a new one). */
export async function chooseAndAdd(key) {
  const lists = playlistList();
  const pick = await new Promise(resolve => {
    const close = v => { dlg.close(); dlg.remove(); resolve(v); };
    const dlg = h("dialog", { class: "modal glass" },
      h("div", { class: "modal-body" },
        h("h3", { class: "modal-title" }, "Add to playlist"),
        lists.length ? h("div", { class: "stack" }, ...lists.map(p => h("button", { class: "btn btn-block", type: "button", onclick: () => close(p.id) }, `${p.name} (${p.tracks.length})`)))
          : h("p", { class: "muted" }, "You don't have any playlists yet."),
        h("div", { class: "row end gap" },
          h("button", { class: "btn btn-ghost", type: "button", onclick: () => close(null) }, "Cancel"),
          h("button", { class: "btn btn-primary", type: "button", onclick: () => close("__new") }, "New playlist"))));
    dlg.addEventListener("cancel", e => { e.preventDefault(); close(null); });
    document.body.append(dlg); dlg.showModal();
  });
  if (!pick) return;
  try {
    if (pick === "__new") {
      const name = await dialog({ title: "New playlist", input: { placeholder: "Playlist name", maxlength: 60 }, okText: "Create" });
      if (!name?.trim()) return;
      await createPlaylist(name, [key]);
      toast(`Created “${name.trim()}”`, "success");
    } else {
      const added = await addToPlaylist(pick, key);
      toast(added ? "Added to playlist" : "Already in that playlist", added ? "success" : "info");
    }
  } catch (e) { console.error(e); toast("Couldn't update the playlist.", "error"); }
}

/**
 * Render a list of tracks.
 * @param {HTMLElement} root
 * @param {Array} tracks  normalized tracks
 * @param {object} opts   { context, onRemove(key, i), removeLabel, empty }
 * @returns cleanup fn
 */
export function renderTrackList(root, tracks, opts = {}) {
  root.innerHTML = "";
  if (!tracks.length) { root.append(h("div", { class: "empty" }, opts.empty || "No tracks here yet.")); return () => {}; }
  const keys = tracks.map(t => t.key);
  const ul = h("ul", { class: "tracklist" });
  const rows = tracks.map((t, i) => {
    const fav = h("button", { class: "icon-btn sm fav", type: "button", onclick: () => toggleFavorite(t.key) });
    const more = h("button", { class: "icon-btn sm hide-xs", type: "button", "aria-label": `Add ${t.title} to playlist`, title: "Add to playlist", html: icon("plus"), onclick: () => chooseAndAdd(t.key) });
    const queue = h("button", { class: "icon-btn sm hide-xs", type: "button", "aria-label": `Add ${t.title} to queue`, title: "Add to queue", html: icon("queue"), onclick: () => addToQueue(t.key) });
    const remove = opts.onRemove ? h("button", { class: "icon-btn sm", type: "button", "aria-label": opts.removeLabel || "Remove", title: opts.removeLabel || "Remove", html: icon("close"), onclick: () => opts.onRemove(t.key, i) }) : null;
    const num = h("span", { class: "trow-num" }, String(i + 1));
    const li = h("li", { class: "trow" },
      num,
      h("img", { class: "trow-art", src: t.art, alt: "", loading: "lazy", width: 48, height: 48, decoding: "async" }),
      h("button", { class: "trow-main", type: "button", "aria-label": `Play ${t.title}`, onclick: () => playTrack(t.key, keys, opts.context || "") },
        h("span", { class: "trow-title" }, t.title),
        h("span", { class: "trow-sub" }, [t.artist, t.album].filter(Boolean).join(" · "))),
      h("div", { class: "trow-actions" },
        h("span", { class: "trow-dur" }, t.duration ? fmtTime(t.duration) : ""), fav, queue, more, remove));
    ul.append(li);
    return { t, li, fav, num, i };
  });
  root.append(ul);

  const sync = () => {
    const curKey = player.queue[player.index];
    for (const r of rows) {
      const cur = r.t.key === curKey;
      r.li.classList.toggle("is-current", cur);
      r.num.replaceChildren(cur ? eq() : String(r.i + 1));
      if (cur) r.num.firstChild.classList.toggle("paused", player.status !== "playing");
      const f = isFavorite(r.t.key);
      r.fav.innerHTML = icon(f ? "heartFill" : "heart");
      r.fav.classList.toggle("on", f);
      r.fav.setAttribute("aria-label", `${f ? "Remove" : "Add"} ${r.t.title} ${f ? "from" : "to"} favorites`);
      r.fav.setAttribute("aria-pressed", f);
    }
  };
  const u1 = onPlayer(sync), u2 = onUserlib(sync);
  return () => { u1(); u2(); };
}

/** Grid of artwork cards. */
export function renderTrackCards(root, tracks, context = "") {
  root.innerHTML = "";
  if (!tracks.length) { root.append(h("div", { class: "empty" }, "Legendary music is coming soon. Follow on Spotify or YouTube to be first to hear it.")); return () => {}; }
  const keys = tracks.map(t => t.key);
  const cards = tracks.map(t => {
    const btn = h("span", { class: "icon-btn play-btn tcard-play", "aria-hidden": "true", html: icon("play") });
    const card = h("button", { class: "tcard lift", type: "button", "aria-label": `Play ${t.title}`, onclick: () => playTrack(t.key, keys, context) },
      h("span", { class: "tcard-art" }, h("img", { src: t.art, alt: "", loading: "lazy", decoding: "async", width: 300, height: 300 }), btn),
      h("span", { class: "tcard-title" }, t.title),
      h("span", { class: "tcard-sub" }, t.album || t.artist));
    root.append(card);
    return { t, card, btn };
  });
  return onPlayer(() => {
    const curKey = player.queue[player.index];
    for (const c of cards) {
      const cur = c.t.key === curKey, playing = cur && player.status === "playing";
      c.card.classList.toggle("is-current", cur);
      c.btn.innerHTML = icon(playing ? "pause" : "play");
    }
  });
}
