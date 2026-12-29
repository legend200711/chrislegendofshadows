/* The big player and the "Up next" queue, both shown on the Music page. */
import { player, onPlayer, onTick, audioElement as audio, currentTrack, toggle, next, prev, seek,
  setVolume, toggleMute, toggleShuffle, cycleRepeat, playQueue, jumpTo, removeFromQueue } from "./player.js";
import { library, onLibrary, getTrack } from "./library.js";
import { isFavorite, toggleFavorite, onUserlib } from "./userlib.js";
import { chooseAndAdd } from "./tracks-ui.js";
import { h, icon, fmtTime, safeUrl } from "./util.js";
import { DEFAULT_ART, ARTIST } from "./config.js";

/** Large artwork, seek bar with buffering and all controls. Returns a cleanup function. */
export function mountNowPlaying(root) {
  root.innerHTML = `
    <section class="glass card-glow now-card" aria-label="Now playing">
      <div class="now-art-wrap paused"><img class="now-art" alt="" src="${DEFAULT_ART}" width="340" height="340"></div>
      <div><p class="now-title">Select a track</p><p class="now-sub">${ARTIST}</p></div>
      <div class="player-error" role="alert" hidden></div>
      <div class="seek">
        <div class="seek-bar" role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">
          <div class="seek-track"><span class="seek-buf"></span><span class="seek-fill"></span></div>
          <span class="seek-thumb"></span>
        </div>
        <div class="seek-times"><span class="t-cur">0:00</span><span class="t-dur">0:00</span></div>
      </div>
      <div class="now-controls">
        <button class="icon-btn b-shuffle" aria-label="Shuffle" aria-pressed="false">${icon("shuffle")}</button>
        <button class="icon-btn b-prev" aria-label="Previous track">${icon("prev")}</button>
        <button class="icon-btn play-btn b-play" aria-label="Play">${icon("play")}</button>
        <button class="icon-btn b-next" aria-label="Next track">${icon("next")}</button>
        <button class="icon-btn b-repeat" aria-label="Repeat: off">${icon("repeat")}</button>
      </div>
      <div class="now-secondary">
        <button class="icon-btn b-fav" aria-label="Add to favorites">${icon("heart")}</button>
        <button class="icon-btn b-add" aria-label="Add to playlist">${icon("plus")}</button>
        <div class="now-vol"><button class="icon-btn b-mute" aria-label="Mute">${icon("volume")}</button>
          <input class="range b-vol" type="range" min="0" max="100" aria-label="Volume"></div>
      </div>
      <p class="muted tiny now-keys">Shortcuts: Space play/pause · Shift+←/→ prev/next · M mute</p>
    </section>`;
  const $ = s => root.querySelector(s);
  $(".b-play").onclick = toggle; $(".b-prev").onclick = prev; $(".b-next").onclick = () => next();
  $(".b-shuffle").onclick = toggleShuffle; $(".b-repeat").onclick = cycleRepeat; $(".b-mute").onclick = toggleMute;
  $(".b-vol").oninput = e => setVolume(e.target.value / 100);
  $(".b-fav").onclick = () => { const t = currentTrack(); if (t) toggleFavorite(t.key); };
  $(".b-add").onclick = () => { const t = currentTrack(); if (t) chooseAndAdd(t.key); };

  /* Seek bar: pointer drag + keyboard */
  const bar = $(".seek-bar");
  let dragging = false;
  const pctFrom = e => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  bar.addEventListener("pointerdown", e => { dragging = true; bar.setPointerCapture(e.pointerId); paintPct(pctFrom(e)); });
  bar.addEventListener("pointermove", e => { if (dragging) paintPct(pctFrom(e)); });
  bar.addEventListener("pointerup", e => { if (!dragging) return; dragging = false; seek(pctFrom(e) * (audio.duration || 0)); });
  bar.addEventListener("keydown", e => {
    const step = e.shiftKey ? 15 : 5;
    if (e.key === "ArrowRight") { e.preventDefault(); seek(audio.currentTime + step); }
    if (e.key === "ArrowLeft") { e.preventDefault(); seek(audio.currentTime - step); }
    if (e.key === "Home") { e.preventDefault(); seek(0); }
    if (e.key === "End") { e.preventDefault(); seek((audio.duration || 0) - 1); }
  });
  function paintPct(p) {
    $(".seek-fill").style.transform = `scaleX(${p})`;
    $(".seek-thumb").style.left = `${p * 100}%`;
    $(".t-cur").textContent = fmtTime(p * (audio.duration || 0));
  }
  function renderTime() {
    const d = audio.duration || currentTrack()?.duration || 0;
    if (!dragging) paintPct(d ? audio.currentTime / d : 0);
    $(".t-cur").textContent = fmtTime(audio.currentTime);
    $(".t-dur").textContent = fmtTime(d);
    bar.setAttribute("aria-valuemax", Math.round(d)); bar.setAttribute("aria-valuenow", Math.round(audio.currentTime));
    bar.setAttribute("aria-valuetext", `${fmtTime(audio.currentTime)} of ${fmtTime(d)}`);
    try { const b = audio.buffered; if (b.length && d) $(".seek-buf").style.transform = `scaleX(${b.end(b.length - 1) / d})`; } catch { /* ignore */ }
  }

  function render() {
    const t = currentTrack();
    const playing = player.status === "playing" || player.status === "loading";
    $(".now-title").textContent = t ? t.title : (library.tracks.length ? "Select a track" : "Legendary music coming soon");
    $(".now-sub").textContent = t ? [t.artist || ARTIST, t.album].filter(Boolean).join(" · ") : ARTIST;
    const art = safeUrl(t?.art, DEFAULT_ART);
    if ($(".now-art").getAttribute("src") !== art) $(".now-art").src = art;
    $(".now-art-wrap").classList.toggle("paused", player.status !== "playing");
    $(".b-play").innerHTML = icon(playing ? "pause" : "play");
    $(".b-play").setAttribute("aria-label", playing ? "Pause" : "Play");
    $(".b-play").classList.toggle("is-loading", player.status === "loading");
    $(".b-shuffle").classList.toggle("on", player.shuffle); $(".b-shuffle").setAttribute("aria-pressed", player.shuffle);
    $(".b-repeat").innerHTML = icon(player.repeat === "one" ? "repeat1" : "repeat");
    $(".b-repeat").classList.toggle("on", player.repeat !== "off");
    $(".b-repeat").setAttribute("aria-label", `Repeat: ${player.repeat}`);
    $(".b-mute").innerHTML = icon(player.muted || player.volume === 0 ? "mute" : "volume");
    $(".b-vol").value = player.muted ? 0 : Math.round(player.volume * 100);
    const fav = t && isFavorite(t.key);
    $(".b-fav").innerHTML = icon(fav ? "heartFill" : "heart"); $(".b-fav").classList.toggle("on", !!fav);
    $(".b-fav").setAttribute("aria-label", fav ? "Remove from favorites" : "Add to favorites");
    const err = $(".player-error"); err.hidden = player.status !== "error"; err.textContent = player.error || "";
    renderTime();
  }

  const offs = [onPlayer(render), onUserlib(render), onLibrary(render), onTick(renderTime)];

  // The mini player repeats these controls, so hide it while the big ones are on screen.
  const io = new IntersectionObserver(es => document.body.classList.toggle("big-player-visible", es.at(-1).isIntersecting), { threshold: .5 });
  io.observe($(".now-controls"));

  return () => { offs.forEach(f => f()); io.disconnect(); document.body.classList.remove("big-player-visible"); };
}

