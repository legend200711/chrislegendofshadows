/* Sign in / create account / reset password. Replaces the Founder-only login page. */
import { onSession, signIn, register, signInWithGoogle, resetPassword, authErrorMessage } from "../auth.js";
import { h, toast } from "../util.js";
import { navigateTo } from "../app.js";

/** Only allow redirects to same-site relative pages (prevents open-redirects via ?next=). */
function safeNext() {
  const n = new URLSearchParams(location.search).get("next") || "";
  return /^[a-zA-Z0-9][\w\-./]*\.html(\?[\w=&%.-]*)?(#[\w-]*)?$/.test(n) && !n.includes("//") && !n.includes("..") ? n : "profile.html";
}

export function init(main) {
  const root = main.querySelector("#authRoot");
  let mode = new URLSearchParams(location.search).get("mode") === "register" ? "register" : "signin";
  let redirecting = false;
  const next = safeNext();

  const go = () => { if (redirecting) return; redirecting = true; navigateTo(next); };

  function render() {
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const fail = e => { msg.className = "form-msg error"; msg.textContent = authErrorMessage(e); };
    const email = h("input", { class: "field", type: "email", id: "authEmail", autocomplete: "email", required: true, placeholder: "you@example.com" });
    const pass = h("input", { class: "field", type: "password", id: "authPass", autocomplete: mode === "register" ? "new-password" : "current-password", required: true, minlength: mode === "register" ? 8 : 1, placeholder: "••••••••" });
    const name = h("input", { class: "field", id: "authName", autocomplete: "nickname", required: true, maxlength: 40, placeholder: "Your Legend name" });
    const submit = h("button", { class: "btn btn-primary btn-block", type: "submit" }, mode === "register" ? "Create account" : mode === "reset" ? "Send reset link" : "Sign in");

    const form = h("form", { class: "stack", novalidate: true, onsubmit: async e => {
      e.preventDefault();
      msg.className = "form-msg"; msg.textContent = "";
      if (!email.value.trim() || !/^\S+@\S+\.\S+$/.test(email.value.trim())) { msg.className = "form-msg error"; msg.textContent = "Enter a valid email address."; return; }
      if (mode !== "reset" && !pass.value) { msg.className = "form-msg error"; msg.textContent = "Enter your password."; return; }
      if (mode === "register") {
        if (name.value.trim().length < 2) { msg.className = "form-msg error"; msg.textContent = "Choose a name of at least 2 characters."; return; }
        if (pass.value.length < 8) { msg.className = "form-msg error"; msg.textContent = "Password must be at least 8 characters."; return; }
      }
      submit.disabled = true;
      try {
        if (mode === "signin") { await signIn(email.value, pass.value); toast("Welcome back, Legend", "success"); go(); }
        else if (mode === "register") { await register(name.value, email.value, pass.value); toast("Account created — welcome to the realm", "success"); go(); }
        else { await resetPassword(email.value); msg.className = "form-msg success"; msg.textContent = "If an account exists for that email, a reset link is on its way."; }
      } catch (err) {
        if (mode === "reset" && err?.code === "auth/user-not-found") { msg.className = "form-msg success"; msg.textContent = "If an account exists for that email, a reset link is on its way."; }
        else fail(err);
      } finally { submit.disabled = false; }
    } },
      mode === "register" ? h("div", {}, h("label", { class: "label", for: "authName" }, "Display name"), name) : null,
      h("div", {}, h("label", { class: "label", for: "authEmail" }, "Email"), email),
      mode !== "reset" ? h("div", {}, h("label", { class: "label", for: "authPass" }, "Password"), pass,
        mode === "register" ? h("p", { class: "muted tiny", style: { margin: "6px 0 0" } }, "At least 8 characters.") : null) : null,
      submit, msg);

    const google = h("button", { class: "btn btn-block", type: "button", onclick: async () => {
      try { await signInWithGoogle(); go(); } catch (e) { fail(e); }
    } }, "Continue with Google");

    const switcher = h("p", { class: "muted small center-text", style: { margin: 0 } },
      mode === "signin" ? ["New here? ", link("Create an account", "register"), " · ", link("Forgot password?", "reset")]
        : mode === "register" ? ["Already a Legend? ", link("Sign in", "signin")]
          : ["Remembered it? ", link("Back to sign in", "signin")]);

    root.replaceChildren(
      h("p", { class: "eyebrow center-text" }, mode === "register" ? "Join the realm" : mode === "reset" ? "Recover access" : "Welcome back"),
      h("h1", { class: "center-text", style: { fontSize: "1.8rem" } }, mode === "register" ? "Create account" : mode === "reset" ? "Reset password" : "Sign in"),
      h("p", { class: "muted small center-text" }, "Chat with the community, leave comments, and sync your favorites & playlists across devices."),
      form,
      mode !== "reset" ? h("div", { class: "divider", style: { margin: "16px 0" } }, "or") : null,
      mode !== "reset" ? google : null,
      h("div", { style: { marginTop: "16px" } }, switcher));
    (mode === "register" ? name : email).focus();
  }
  function link(text, m) { return h("a", { href: `?mode=${m}`, "data-no-router": "", onclick: e => { e.preventDefault(); mode = m; render(); } }, text); }

  render();
  // Already signed in → offer to continue
  return onSession(s => {
    if (s.user && !s.user.isAnonymous && !redirecting && !root.querySelector(".signed-in-note")) {
      root.prepend(h("div", { class: "glass card signed-in-note center-text", style: { marginBottom: "16px" } },
        h("p", { style: { margin: "0 0 10px" } }, "You're signed in as ", h("strong", {}, s.profile?.displayName || s.user.email)),
        h("a", { class: "btn btn-green btn-sm", href: next }, "Continue")));
    }
  });
}
