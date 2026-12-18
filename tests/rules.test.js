// Security-rules tests against the real Firebase Realtime Database emulator.
// Run from tests/:  npm run test:rules   (needs Java; downloads the emulator on first run)
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { ref, set, update, remove, get, push, serverTimestamp } from "firebase/database";

const FOUNDER = "christijerina46@gmail.com";
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-legend",
    database: { rules: readFileSync(new URL("../firebase-rules.json", import.meta.url), "utf8"), host: "127.0.0.1", port: 9000 },
  });
});
after(() => env.cleanup());
beforeEach(() => env.clearDatabase());

const pw = { firebase: { sign_in_provider: "password" } };
const db = {
  anon: () => env.unauthenticatedContext().database(),
  guest: () => env.authenticatedContext("guest", { firebase: { sign_in_provider: "anonymous" } }).database(),
  guest2: () => env.authenticatedContext("guest2", { firebase: { sign_in_provider: "anonymous" } }).database(),
  alice: () => env.authenticatedContext("alice", { email: "alice@x.com", ...pw }).database(),
  bob: () => env.authenticatedContext("bob", { email: "bob@x.com", ...pw }).database(),
  admin: () => env.authenticatedContext("founder", { email: FOUNDER, ...pw }).database(),
};
const seed = fn => env.withSecurityRulesDisabled(ctx => fn(ctx.database()));

const chat = (d, uid, key, message = "hello", room = "LOBBY", name = uid) => update(ref(d), {
  [`rooms/${room}/messages/${key}`]: { uid, name, message, time: serverTimestamp() },
  [`rateLimits/${uid}/chat`]: serverTimestamp(),
});
const comment = (d, uid, key, message = "nice") => update(ref(d), {
  [`comments/${key}`]: { uid, name: uid, message, time: serverTimestamp() },
  [`rateLimits/${uid}/comment`]: serverTimestamp(),
});

test("music & gallery: public read, admin-only write, validated", async () => {
  await assertSucceeds(get(ref(db.anon(), "music")));
  await assertSucceeds(get(ref(db.anon(), "gallery")));
  const track = { title: "Song", src: "https://pub.r2.dev/music/a.mp3" };
  await assertFails(set(ref(db.alice(), "music/t1"), track));
  await assertFails(set(ref(db.anon(), "gallery/g1"), track));
  await assertSucceeds(set(ref(db.admin(), "music/t1"), track));
  await assertFails(set(ref(db.admin(), "music/t2"), { title: "x", src: "javascript:alert(1)" }));
  await assertSucceeds(remove(ref(db.admin(), "music/t1")));
});

test("chat: read public; post requires an identity (guest or account), own uid, room allow-list", async () => {
  await assertSucceeds(get(ref(db.anon(), "rooms/LOBBY/messages")));
  await assertFails(chat(db.anon(), "anon", "m0"));                   // no identity at all
  await assertSucceeds(chat(db.guest(), "guest", "g1"));              // invisible guest ID (no sign-in screen)
  await assertFails(chat(db.guest2(), "guest", "g2"));                // guests cannot post as another guest
  await assertFails(chat(db.alice(), "bob", "m0"));                   // impersonation
  await assertFails(chat(db.alice(), "alice", "m0", "hi", "SECRET")); // unknown room
  await assertSucceeds(chat(db.alice(), "alice", "m1"));
});

test("chat: message without rate-limit stamp, fake time, oversize or extra fields is rejected", async () => {
  const a = db.alice();
  await assertFails(set(ref(a, "rooms/LOBBY/messages/x"), { uid: "alice", name: "a", message: "hi", time: serverTimestamp() }));
  await assertFails(update(ref(a), { "rooms/LOBBY/messages/x": { uid: "alice", name: "a", message: "hi", time: 5 }, "rateLimits/alice/chat": serverTimestamp() }));
  await assertFails(chat(a, "alice", "x", "y".repeat(501)));
  await assertFails(update(ref(a), { "rooms/LOBBY/messages/x": { uid: "alice", name: "a", message: "hi", time: serverTimestamp(), role: "admin" }, "rateLimits/alice/chat": serverTimestamp() }));
});

test("chat: rate limit — a second message within 2s is rejected; limit cannot be deleted", async () => {
  const a = db.alice();
  await assertSucceeds(chat(a, "alice", "m1"));
  await assertFails(chat(a, "alice", "m2"));
  await assertFails(remove(ref(a, "rateLimits/alice/chat")));
  await assertFails(set(ref(a, "rateLimits/alice/chat"), 0));
});

test("chat: only the owner may edit/delete; admin may delete but not edit", async () => {
  await assertSucceeds(chat(db.alice(), "alice", "m1"));
  await assertFails(update(ref(db.bob(), "rooms/LOBBY/messages/m1"), { message: "pwned" }));
  await assertFails(remove(ref(db.bob(), "rooms/LOBBY/messages/m1")));
  await assertSucceeds(update(ref(db.alice(), "rooms/LOBBY/messages/m1"), { message: "edited", edited: serverTimestamp() }));
  await assertFails(update(ref(db.alice(), "rooms/LOBBY/messages/m1"), { time: 1 }));
  await assertFails(update(ref(db.admin(), "rooms/LOBBY/messages/m1"), { message: "admin edit" }));
  await assertSucceeds(remove(ref(db.admin(), "rooms/LOBBY/messages/m1")));
});