/** The queue: jump to a track or remove it. Returns a cleanup function. */
export function mountQueue(root) {
  const count = h("span", { class: "muted small q-count" });
  const list = h("ol", { class: "tracklist q-list" });
  root.replaceChildren(h("div", { class: "q-head" }, h("h2", { style: { margin: 0 } }, "Up next"), count), list);

  let lastQueueSig = "";
  function render() {
    const sig = player.queue.join() + "|" + player.index + "|" + library.tracks.length;
    if (sig === lastQueueSig) return;
    lastQueueSig = sig;
    list.innerHTML = "";
    if (!player.queue.length) {
      const all = library.tracks;
      count.textContent = "";
      list.append(h("li", { class: "empty" }, all.length ? "The queue is empty." : "No tracks yet.", " ",
        all.length ? h("button", { class: "btn btn-sm btn-primary", type: "button", onclick: () => playQueue(all.map(t => t.key), 0, "library") }, "Play the full library") : null));
      return;
    }
    count.textContent = `${player.queue.length} in queue`;
    player.queue.forEach((key, i) => {
      const t = getTrack(key); if (!t) return;
      const cur = i === player.index;
      list.append(h("li", { class: `trow${cur ? " is-current" : ""}` },
        h("span", { class: "trow-num" }, cur ? "▶" : String(i + 1)),
        h("img", { class: "trow-art", src: t.art, alt: "", loading: "lazy", width: 48, height: 48 }),
        h("button", { class: "trow-main", type: "button", onclick: () => jumpTo(i), "aria-label": `Play ${t.title}` },
          h("span", { class: "trow-title" }, t.title), h("span", { class: "trow-sub" }, t.album || t.artist)),
        h("div", { class: "trow-actions" },
          h("span", { class: "trow-dur" }, t.duration ? fmtTime(t.duration) : ""),
          cur ? null : h("button", { class: "icon-btn sm", type: "button", "aria-label": `Remove ${t.title} from queue`, html: icon("close"), onclick: () => removeFromQueue(i) }))));
    });
    const cur = list.querySelector(".is-current"); // scroll inside the list only (never the page)
    if (cur) list.scrollTop = Math.max(0, cur.offsetTop - 60);
  }

  const offs = [onPlayer(render), onLibrary(render)];
  return () => offs.forEach(f => f());
}
