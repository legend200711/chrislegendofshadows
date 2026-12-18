/* Founder sign-in (and password reset). Visitors never need this page: they chat and comment as
 * guests. It is reached only through the discreet ☽ link in the footer or the old founder URLs. */
import { onSession, signIn, signOut, resetPassword, authErrorMessage } from "../auth.js";
import { h, toast } from "../util.js";
import { navigateTo } from "../app.js";

/** Only allow redirects to same-site relative pages (prevents open-redirects via ?next=). */
function safeNext() {
  const n = new URLSearchParams(location.search).get("next") || "";
  return /^[a-zA-Z0-9][\w\-./]*\.html(\?[\w=&%.-]*)?(#[\w-]*)?$/.test(n) && !n.includes("//") && !n.includes("..") ? n : "music-library-admin.html";
}

export function init(main) {
  const root = main.querySelector("#authRoot");
  let mode = "signin";
  let redirecting = false;
  const next = safeNext();

  const go = () => { if (redirecting) return; redirecting = true; navigateTo(next); };

  function render() {
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const fail = e => { msg.className = "form-msg error"; msg.textContent = authErrorMessage(e); };
    const email = h("input", { class: "field", type: "email", id: "authEmail", autocomplete: "username", required: true, placeholder: "Founder email" });
    const pass = h("input", { class: "field", type: "password", id: "authPass", autocomplete: "current-password", required: true, placeholder: "••••••••" });
    const submit = h("button", { class: "btn btn-primary btn-block", type: "submit" }, mode === "reset" ? "Send reset link" : "Sign in");

    const form = h("form", { class: "stack", novalidate: true, onsubmit: async e => {
      e.preventDefault();
      msg.className = "form-msg"; msg.textContent = "";
      if (!email.value.trim() || !/^\S+@\S+\.\S+$/.test(email.value.trim())) { msg.className = "form-msg error"; msg.textContent = "Enter a valid email address."; return; }
      if (mode !== "reset" && !pass.value) { msg.className = "form-msg error"; msg.textContent = "Enter your password."; return; }
      submit.disabled = true;
      try {
        if (mode === "signin") { await signIn(email.value, pass.value); toast("Welcome back, Legend", "success"); go(); }
        else { await resetPassword(email.value); msg.className = "form-msg success"; msg.textContent = "If an account exists for that email, a reset link is on its way."; }
      } catch (err) {
        if (mode === "reset" && err?.code === "auth/user-not-found") { msg.className = "form-msg success"; msg.textContent = "If an account exists for that email, a reset link is on its way."; }
        else fail(err);
      } finally { submit.disabled = false; }
    } },
      h("div", {}, h("label", { class: "label", for: "authEmail" }, "Email"), email),
      mode !== "reset" ? h("div", {}, h("label", { class: "label", for: "authPass" }, "Password"), pass) : null,
      submit, msg);

    const switcher = h("p", { class: "muted small center-text", style: { margin: 0 } },
      mode === "signin" ? [link("Forgot password?", "reset")] : ["Remembered it? ", link("Back to sign in", "signin")]);

    root.replaceChildren(
      h("p", { class: "eyebrow center-text" }, mode === "reset" ? "Recover access" : "Founder access"),
      h("h1", { class: "center-text", style: { fontSize: "1.8rem" } }, mode === "reset" ? "Reset password" : "Founder sign in"),
      h("p", { class: "muted small center-text" }, "For the site owner only. Visitors don't need an account — just ",
        h("a", { href: "chat.html" }, "jump into the chat"), "."),
      form,
      h("div", { style: { marginTop: "16px" } }, switcher));
    email.focus();
  }
  function link(text, m) { return h("a", { href: `?mode=${m}`, "data-no-router": "", onclick: e => { e.preventDefault(); mode = m; render(); } }, text); }

  render();
  // Already signed in → offer to continue
  return onSession(s => {
    if (!s.user || s.user.isAnonymous) root.querySelector(".signed-in-note")?.remove();
    if (s.user && !s.user.isAnonymous && !redirecting && !root.querySelector(".signed-in-note")) {
      root.prepend(h("div", { class: "glass card signed-in-note center-text", style: { marginBottom: "16px" } },
        h("p", { style: { margin: "0 0 10px" } }, "You're signed in as ", h("strong", {}, s.profile?.displayName || "Founder")),
        h("div", { class: "row gap-sm", style: { justifyContent: "center" } },
          h("a", { class: "btn btn-green btn-sm", href: next }, "Continue"),
          h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => signOut().then(() => toast("Signed out")) }, "Sign out"))));
    }
  });
}
