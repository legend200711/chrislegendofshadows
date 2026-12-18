/* Profiles: your own (edit name, bio, picture; listening stats) or a public view via ?u=<uid>. */
import { db, ref, onValue } from "../firebase.js";
import { onSession, session, updateMyProfile, signOut, sendVerification } from "../auth.js";
import { onUserlib, userlib, recentKeys, playlistList } from "../userlib.js";
import { getTrack, onLibrary } from "../library.js";
import { renderTrackList } from "../tracks-ui.js";
import { uploadFile, resizeImage } from "../media.js";
import { h, toast, avatarSrc, timeAgo } from "../util.js";

export function init(main) {
  const root = main.querySelector("#profileRoot");
  const viewUid = new URLSearchParams(location.search).get("u");
  const offs = [];

  if (viewUid && /^[\w-]{1,128}$/.test(viewUid)) return publicView(root, viewUid);

  let listCleanup = () => {};
  // Kept across re-renders: saving echoes the profile back, which re-renders the page.
  const saveMsg = h("p", { class: "form-msg", role: "status" });
  const render = s => {
    listCleanup(); listCleanup = () => {};
    if (!s.ready) return;
    if (!s.user || s.user.isAnonymous) {
      root.replaceChildren(h("div", { class: "auth-gate" }, h("div", { class: "glass card card-glow center-text", style: { maxWidth: "480px" } },
        h("h1", { class: "gradient-text", style: { fontSize: "1.8rem" } }, "Your Legend profile"),
        h("p", { class: "muted" }, "Sign in to set your picture and bio, chat with the community, and sync favorites and playlists across devices."),
        h("div", { class: "row gap", style: { justifyContent: "center" } },
          h("a", { class: "btn btn-primary", href: "login.html?next=profile.html" }, "Sign in"),
          h("a", { class: "btn", href: "login.html?mode=register&next=profile.html" }, "Create account")))));
      return;
    }
    const p = s.profile || { displayName: s.user.displayName || "Shadow" };
    const avatar = h("img", { class: "avatar avatar-lg", alt: "Your profile picture", src: avatarSrc(p, s.user.uid), width: 120, height: 120 });
    const fileIn = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", hidden: true, onchange: () => fileIn.files[0] && changeAvatar(fileIn.files[0]) });
    const avatarMsg = h("p", { class: "form-msg small" });

    async function changeAvatar(file) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { avatarMsg.className = "form-msg error small"; avatarMsg.textContent = "Use a JPG, PNG or WebP image."; return; }
      if (file.size > 15 * 1024 * 1024) { avatarMsg.className = "form-msg error small"; avatarMsg.textContent = "That image is too large (max 15 MB)."; return; }
      avatarMsg.className = "form-msg small"; avatarMsg.textContent = "Uploading…";
      try {
        const small = await resizeImage(file, { max: 256, square: true });
        avatar.src = URL.createObjectURL(small);
        const res = await uploadFile(small, "avatar", { name: `avatar.${small.type === "image/webp" ? "webp" : "jpg"}`, onProgress: f => { avatarMsg.textContent = `Uploading… ${Math.round(f * 100)}%`; } });
        await updateMyProfile({ photoURL: res.url });
        avatarMsg.className = "form-msg success small"; avatarMsg.textContent = "Profile picture updated.";
      } catch (e) {
        avatar.src = avatarSrc(session.profile, s.user.uid);
        avatarMsg.className = "form-msg error small"; avatarMsg.textContent = e.message || "Upload failed.";
      } finally { fileIn.value = ""; }
    }

    const nameIn = h("input", { class: "field", id: "pfName", maxlength: 40, value: p.displayName || "" });
    const bioIn = h("textarea", { class: "field", id: "pfBio", maxlength: 300, placeholder: "Tell the realm about yourself…" });
    bioIn.value = p.bio || "";
    const form = h("form", { class: "stack", onsubmit: async e => {
      e.preventDefault();
      const n = nameIn.value.trim();
      if (n.length < 2) { saveMsg.className = "form-msg error"; saveMsg.textContent = "Name must be at least 2 characters."; return; }
      saveMsg.className = "form-msg"; saveMsg.textContent = "Saving…";
      try { await updateMyProfile({ displayName: n, bio: bioIn.value.trim() }); saveMsg.className = "form-msg success"; saveMsg.textContent = "Profile saved."; }
      catch { saveMsg.className = "form-msg error"; saveMsg.textContent = "Couldn't save. Try again."; }
    } },
      h("div", {}, h("label", { class: "label", for: "pfName" }, "Display name"), nameIn),
      h("div", {}, h("label", { class: "label", for: "pfBio" }, "Bio"), bioIn),
      h("div", { class: "row between center gap" }, h("button", { class: "btn btn-primary", type: "submit" }, "Save profile"), saveMsg));

    const verify = s.user.email && !s.user.emailVerified ? h("div", { class: "glass card", style: { borderColor: "rgba(255,198,92,.5)" } },
      h("p", { style: { margin: "0 0 8px" } }, "Please verify your email address (check your inbox)."),
      h("button", { class: "btn btn-sm", type: "button", onclick: () => sendVerification().then(() => toast("Verification email sent", "success")).catch(() => toast("Couldn't send — try again later", "error")) }, "Resend verification email")) : null;

    const recentRoot = h("div");
    const stats = h("div", { class: "grid grid-3", style: { gridTemplateColumns: "repeat(3,1fr)", gap: "10px" } });
    root.replaceChildren(
      h("section", { class: "glass card-glow profile-head" },
        h("div", { class: "stack center-text", style: { alignItems: "center", display: "flex", flexDirection: "column" } }, avatar,
          h("div", { class: "row gap-sm", style: { justifyContent: "center" } },
            h("button", { class: "btn btn-sm", type: "button", onclick: () => fileIn.click() }, "Change picture"),
            p.photoURL ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => updateMyProfile({ photoURL: null }).then(() => toast("Picture removed")) }, "Remove") : null),
          fileIn, avatarMsg),
        h("div", { class: "grow" },
          h("p", { class: "eyebrow" }, s.isAdmin ? "Founder" : "Legend"),
          h("h1", { style: { fontSize: "2rem", margin: "0 0 4px" } }, p.displayName || "Shadow"),
          h("p", { class: "muted small" }, `Joined ${p.createdAt ? new Date(p.createdAt).toLocaleDateString() : "recently"} · `, h("a", { href: `profile.html?u=${s.user.uid}` }, "View public profile")),
          p.bio ? h("p", {}, p.bio) : null,
          h("div", { class: "row gap-sm" },
            s.isAdmin ? h("a", { class: "btn btn-sm btn-green", href: "music-library-admin.html" }, "Founder dashboard") : null,
            h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => signOut().then(() => toast("Signed out")) }, "Sign out")))),
      verify,
      h("div", { class: "grid grid-2", style: { marginTop: "18px" } },
        h("section", { class: "glass card" }, h("h2", {}, "Edit profile"), form),
        h("section", { class: "glass card stack" }, h("h2", {}, "Your music"), stats,
          h("a", { class: "btn btn-sm", href: "music.html#playlists" }, "Manage playlists"))),
      h("section", { class: "glass card", style: { marginTop: "18px" } }, h("h2", {}, "Recently played"), recentRoot));

    const paint = () => {
      stats.replaceChildren(
        h("div", { class: "stat glass" }, h("strong", {}, String(Object.keys(userlib.favorites).length)), h("span", { class: "muted small" }, "Favorites")),
        h("div", { class: "stat glass" }, h("strong", {}, String(playlistList().length)), h("span", { class: "muted small" }, "Playlists")),
        h("div", { class: "stat glass" }, h("strong", {}, String(Object.keys(userlib.recent).length)), h("span", { class: "muted small" }, "Recent")));
      listCleanup();
      listCleanup = renderTrackList(recentRoot, recentKeys().slice(0, 10).map(getTrack).filter(Boolean), { context: "recent", empty: "Nothing played yet — head to the music." });
    };
    paint();
    offs.push(onUserlib(paint), onLibrary(paint));
  };
  let lastProfile = null;
  const offS = onSession(s => {
    // Re-render on identity change, but not on every profile tick while the user is typing.
    const sig = `${s.user?.uid}|${s.profile?.displayName}|${s.profile?.photoURL}|${s.profile?.bio}|${s.ready}`;
    if (sig === lastProfile) return; lastProfile = sig;
    while (offs.length) offs.pop()();
    render(s);
  });
  return () => { offS(); offs.forEach(f => f()); listCleanup(); };
}

