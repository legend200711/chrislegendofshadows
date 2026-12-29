/* Music page: the big player, plus the library with search/sort/album filter, favorites, recently played, playlists, streaming embeds. */
import { library, onLibrary, searchTracks, getTrack, defaultSort } from "../library.js";
import { playQueue } from "../player.js";
import { onUserlib, userlib, recentKeys, clearRecent, playlistList, createPlaylist, renamePlaylist,
  deletePlaylist, setPlaylistTracks } from "../userlib.js";
import { onSession } from "../auth.js";
import { renderTrackList } from "../tracks-ui.js";
import { h, icon, debounce, dialog, toast, prefersReducedMotion } from "../util.js";
import { mountNowPlaying, mountQueue } from "../now-playing.js";
import { SOCIAL } from "../config.js";

const TABS = ["all", "queue", "favorites", "recent", "playlists", "stream"];

export function init(main) {
  const view = main.querySelector("#musicView");
  const tabs = main.querySelector("#musicTabs");
  const player = main.querySelector("#player");
  const offPlayer = mountNowPlaying(player);
  let tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "all";
  let q = "", sort = "default", album = "";
  let listCleanup = () => {};
  let signedIn = false;
  let refreshAll = null; // set while the "all" view is mounted: refreshes the list without rebuilding inputs

  const setTab = t => {
    tab = t;
    tabs.querySelectorAll("[data-tab]").forEach(b => {
      const on = b.dataset.tab === t;
      b.classList.toggle("active", on); b.setAttribute("aria-selected", on);
    });
    history.replaceState(history.state, "", t === "all" ? location.pathname : `#${t}`);
    render();
  };
  tabs.addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) setTab(b.dataset.tab); });

  function sorted(tracks) {
    const list = tracks.slice();
    if (sort === "newest") list.sort((a, b) => b.added.localeCompare(a.added));
    else if (sort === "oldest") list.sort((a, b) => a.added.localeCompare(b.added));
    else if (sort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === "duration") list.sort((a, b) => b.duration - a.duration);
    else list.sort(defaultSort);
    return list;
  }

  function header(title, count, actions = []) {
    return h("div", { class: "row between center gap", style: { marginBottom: "10px" } },
      h("div", {}, h("h2", { style: { margin: 0 } }, title), h("span", { class: "muted small" }, count)),
      h("div", { class: "row gap-sm" }, ...actions));
  }
  const playAllBtn = (tracks, ctx) => h("button", { class: "btn btn-primary btn-sm", type: "button", disabled: !tracks.length,
    onclick: () => playQueue(tracks.map(t => t.key), 0, ctx) }, h("span", { html: icon("play") }), "Play all");
  const shuffleBtn = (tracks, ctx) => h("button", { class: "btn btn-sm", type: "button", disabled: !tracks.length,
    onclick: () => { const k = tracks.map(t => t.key).sort(() => Math.random() - .5); playQueue(k, 0, ctx); } }, h("span", { html: icon("shuffle") }), "Shuffle");

  function renderAll() {
    const search = h("div", { class: "search-box" }, h("span", { html: icon("search") }),
      h("input", { class: "field", type: "search", placeholder: "Search title, album, genre…", value: q, "aria-label": "Search tracks",
        oninput: e => { q = e.target.value; debouncedList(); } }));
    const sortSel = h("select", { class: "field", "aria-label": "Sort", onchange: e => { sort = e.target.value; renderListOnly(); } },
      ...[["default", "Featured order"], ["newest", "Newest"], ["oldest", "Oldest"], ["title", "A–Z"], ["duration", "Longest"]]
        .map(([v, l]) => h("option", { value: v, selected: v === sort }, l)));
    const albumSel = h("select", { class: "field", "aria-label": "Filter by album", onchange: e => { album = e.target.value; renderListOnly(); } });
    const fillAlbums = () => {
      const list = [...new Set(library.tracks.map(t => t.album).filter(Boolean))].sort();
      albumSel.replaceChildren(h("option", { value: "" }, "All albums"), ...list.map(a => h("option", { value: a, selected: a === album }, a)));
      albumSel.hidden = !list.length;
    };
    fillAlbums();
    const listRoot = h("div");
    const head = h("div");
    view.replaceChildren(head, h("div", { class: "toolbar" }, search, sortSel, albumSel), listRoot);
    const debouncedList = debounce(renderListOnly, 120);

    function renderListOnly() {
      let list = searchTracks(library.tracks, q);
      if (album) list = list.filter(t => t.album === album);
      list = sorted(list);
      head.replaceChildren(header("All tracks", `${list.length} of ${library.tracks.length} tracks`, [playAllBtn(list, "library"), shuffleBtn(list, "library")]));
      listCleanup(); listCleanup = renderTrackList(listRoot, list, {
        context: "library",
        empty: library.tracks.length ? "No tracks match your search." : (library.error ? "The library couldn't load. Check your connection and refresh." : "Legendary music is coming soon."),
      });
    }
    renderListOnly();
    refreshAll = () => { fillAlbums(); renderListOnly(); };
  }

  function renderQueue() { listCleanup = mountQueue(view); }

  function renderFavorites() {
    const list = Object.entries(userlib.favorites).sort((a, b) => b[1] - a[1]).map(([k]) => getTrack(k)).filter(Boolean);
    const listRoot = h("div");
    view.replaceChildren(header("Favorites", `${list.length} tracks${signedIn ? " · synced to your account" : " · saved on this device"}`,
      [playAllBtn(list, "favorites"), shuffleBtn(list, "favorites")]), guestNote(), listRoot);
    listCleanup = renderTrackList(listRoot, list, { context: "favorites", empty: "Tap the heart on any track to save it here." });
  }

  function renderRecent() {
    const list = recentKeys().map(getTrack).filter(Boolean);
    const listRoot = h("div");
    view.replaceChildren(header("Recently played", `${list.length} tracks`, [playAllBtn(list, "recent"),
      h("button", { class: "btn btn-sm btn-ghost", type: "button", disabled: !list.length, onclick: async () => {
        if (await dialog({ title: "Clear listening history?", okText: "Clear", danger: true })) clearRecent();
      } }, "Clear")]), listRoot);
    listCleanup = renderTrackList(listRoot, list, { context: "recent", empty: "Tracks you play will show up here." });
  }

  function renderPlaylists() {
    const lists = playlistList();
    const wrap = h("div", { class: "stack" });
    view.replaceChildren(header("Your playlists", `${lists.length} playlists`, [
      h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: async () => {
        const name = await dialog({ title: "New playlist", input: { placeholder: "Playlist name", maxlength: 60 }, okText: "Create" });
        if (name?.trim()) { await createPlaylist(name).catch(() => toast("Couldn't create playlist.", "error")); }
      } }, h("span", { html: icon("plus") }), "New playlist")]), guestNote(), wrap);
    if (!lists.length) { wrap.append(h("div", { class: "empty" }, "No playlists yet. Create one, then use the + button on any track to add it.")); return; }
    const cleanups = [];
    for (const p of lists) {
      const tracks = p.tracks.map(getTrack).filter(Boolean);
      const body = h("div");
      const card = h("div", { class: "glass playlist-card" },
        h("div", { class: "pl-head" },
          h("h3", { style: { margin: 0 }, class: "grow" }, p.name),
          h("span", { class: "muted small" }, `${tracks.length} tracks`),
          playAllBtn(tracks, `playlist:${p.id}`),
          h("button", { class: "icon-btn sm", type: "button", "aria-label": `Rename ${p.name}`, html: icon("edit"), onclick: async () => {
            const n = await dialog({ title: "Rename playlist", input: { value: p.name, maxlength: 60 }, okText: "Save" });
            if (n?.trim()) renamePlaylist(p.id, n);
          } }),
          h("button", { class: "icon-btn sm", type: "button", "aria-label": `Delete ${p.name}`, html: icon("trash"), onclick: async () => {
            if (await dialog({ title: `Delete “${p.name}”?`, message: "The tracks stay in the library.", okText: "Delete", danger: true })) deletePlaylist(p.id);
          } })),
        body);
      wrap.append(card);
      cleanups.push(renderTrackList(body, tracks, {
        context: `playlist:${p.id}`, empty: "Empty playlist — add tracks with the + button in All tracks.",
        removeLabel: "Remove from playlist",
        onRemove: key => setPlaylistTracks(p.id, p.tracks.filter(k => k !== key)),
      }));
    }
    listCleanup = () => cleanups.forEach(c => c());
  }

  function renderStream() {
    view.replaceChildren(
      header("Streaming platforms", "Official channels"),
      h("div", { class: "grid grid-2" },
        h("div", { class: "glass card" }, h("h3", {}, "YouTube"),
          h("iframe", { class: "embed embed-yt", src: "https://www.youtube-nocookie.com/embed/videoseries?list=UUE_cbs14G_QUfPOvByU1q9w", title: "YouTube uploads", loading: "lazy", allow: "encrypted-media; picture-in-picture; fullscreen", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin" })),
        h("div", { class: "glass card" }, h("h3", {}, "Spotify"),
          h("iframe", { class: "embed", style: { height: "352px" }, src: "https://open.spotify.com/embed/artist/010qnpDsNjUeyIkyV2Fnlr", title: "Spotify artist", loading: "lazy", allow: "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" }))),
      h("p", { class: "muted small", style: { marginTop: "14px" } }, "Tip: pause the Legendary Player before starting an embed so the two don’t overlap."),
      h("div", { class: "row gap-sm" }, ...SOCIAL.map(s => h("a", { class: "chip", href: s.url, target: "_blank", rel: "noopener" }, s.label))));
  }

  function guestNote() {
    return signedIn ? null : h("p", { class: "muted small" }, "Saved on this device — no account needed.");
  }

  function render() {
    // The "all" view keeps its inputs mounted: refresh its list in place so typing is never interrupted.
    if (tab === "all" && refreshAll && view.isConnected) { refreshAll(); return; }
    listCleanup(); listCleanup = () => {}; refreshAll = null;
    if (!library.loaded && !library.tracks.length && tab !== "stream" && tab !== "playlists") return;
    ({ all: renderAll, queue: renderQueue, favorites: renderFavorites, recent: renderRecent, playlists: renderPlaylists, stream: renderStream })[tab]();
  }

  const offLib = onLibrary(() => { if (refreshAll) refreshAll(); else if (tab !== "queue" || !view.querySelector(".q-list")) render(); });
  const offU = onUserlib(debounce(() => { if (tab !== "all" && tab !== "queue" && tab !== "stream") render(); }, 50));
  const offS = onSession(s => { const v = !!s.user && !s.user.isAnonymous; if (v !== signedIn) { signedIn = v; if (tab !== "all" && tab !== "queue") render(); } });
  setTab(tab);

  // Tapping the mini player while already here scrolls up to the big player.
  const toPlayer = e => {
    if (!e.target.closest?.(".mp-track") || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    player.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };
  document.addEventListener("click", toPlayer, true);
  return () => { document.removeEventListener("click", toPlayer, true); offPlayer(); offLib(); offU(); offS(); listCleanup(); };
}
