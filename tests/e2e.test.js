// End-to-end tests: real Chromium + the real site files + Firebase Auth & Realtime Database
// emulators (with the production security rules). Run from tests/: npm run test:e2e
//
// External services are substituted locally so tests are deterministic and never touch
// production: Firebase SDK files are served from node_modules, R2 audio from a generated WAV,
// and the Cloudflare worker by a stub (the real worker has its own unit tests).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = new URL("..", import.meta.url).pathname;
const SDK = join(ROOT, "tests/node_modules/firebase");
const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
const NS = "bue12-f6a1f-default-rtdb";
const DB = `http://127.0.0.1:9000`;
const AUTH = `http://127.0.0.1:9099`;
const FOUNDER = { email: "christijerina46@gmail.com", password: "founder-pass-123" };
const SHOTS = join(ROOT, "tests/screenshots");

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

let server, browser;
const consoleErrors = [];

/* ── Fixtures ── */
function wav(seconds = 30, rate = 8000) {
  const n = seconds * rate, buf = Buffer.alloc(44 + n);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate, 28); buf.writeUInt16LE(1, 32); buf.writeUInt16LE(8, 34);
  buf.write("data", 36); buf.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) buf[44 + i] = 128 + Math.round(20 * Math.sin(i / 8));
  return buf;
}
const AUDIO = wav();

const dbPut = (path, body) => fetch(`${DB}/${path}.json?ns=${NS}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: JSON.stringify(body) });
const dbGet = path => fetch(`${DB}/${path}.json?ns=${NS}`, { headers: { Authorization: "Bearer owner" } }).then(r => r.json());

before(async () => {
  await mkdir(SHOTS, { recursive: true });
  server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, BASE).pathname);
    if (p.endsWith("/")) p += "index.html";
    let file = join(ROOT, p);
    let status = 200;
    if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { file = join(ROOT, "404.html"); status = 404; }
    res.writeHead(status, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(await readFile(file));
  }).listen(PORT);

  // production rules into the emulator namespace the site uses
  const r = await putRules(join(ROOT, "firebase-rules.json"));
  assert.equal(r.status, 200, "rules upload");
  await fetch(`${AUTH}/emulator/v1/projects/bue12-f6a1f/accounts`, { method: "DELETE" });
  await dbPut("", null);
  const now = Date.now();
  await dbPut("music", {
    t1: { id: "t1", title: "Afraid of the Dark", artist: "Chris Legend of Shadows", album: "Shadow Realm", src: "https://media.test/music/t1.wav", art: "", added: new Date(now - 3e6).toISOString(), duration: 30 },
    t2: { id: "t2", title: "Blue Flame Rising", artist: "Chris Legend of Shadows", album: "Shadow Realm", src: "https://media.test/music/t2.wav", art: "", added: new Date(now - 2e6).toISOString() },
    t3: { id: "t3", title: "Stay Legendary", artist: "Chris Legend of Shadows", album: "Legacy", src: "https://media.test/music/t3.wav", art: "", added: new Date(now - 1e6).toISOString() },
  });
  await dbPut("comments/legacy1", { name: "Old Fan", message: "Legacy comment from the old site", time: now - 9e6 });
  await dbPut("rooms/LOBBY/messages/legacy", { name: "Shadow", message: "legacy chat message", time: now - 5e6 });
  // Founder account (as created in the Firebase console)
  const su = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...FOUNDER, returnSecureToken: true }) });
  assert.equal(su.status, 200, "founder signup");

  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function newPage({ mobile = false, label = "", noSW = false } = {}) {
  const ctx = await browser.newContext({ ...(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
    : { viewport: { width: 1366, height: 900 } }),
    // Playwright can't intercept requests a service worker makes, so tests that rewrite our own files block it
    ...(noSW ? { serviceWorkers: "block" } : {}) });
  await ctx.addInitScript(() => { try { localStorage.setItem("useEmulators", "1"); } catch { /* opaque-origin frames */ } });
  await ctx.route("https://www.gstatic.com/firebasejs/**", async route => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    route.fulfill({ status: 200, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: await readFile(join(SDK, name)) });
  });
  await ctx.route("https://media.test/**", route => route.fulfill({ status: 200, contentType: "audio/wav", body: AUDIO, headers: { "Accept-Ranges": "none" } }));
  await ctx.route("https://chris-legend-media.nthntjrn.workers.dev/**", async route => {
    const req = route.request();
    const cors = { "Access-Control-Allow-Origin": BASE, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (!(req.headers().authorization || "").startsWith("Bearer ")) return route.fulfill({ status: 401, headers: cors, contentType: "application/json", body: '{"error":"Sign-in required"}' });
    const path = new URL(req.url()).pathname;
    if (path === "/check-duplicate") return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"exists":false}' });
    const kind = path.split("/").pop();
    const key = `${kind === "avatar" ? "avatars" : kind}/${Date.now()}_${decodeURIComponent(req.headers()["x-file-name"] || "f")}`;
    route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ok: true, key, url: `https://media.test/${key}`, size: 100, mediaType: kind }) });
  });
  // Third-party pieces we don't load in tests
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|youtube|spotify/, route => route.fulfill({ status: 200, body: "" }));
  const page = await ctx.newPage();
  page.on("console", m => { if (process.env.E2E_DEBUG && m.type() === "warning") console.log(`[${label}] WARN ${m.text()}`); if (m.type() === "error") consoleErrors.push(`[${label}] ${m.text()}`); });
  page.on("pageerror", e => consoleErrors.push(`[${label}] pageerror: ${e.message}`));
  return page;
}