function publicView(root, uid) {
  let prof = null, status = null;
  const paint = () => {
    if (prof === null) return;
    if (!prof) { root.replaceChildren(h("div", { class: "empty" }, "This Legend doesn't exist (or hasn't set up a profile).")); return; }
    const online = status?.state === "online";
    root.replaceChildren(h("section", { class: "glass card-glow profile-head" },
      h("img", { class: "avatar avatar-lg", alt: "", src: avatarSrc(prof, uid), width: 120, height: 120 }),
      h("div", { class: "grow" },
        h("p", { class: "eyebrow" }, "Legend profile"),
        h("h1", { style: { fontSize: "2rem", margin: "0 0 4px" } }, prof.displayName || "Shadow"),
        h("p", { class: "muted small row center gap-sm" }, h("span", { class: `dot${online ? "" : " off"}` }),
          online ? "Online now" : status?.last ? `Last seen ${timeAgo(status.last)}` : "Offline",
          ` · Joined ${prof.createdAt ? new Date(prof.createdAt).toLocaleDateString() : ""}`),
        prof.bio ? h("p", {}, prof.bio) : h("p", { class: "muted" }, "No bio yet."),
        h("a", { class: "btn btn-sm", href: "chat.html" }, "Find them in chat"))));
  };
  const a = onValue(ref(db, `users/${uid}`), s => { prof = s.val() || false; paint(); }, () => { prof = false; paint(); });
  const b = onValue(ref(db, `status/${uid}`), s => { status = s.val(); paint(); }, () => {});
  return () => { a(); b(); };
}