test("guests: own their posts, cannot impersonate the artist/staff, can be banned", async () => {
  await assertSucceeds(chat(db.guest(), "guest", "g1", "hi", "LOBBY", "Night Owl"));
  // ownership between guests
  await assertFails(update(ref(db.guest2(), "rooms/LOBBY/messages/g1"), { message: "pwned" }));
  await assertFails(remove(ref(db.guest2(), "rooms/LOBBY/messages/g1")));
  await assertSucceeds(update(ref(db.guest(), "rooms/LOBBY/messages/g1"), { message: "edited", edited: serverTimestamp() }));
  // the author name can't be changed by editing
  await assertFails(update(ref(db.guest(), "rooms/LOBBY/messages/g1"), { name: "Chris" }));
  // reserved names are refused for everyone but the Founder
  for (const name of ["Chris", "chris", " CHRIS ", "Chris Legend of Shadows", "chrislegendofshadows", "Founder", "Admin", "moderator"])
    await assertFails(chat(db.guest2(), "guest2", "x" + name.length, "hi", "LOBBY", name), `reserved: ${name}`);
  await assertSucceeds(chat(db.guest2(), "guest2", "ok1", "hi", "LOBBY", "Christina")); // ordinary names that contain "chris" are fine
  await assertSucceeds(chat(db.admin(), "founder", "f1", "hello all", "LOBBY", "Chris"));
  await assertFails(update(ref(db.guest()), { "rooms/LOBBY/presence/guest": { name: "Chris", ts: Date.now() } }));
  // comments follow the same rules
  await assertSucceeds(update(ref(db.guest()), { "comments/c1": { uid: "guest", name: "Night Owl", message: "wow", time: serverTimestamp() }, "rateLimits/guest/comment": serverTimestamp() }));
  await assertFails(update(ref(db.guest2()), { "comments/c2": { uid: "guest2", name: "The Founder", message: "x", time: serverTimestamp() }, "rateLimits/guest2/comment": serverTimestamp() }));
  // guests can react and report, and a ban applies to their guest ID
  await assertSucceeds(set(ref(db.guest2(), "rooms/LOBBY/reactions/g1/fire/guest2"), true));
  await assertSucceeds(update(ref(db.guest2()), { "reports/r1": { uid: "guest2", type: "chat", path: "rooms/LOBBY/messages/g1", reason: "spam", time: serverTimestamp() }, "rateLimits/guest2/report": serverTimestamp() }));
  await assertSucceeds(set(ref(db.admin(), "moderation/bans/guest"), { time: Date.now(), name: "Night Owl" }));
  await new Promise(r => setTimeout(r, 2100));
  await assertFails(chat(db.guest(), "guest", "g3"));
  await assertFails(set(ref(db.guest(), "rooms/LOBBY/reactions/ok1/fire/guest"), true));
  // guests have no profile or synced data
  await assertFails(set(ref(db.guest(), "users/guest"), { displayName: "x", createdAt: 1 }));
  await assertFails(set(ref(db.guest(), "userData/guest/favorites/t1"), 1));
});

test("chat: legacy messages (no uid) can only be deleted by admin", async () => {
  await seed(d => set(ref(d, "rooms/LOBBY/messages/old"), { name: "x", message: "y", time: 1 }));
  await assertFails(remove(ref(db.alice(), "rooms/LOBBY/messages/old")));
  await assertFails(remove(ref(db.anon(), "rooms/LOBBY/messages/old")));
  await assertSucceeds(remove(ref(db.admin(), "rooms/LOBBY/messages/old")));
});

test("banned users cannot post, edit or react", async () => {
  await assertSucceeds(chat(db.alice(), "alice", "m1"));
  await assertFails(set(ref(db.alice(), "moderation/bans/bob"), { time: 1 }));
  await assertSucceeds(set(ref(db.admin(), "moderation/bans/alice"), { time: Date.now(), reason: "spam" }));
  await new Promise(r => setTimeout(r, 2100));
  await assertFails(chat(db.alice(), "alice", "m2"));
  await assertFails(update(ref(db.alice(), "rooms/LOBBY/messages/m1"), { message: "x" }));
  await assertFails(set(ref(db.alice(), "rooms/LOBBY/reactions/m1/fire/alice"), true));
  await assertSucceeds(get(ref(db.alice(), "moderation/bans/alice")));
  await assertFails(get(ref(db.alice(), "moderation/bans")));
});

