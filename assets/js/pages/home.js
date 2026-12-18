/* Home: hero "play latest", latest tracks, portal icons, social links. */
import { onLibrary } from "../library.js";
import { playQueue } from "../player.js";
import { renderTrackCards } from "../tracks-ui.js";
import { h, icon } from "../util.js";
import { SOCIAL } from "../config.js";

export function init(main) {
  main.querySelectorAll("[data-icon]").forEach(s => { s.outerHTML = icon(s.dataset.icon); });
  const social = main.querySelector("#homeSocial");
  social.replaceChildren(...SOCIAL.map(s => h("a", { class: "btn btn-sm", href: s.url, target: "_blank", rel: "noopener" }, s.label)));

  const heroPlay = main.querySelector("#heroPlay");
  const grid = main.querySelector("#latestTracks");
  let cardsCleanup = () => {};
  const off = onLibrary(lib => {
    if (!lib.loaded && !lib.tracks.length) return;
    const newest = lib.tracks.slice().sort((a, b) => b.added.localeCompare(a.added));
    const featured = [...newest.filter(t => t.featured), ...newest.filter(t => !t.featured)].slice(0, 8);
    cardsCleanup(); cardsCleanup = renderTrackCards(grid, featured, "home");
    heroPlay.disabled = !newest.length;
    heroPlay.textContent = newest.length ? "Play latest" : "Music coming soon";
    heroPlay.onclick = () => playQueue(newest.map(t => t.key), 0, "latest");
  });
  return () => { off(); cardsCleanup(); };
}