/** Post a chat message as a guest: no sign-in screen, just a name. */
async function guestChat(page, name, text) {
  await page.goto(BASE + "/chat.html");
  await page.waitForSelector("#chatName");
  await page.fill("#chatName", name);
  await page.fill(".chat-compose textarea", text);
  await page.keyboard.press("Enter");
  await page.waitForSelector(`.msg:has-text(${JSON.stringify(text)})`);
}

/** Load a rules file into the emulator's database namespace (production rules by default). */
async function putRules(file) {
  const body = await readFile(file, "utf8");
  return fetch(`${DB}/.settings/rules.json?ns=${NS}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body });
}

/* ═══════════════════ Tests ═══════════════════ */

test("home renders, latest tracks load from Firebase, no console errors", async () => {
  const page = await newPage({ label: "home" });
  await page.goto(BASE + "/");
  await page.waitForSelector(".tcard", { timeout: 15000 });
  assert.equal(await page.locator(".tcard").count(), 3);
  assert.equal(await page.locator(".nav-link.active").textContent(), "Home");
  await page.waitForFunction(() => !document.querySelector("#heroPlay").disabled);
  await page.screenshot({ path: join(SHOTS, "home-desktop.png") });
  await page.context().close();
});

test("music plays and keeps playing across page navigation (no reload)", async () => {
  const page = await newPage({ label: "persist" });
  await page.goto(BASE + "/");
  await page.waitForSelector(".tcard");
  await page.click("#heroPlay");
  await page.waitForSelector("#playerBar:not([hidden]) .mp-play[aria-label=Pause]");
  assert.equal(await page.textContent(".mp-title"), "Stay Legendary"); // newest first
  await page.evaluate(() => { window.__noReload = true; });
  await page.waitForTimeout(1500);
  const t1 = await page.evaluate(() => document.querySelector(".mp-time").textContent);
  await page.click(".nav-main a[href='gallery.html']");
  await page.waitForURL(/gallery\.html/);
  await page.waitForSelector(".gitem");
  await page.click(".nav-main a[href='about.html']");
  await page.waitForURL(/about\.html/);
  await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(() => window.__noReload), true, "page was not reloaded");
  assert.equal(await page.getAttribute(".mp-play", "aria-label"), "Pause", "still playing");
  const t2 = await page.evaluate(() => document.querySelector(".mp-time").textContent);
  assert.notEqual(t1, t2, "playback position advanced");
  // browser back works through the router
  await page.goBack(); await page.waitForURL(/gallery\.html/);
  assert.equal(await page.evaluate(() => window.__noReload), true);
  // next / prev from mini player
  await page.click(".mp-next");
  await page.waitForFunction(() => document.querySelector(".mp-title").textContent === "Blue Flame Rising");
  // state survives a full reload (restored paused at the same track)
  await page.reload();
  await page.waitForSelector("#playerBar:not([hidden])");
  assert.equal(await page.textContent(".mp-title"), "Blue Flame Rising");
  await page.context().close();
});

test("music library: search, favorites, playlists, recently played (guest, local)", async () => {
  const page = await newPage({ label: "music" });
  await page.goto(BASE + "/music.html");
  await page.waitForSelector(".trow");
  assert.equal(await page.locator(".trow").count(), 3);
  await page.fill("input[type=search]", "flame");
  await page.waitForTimeout(500);
  await page.waitForFunction(() => document.querySelectorAll(".trow").length === 1);
  await page.fill("input[type=search]", "");
  await page.waitForFunction(() => document.querySelectorAll(".trow").length === 3);
  await page.selectOption("select[aria-label='Sort']", "title");
  assert.equal(await page.locator(".trow-title").first().textContent(), "Afraid of the Dark");
  await page.click(".trow:has-text('Blue Flame Rising') .fav");
  await page.click("[data-tab=favorites]");
  await page.waitForSelector(".trow:has-text('Blue Flame Rising')");
  assert.equal(await page.locator(".trow").count(), 1);
  // playlist
  await page.click("[data-tab=playlists]");
  await page.click("button:has-text('New playlist')");
  await page.fill("dialog input", "Night Drive");
  await page.click("dialog button[type=submit]");
  await page.waitForSelector(".playlist-card:has-text('Night Drive')");
  await page.click("[data-tab=all]");
  await page.click(".trow:has-text('Stay Legendary') button[title='Add to playlist']");
  await page.click("dialog button:has-text('Night Drive')");
  await page.click("[data-tab=playlists]");
  await page.waitForSelector(".playlist-card .trow:has-text('Stay Legendary')");
  // play from playlist → recently played
  await page.click(".playlist-card .trow-main");
  await page.waitForSelector(".b-play[aria-label=Pause]");
  await page.click("[data-tab=recent]");
  await page.waitForSelector(".trow:has-text('Stay Legendary')");
  assert.equal(await page.getAttribute("#musicTabs .chip.active", "data-tab"), "recent", "active tab follows the view");
  await page.screenshot({ path: join(SHOTS, "music-desktop.png") });
  await page.context().close();
});

test("music page player: shuffle, repeat, queue, seek, mini player hand-off", async () => {
  const page = await newPage({ label: "player" });
  await page.goto(BASE + "/music-player.html"); // old address of the separate player page
  await page.waitForURL(/\/music\.html$/);
  await page.waitForSelector(".trow");
  await page.click("[data-tab=queue]");
  await page.waitForSelector(".q-list .empty button");
  await page.click(".q-list .empty button");
  await page.waitForSelector(".b-play[aria-label=Pause]");
  assert.equal(await page.locator(".q-list .trow").count(), 3);
  await page.click(".b-repeat"); assert.equal(await page.getAttribute(".b-repeat", "aria-label"), "Repeat: all");
  await page.click(".b-repeat"); assert.equal(await page.getAttribute(".b-repeat", "aria-label"), "Repeat: one");
  await page.click(".b-shuffle"); assert.equal(await page.getAttribute(".b-shuffle", "aria-pressed"), "true");
  const before = await page.textContent(".now-title");
  await page.click(".b-next");
  await page.waitForFunction(b => document.querySelector(".now-title").textContent !== b, before);
  // seek by clicking 50% of the bar
  await page.waitForFunction(() => document.querySelector(".t-dur").textContent !== "0:00");
  const box = await page.locator(".seek-bar").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => parseInt(document.querySelector(".t-cur").textContent.split(":")[1]) >= 10);
  // the mini player only shows when the big controls are not on screen
  assert.equal(await page.locator(".mini-player").isVisible(), false, "no duplicate controls");
  await page.screenshot({ path: join(SHOTS, "player-desktop.png") });
  await page.setViewportSize({ width: 390, height: 420 });
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForSelector(".mini-player", { state: "visible" });
  await page.click(".mp-track");
  await page.waitForSelector(".mini-player", { state: "hidden" });
  assert.ok(await page.locator(".now-controls").isVisible());
  assert.equal(await page.getAttribute("#musicTabs .chip.active", "data-tab"), "queue", "tab is kept");
  // from another page, the mini player opens the Music page with the music still going
  await page.evaluate(() => { window.__noReload = true; });
  await page.click(".nav-main a[href='gallery.html']");
  await page.waitForSelector(".mini-player", { state: "visible" });
  await page.click(".mp-track");
  await page.waitForSelector(".now-title");
  assert.equal(await page.evaluate(() => window.__noReload), true);
  assert.equal(await page.getAttribute(".b-play", "aria-label"), "Pause", "still playing");
  await page.context().close();
});

test("no sign-in screen for visitors; guest comments with ownership, reserved names, legacy protection", async () => {
  const page = await newPage({ label: "alice" });
  await page.goto(BASE + "/gallery.html");
  await page.waitForSelector("#commentsRoot textarea");
  // nothing asks visitors to sign in
  assert.equal(await page.locator("header a:has-text('Sign in'), main a[href^='login.html']").count(), 0, "no sign-in prompts");
  assert.equal(await page.locator("footer a.founder-link[href^='login.html']").count(), 1, "discreet Founder link");
  // a reserved name is refused (client check; the rules enforce it too)
  await page.fill("#commentName", "Chris");
  await page.fill("#commentsRoot textarea", "Pretending to be the artist");
  await page.click("#commentsRoot button[type=submit]");
  await page.waitForSelector(".form-msg.error:has-text('reserved')");
  assert.equal(await dbGet("comments").then(c => Object.values(c).some(x => x.message.includes("Pretending"))), false);

  await page.fill("#commentName", "Alice Shadow");
  await page.fill("#commentsRoot textarea", "First comment from Alice!");
  await page.click("#commentsRoot button[type=submit]");
  await page.waitForSelector(".comment:has-text('First comment from Alice!')");
  let saved; // the comment shows on screen before the server has it, so wait for the stored copy
  for (let i = 0; i < 50 && !saved; i++) {
    saved = Object.values(await dbGet("comments") || {}).find(c => c.message === "First comment from Alice!");
    if (!saved) await page.waitForTimeout(100);
  }
  assert.ok(saved?.uid && saved.name === "Alice Shadow", "saved with the guest's ID and chosen name");
  const mine = page.locator(".comment:has-text('First comment from Alice!')");
  assert.equal(await mine.locator("button[aria-label='Delete message']").count(), 1, "can delete own");
  const legacy = page.locator(".comment:has-text('Legacy comment')");
  assert.equal(await legacy.locator("button[aria-label='Delete message']").count(), 0, "cannot delete others");
  // spam protection: second comment within 15s is refused by the rules
  await page.fill("#commentsRoot textarea", "Second one right away");
  await page.click("#commentsRoot button[type=submit]");
  await page.waitForSelector(".form-msg.error:has-text('wait')");
  assert.equal(await page.inputValue("#commentsRoot textarea"), "Second one right away", "refused text kept");
  // edit own
  await mine.locator("button[aria-label='Edit your message']").click();
  await page.fill("dialog textarea", "Edited comment from Alice");
  await page.click("dialog button[type=submit]");
  await page.waitForSelector(".comment:has-text('Edited comment from Alice')");
  // the name is remembered on this device, and ownership survives a reload
  await page.reload();
  await page.waitForSelector(".comment:has-text('Edited comment from Alice')");
  assert.equal(await page.inputValue("#commentName"), "Alice Shadow");
  assert.equal(await page.locator(".comment:has-text('Edited comment from Alice') button[aria-label='Delete message']").count(), 1);
  // another visitor cannot touch it
  const other = await newPage({ label: "alice-other" });
  await other.goto(BASE + "/gallery.html");
  await other.waitForSelector(".comment:has-text('Edited comment from Alice')");
  assert.equal(await other.locator(".comment:has-text('Edited comment from Alice') button[aria-label='Delete message']").count(), 0);
  assert.equal(await other.locator(".comment:has-text('Edited comment from Alice') button[aria-label='Report message']").count(), 1);
  await page.screenshot({ path: join(SHOTS, "gallery-desktop.png"), fullPage: true });
  await Promise.all([page.context().close(), other.context().close()]);
});

test("if Firebase's Anonymous sign-in is switched off, visitors are told so (not 'check your connection')", async () => {
  const page = await newPage({ label: "anon-off" });
  // exactly what Google's sign-in service answers when the Anonymous provider is disabled
  await page.route(/accounts:signUp/, route => route.fulfill({ status: 400, contentType: "application/json",
    body: JSON.stringify({ error: { code: 400, message: "ADMIN_ONLY_OPERATION", errors: [{ message: "ADMIN_ONLY_OPERATION", domain: "global", reason: "invalid" }] } }) }));
  await page.goto(BASE + "/gallery.html");
  await page.waitForSelector("#commentName");
  await page.fill("#commentName", "Tester");
  await page.fill("#commentsRoot textarea", "Hi");
  await page.click("#commentsRoot button[type=submit]");
  await page.waitForSelector(".form-msg.error:has-text(\"isn't switched on yet\")");
  assert.equal(await page.inputValue("#commentsRoot textarea"), "Hi", "text kept for later");
  await page.goto(BASE + "/chat.html");
  await page.waitForSelector("#chatName");
  await page.fill(".chat-compose textarea", "Hello?");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".toast:has-text(\"isn't switched on yet\")");
  await page.context().close();
});

test("if the database still has the old (pre-overhaul) rules, visitors are told posting isn't available (not 'please wait')", async () => {
  assert.equal((await putRules(join(ROOT, "tests/fixtures/legacy-rules.json"))).status, 200, "legacy rules accepted");
  try {
    const page = await newPage({ label: "old-rules" });
    await page.goto(BASE + "/gallery.html");
    await page.waitForSelector("#commentName");
    await page.fill("#commentName", "Yo");
    await page.fill("#commentsRoot textarea", "Hi");
    await page.click("#commentsRoot button[type=submit]");
    await page.waitForSelector(".form-msg.error:has-text(\"isn't available right now\")");
    assert.equal(await page.inputValue("#commentsRoot textarea"), "Hi", "text kept");
    await page.context().close();
  } finally {
    assert.equal((await putRules(join(ROOT, "firebase-rules.json"))).status, 200, "production rules restored");
  }
});

test("chat: real-time between two users, ownership, reactions, rate limit, reports", async () => {
  const a = await newPage({ label: "chat-a" });
  const b = await newPage({ label: "chat-b" });
  await b.goto(BASE + "/chat.html");
  await b.waitForSelector("#chatName");
  await b.fill("#chatName", "Bolt"); await b.dispatchEvent("#chatName", "change");
  await guestChat(a, "Raven", "Hello from Raven ⚡");
  await b.waitForSelector(".msg:has-text('Hello from Raven')", { timeout: 10000 });
  // online presence (guests appear once they've chatted)
  await b.waitForSelector(".online-list li:has-text('Raven')");
  // Bolt cannot edit/delete Raven's message, but can react and report
  const m = b.locator(".msg:has-text('Hello from Raven')");
  assert.equal(await m.locator("button[aria-label='Delete message']").count(), 0);
  assert.equal(await m.locator("button[aria-label='Edit message']").count(), 0);
  await m.hover();
  await m.locator("button[aria-label='React 🔥']").click();
  await a.waitForSelector(".msg:has-text('Hello from Raven') .react:has-text('1')");
  await m.locator("button[aria-label='Report message']").click();
  await b.fill("dialog input", "test report");
  await b.click("dialog button[type=submit]");
  await b.waitForSelector(".toast:has-text('Report sent')");
  // rate limit: two messages back to back → the server refuses the second, and its text is kept
  await a.waitForTimeout(2100); // let the previous message's 2 s window pass
  await a.fill(".chat-compose textarea", "quick 1");
  await a.keyboard.press("Enter");
  await a.fill(".chat-compose textarea", "quick 2");
  await a.keyboard.press("Enter");
  await a.waitForSelector(".toast:has-text('Slow down')");
  assert.equal(await a.inputValue(".chat-compose textarea"), "quick 2", "refused text is restored for retry");
  await b.waitForSelector(".msg:has-text('quick 1')");
  // legacy message: nobody but Founder can delete
  assert.equal(await a.locator(".msg:has-text('legacy chat message') button[aria-label='Delete message']").count(), 0);
  // owner deletes own message → disappears for the other user
  await a.locator(".msg:has-text('Hello from Raven')").hover();
  await a.locator(".msg:has-text('Hello from Raven') button[aria-label='Delete message']").click();
  await a.click("dialog button[type=submit]");
  await b.waitForSelector(".msg:has-text('Hello from Raven')", { state: "detached", timeout: 10000 });
  // a brand-new visitor can write straight away — no sign-in gate
  const g = await newPage({ label: "chat-guest" });
  await g.goto(BASE + "/chat.html");
  await g.waitForSelector("#chatName");
  assert.equal(await g.locator(".chat-gate").count(), 0);
  await a.screenshot({ path: join(SHOTS, "chat-desktop.png") });
  await Promise.all([a.context().close(), b.context().close(), g.context().close()]);
});

test("Founder dashboard: gated, upload, edit, moderation, ban", async () => {
  // a guest who chatted is refused the dashboard
  const u = await newPage({ label: "nonadmin" });
  await guestChat(u, "Mallory", "buy cheap followers here");
  await u.goto(BASE + "/music-library-admin.html");
  await u.waitForSelector("h2:has-text('Founder access only')");

  const page = await newPage({ label: "founder" });
  await page.goto(`${BASE}/founder-login.html`); // legacy URL redirects to the new login
  await page.waitForURL(/login\.html\?next=music-library-admin\.html/);
  await page.fill("#authEmail", FOUNDER.email);
  await page.fill("#authPass", FOUNDER.password);
  await page.click("button[type=submit]");
  await page.waitForURL(/music-library-admin\.html/);
  await page.waitForSelector(".admin-item:has-text('Stay Legendary')");
  // upload a track (worker stubbed) → appears in library + Firebase
  await page.setInputFiles("input[type=file][aria-label='Choose track files']", { name: "new_dark_anthem.wav", mimeType: "audio/wav", buffer: AUDIO });
  await page.waitForSelector("input[value='New Dark Anthem']");
  await page.click("button:has-text('to R2')");
  await page.waitForSelector(".admin-item:has-text('New Dark Anthem') img", { timeout: 15000 });
  const music = await dbGet("music");
  const up = Object.values(music).find(t => t.title === "New Dark Anthem");
  assert.ok(up && up.src.startsWith("https://media.test/music/") && up.r2Key, "track saved with R2 url + key");
  // edit metadata
  await page.click("button[aria-label='Edit Afraid of the Dark']");
  await page.locator("dialog input").first().fill("Afraid of the Dark (Remastered)");
  await page.click("dialog button[type=submit]");
  await page.waitForSelector(".admin-item:has-text('Afraid of the Dark (Remastered)')");
  // moderation: the report from the chat test is visible; ban Mallory
  await page.click("[data-tab=community]");
  await page.waitForSelector("li:has-text('test report')");
  // guests have no account, so they're banned from their message
  await page.click(".admin-item:has-text('buy cheap followers') button[aria-label='Ban Mallory']");
  await page.click("dialog button[type=submit]");
  await page.click("[data-tab=users]");
  await page.waitForSelector(".admin-item:has-text('Mallory') button:has-text('Unban')");
  await page.screenshot({ path: join(SHOTS, "admin-desktop.png"), fullPage: true });
  // the banned guest is restricted in chat and in the guestbook (same browser = same guest ID)
  await u.goto(BASE + "/chat.html");
  await u.waitForSelector(".chat-gate:has-text('restricted')");
  await u.goto(BASE + "/gallery.html");
  await u.waitForSelector("#commentsRoot .empty:has-text(\"can't post\")");
  // the Founder still has a profile page (picture, name, bio)
  await page.goto(BASE + "/profile.html");
  await page.fill("#pfBio", "Composer of shadows.");
  await page.click("button:has-text('Save profile')");
  await page.waitForSelector(".form-msg.success:has-text('Profile saved')");
  const prof = Object.values(await dbGet("users")).find(x => x.bio === "Composer of shadows.");
  assert.equal(prof?.displayName, "Chris");
  // a visitor opening the profile page is told no account is needed
  const v = await newPage({ label: "visitor-profile" });
  await v.goto(BASE + "/profile.html");
  await v.waitForSelector("h1:has-text('No account needed')");
  await Promise.all([page.context().close(), u.context().close(), v.context().close()]);
});

test("mobile: header nav (no hamburger), no horizontal overflow on any page, screenshots", async () => {
  const page = await newPage({ mobile: true, label: "mobile" });
  for (const p of ["", "about.html", "music.html", "gallery.html", "chat.html", "login.html", "profile.html", "404.html"]) {
    await page.goto(`${BASE}/${p}`);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, `${p || "index"} overflows horizontally by ${overflow}px`);
    await page.screenshot({ path: join(SHOTS, `mobile-${(p || "index.html").replace(".html", "")}.png`) });
  }
  await page.goto(BASE + "/");
  assert.equal(await page.locator("#menuBtn, #drawer").count(), 0, "no hamburger menu");
  assert.equal(await page.locator("footer nav, footer a[target='_blank']").count(), 0, "footer has no page links or streaming chips");
  assert.equal(await page.locator("footer button").count(), 0, "footer has no live chat / contact button");
  for (const href of ["index.html", "about.html", "music.html", "gallery.html", "chat.html"]) {
    const link = page.locator(`.nav-main a[href='${href}']`);
    assert.ok(await link.isVisible(), `${href} link visible on a phone`);
    const box = await link.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 391, `${href} link fits on screen (x=${box.x}, w=${box.width})`);
  }
  await page.click(".nav-main a[href='music.html']");
  await page.waitForURL(/music\.html/);
  await page.waitForSelector(".nav-main a[href='music.html'][aria-current='page']");
  // touch: message buttons stay hidden until the message is tapped
  await page.goto(BASE + "/chat.html");
  const msg = page.locator(".msg:has-text('legacy chat message')");
  await msg.waitFor();
  assert.equal(await msg.locator("button[aria-label='Report message']").isVisible(), false);
  await msg.locator(".msg-text").tap();
  assert.equal(await msg.locator("button[aria-label='Report message']").isVisible(), true);
  await page.context().close();
});

test("site updated while a tab is open: the next page change does one real load instead of mixing versions", async () => {
  const page = await newPage({ label: "update-skew", noSW: true });
  await page.goto(BASE + "/music.html");
  await page.waitForSelector(".trow");
  await page.evaluate(() => { window.__sameDocument = true; });
  // the server now has a newer deploy of chat.html
  await page.route(/\/chat\.html$/, async route => {
    const res = await route.fetch();
    route.fulfill({ response: res, body: (await res.text()).replace('<meta name="build" content="dev">', '<meta name="build" content="newdeploy01">') });
  });
  await page.click(".nav-main a[href='chat.html']");
  await page.waitForURL(/chat\.html/);
  await page.waitForSelector("#chatName");
  assert.equal(await page.evaluate(() => window.__sameDocument), undefined, "a real page load happened");
  assert.equal(await page.getAttribute('meta[name="build"]', "content"), "newdeploy01");
  // same version → still the instant in-page navigation (music keeps playing)
  await page.evaluate(() => { window.__sameDocument = true; });
  await page.unroute(/\/chat\.html$/);
  await page.route(/\/gallery\.html$/, async route => {
    const res = await route.fetch();
    route.fulfill({ response: res, body: (await res.text()).replace('<meta name="build" content="dev">', '<meta name="build" content="newdeploy01">') });
  });
  await page.click(".nav-main a[href='gallery.html']");
  await page.waitForSelector("#commentName");
  assert.equal(await page.evaluate(() => window.__sameDocument), true, "no reload when versions match");
  await page.context().close();
});

test("a page script that fails to load refreshes once, then shows the message (no reload loop)", async () => {
  const page = await newPage({ label: "update-broken", noSW: true });
  // simulate an old cached auth.js paired with a new page script that needs something it lacks
  await page.route(/\/assets\/js\/pages\/gallery\.js$/, route => route.fulfill({ contentType: "text/javascript",
    body: 'import { notInThisVersion } from "../auth.js"; export function init() { notInThisVersion(); }' }));
  let loads = 0;
  page.on("load", () => loads++);
  await page.goto(BASE + "/gallery.html");
  await page.waitForSelector("text=Live content is unavailable right now");
  await page.waitForTimeout(1500);
  assert.equal(loads, 2, "exactly one automatic refresh");
  await page.context().close();
});

test("legacy URLs, 404 page, service worker offline support", async () => {
  const page = await newPage({ label: "sw" });
  await page.goto(`${BASE}/chat%20room.html`);
  await page.waitForURL(/chat\.html/);
  await page.goto(`${BASE}/founde/`);
  await page.waitForURL(/login\.html/);
  const res = await page.goto(`${BASE}/does-not-exist.html`);
  assert.equal(res.status(), 404);
  await page.waitForSelector("h1:has-text('Page not found')");
  await page.goto(BASE + "/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(1500);
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForSelector(".hero h1");
  await page.goto(BASE + "/about.html");
  await page.waitForSelector("h1:has-text('About the Legend')");
  await page.context().close();
});

test("no unexpected console errors or CSP violations across all tests", () => {
  // Expected errors: deliberate permission-denied writes (rate-limit tests) and offline fetches.
  const unexpected = consoleErrors.filter(e => !e.startsWith("[update-broken]"))
    // emulator-only: Chromium's local-network check on the localhost → 127.0.0.1 long-poll fallback during a forced reload
    .filter(e => !/127\.0\.0\.1:9000\/\.lp\?.*`loopback` address space/.test(e))
    .filter(e => !/PERMISSION_DENIED|permission_denied|ERR_INTERNET_DISCONNECTED|Failed to load resource|net::ERR|FIREBASE WARNING/i.test(e));
  assert.deepEqual(unexpected, []);
});