test("reactions: own uid only, allow-listed emoji, existing message", async () => {
  await assertSucceeds(chat(db.alice(), "alice", "m1"));
  await assertSucceeds(set(ref(db.bob(), "rooms/LOBBY/reactions/m1/fire/bob"), true));
  await assertFails(set(ref(db.bob(), "rooms/LOBBY/reactions/m1/fire/alice"), true));
  await assertFails(set(ref(db.bob(), "rooms/LOBBY/reactions/m1/poop/bob"), true));
  await assertFails(set(ref(db.bob(), "rooms/LOBBY/reactions/nope/fire/bob"), true));
  await assertSucceeds(remove(ref(db.bob(), "rooms/LOBBY/reactions/m1/fire/bob")));
  await assertFails(remove(ref(db.bob(), "rooms/LOBBY/reactions/m1")));
  await assertSucceeds(remove(ref(db.alice(), "rooms/LOBBY/reactions/m1")));
  // deleting a message: owner removes message + its reactions in one atomic write (as the chat page does)
  await seed(d => set(ref(d, "rooms/LOBBY/reactions/m1/heart/bob"), true));
  await assertFails(update(ref(db.bob()), { "rooms/LOBBY/messages/m1": null, "rooms/LOBBY/reactions/m1": null }));
  await assertSucceeds(update(ref(db.alice()), { "rooms/LOBBY/messages/m1": null, "rooms/LOBBY/reactions/m1": null }));
});

test("presence & status: users can only write their own slot", async () => {
  const p = { name: "Alice", ts: Date.now() };
  await assertFails(set(ref(db.anon(), "rooms/LOBBY/presence/x"), p));
  await assertSucceeds(set(ref(db.alice(), "rooms/LOBBY/presence/alice"), p));
  await assertFails(set(ref(db.bob(), "rooms/LOBBY/presence/alice"), p));
  await assertFails(remove(ref(db.bob(), "rooms/LOBBY/presence/alice")));
  await assertSucceeds(remove(ref(db.admin(), "rooms/LOBBY/presence/alice")));
  await assertSucceeds(set(ref(db.alice(), "status/alice"), { state: "online", last: serverTimestamp() }));
  await assertFails(set(ref(db.bob(), "status/alice"), { state: "offline", last: 1 }));
  await assertFails(set(ref(db.alice(), "status/alice"), { state: "hacked", last: 1 }));
});

test("comments: create own, rate-limited 15s, owner/admin delete; legacy admin-only", async () => {
  await assertFails(push(ref(db.anon(), "comments"), { name: "x", message: "y", time: Date.now() }));
  await assertSucceeds(comment(db.alice(), "alice", "c1"));
  await assertFails(comment(db.alice(), "alice", "c2"));
  await assertFails(remove(ref(db.bob(), "comments/c1")));
  await assertSucceeds(remove(ref(db.alice(), "comments/c1")));
  await seed(d => set(ref(d, "comments/legacy"), { name: "x", message: "y", time: 1 }));
  await assertFails(remove(ref(db.bob(), "comments/legacy")));
  await assertSucceeds(remove(ref(db.admin(), "comments/legacy")));
});

test("profiles: public read, owner write, cannot add role or change createdAt", async () => {
  const prof = { displayName: "Alice", createdAt: 1000, bio: "hi" };
  await assertSucceeds(set(ref(db.alice(), "users/alice"), prof));
  await assertSucceeds(get(ref(db.anon(), "users/alice")));
  await assertFails(set(ref(db.bob(), "users/alice"), prof));
  await assertFails(set(ref(db.alice(), "users/alice"), { ...prof, role: "admin" }));
  await assertFails(update(ref(db.alice(), "users/alice"), { createdAt: 5 }));
  await assertFails(update(ref(db.alice(), "users/alice"), { photoURL: "javascript:alert(1)" }));
  await assertFails(set(ref(db.guest(), "users/guest"), prof));
});

test("userData: private to the owner, validated playlists", async () => {
  await assertSucceeds(set(ref(db.alice(), "userData/alice/favorites/t1"), Date.now()));
  await assertSucceeds(set(ref(db.alice(), "userData/alice/playlists/p1"), { name: "Night", created: 1, tracks: ["t1", "t2"] }));
  await assertFails(get(ref(db.bob(), "userData/alice")));
  await assertFails(set(ref(db.bob(), "userData/alice/favorites/t1"), 1));
  await assertFails(set(ref(db.alice(), "userData/alice/playlists/p2"), { name: "", created: 1 }));
  await assertFails(set(ref(db.alice(), "userData/alice/secret"), 1));
});

test("reports: users can file, only admin can read/delete", async () => {
  const r = (uid) => update(ref(db[uid]()), {
    [`reports/r_${uid}`]: { uid, type: "chat", path: "rooms/LOBBY/messages/m1", reason: "spam", time: serverTimestamp() },
    [`rateLimits/${uid}/report`]: serverTimestamp(),
  });
  await assertSucceeds(r("alice"));
  await assertFails(get(ref(db.alice(), "reports")));
  await assertSucceeds(get(ref(db.admin(), "reports")));
  await assertFails(remove(ref(db.alice(), "reports/r_alice")));
  await assertSucceeds(remove(ref(db.admin(), "reports/r_alice")));
});

test("everything else is denied by default", async () => {
  await assertFails(get(ref(db.alice(), "/")));
  await assertFails(set(ref(db.alice(), "random/x"), 1));
  await assertFails(get(ref(db.anon(), "rateLimits")));
});
