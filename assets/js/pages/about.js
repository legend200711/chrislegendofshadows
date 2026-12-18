/* About: typewriter story (skippable, reduced-motion aware), live stats, socials, contact. */
import { onLibrary } from "../library.js";
import { db, ref, onValue } from "../firebase.js";
import { h, icon, prefersReducedMotion } from "../util.js";
import { SOCIAL, STATIC_GALLERY } from "../config.js";
import { openLiveChat } from "../app.js";

export function init(main) {
  main.querySelectorAll("#values li").forEach(li => li.insertAdjacentHTML("afterbegin", icon("bolt")));
  main.querySelector("#aboutSocial").replaceChildren(...SOCIAL.map(s => h("a", { class: "chip", href: s.url, target: "_blank", rel: "noopener" }, s.label)));
  main.querySelector("#contactBtn").onclick = openLiveChat;

  // Typewriter — the full text is already in the HTML (SEO / no-JS); we re-type it for effect.
  const story = main.querySelector("#story");
  let timer = null;
  if (!prefersReducedMotion() && !sessionStorage.getItem("cls.storySeen")) {
    const full = story.textContent;
    story.textContent = ""; story.classList.add("typing-caret");
    story.title = "Click to show the full story";
    let i = 0;
    const finish = () => { clearTimeout(timer); story.textContent = full; story.classList.remove("typing-caret"); sessionStorage.setItem("cls.storySeen", "1"); };
    const step = () => { if (i >= full.length) return finish(); story.textContent += full.slice(i, i += 3); timer = setTimeout(step, 22); };
    story.addEventListener("click", finish, { once: true });
    step();
  }

  const off = onLibrary(lib => { if (lib.loaded) main.querySelector("#statTracks").textContent = lib.tracks.length; });
  const offG = onValue(ref(db, "gallery"), s => {
    main.querySelector("#statImages").textContent = STATIC_GALLERY.length + Object.keys(s.val() || {}).length;
  }, () => {});
  return () => { off(); offG(); clearTimeout(timer); };
}
