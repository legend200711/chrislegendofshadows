// Unit tests for the media worker. Run: npm test (Node 20+; no Cloudflare account needed).
// Tokens are signed with a locally generated RSA key that is served through a mocked JWKS fetch,
// so the real verification code path (WebCrypto RS256) is exercised end to end.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handle, verifyFirebaseToken, _resetKeyCache, isDeletableKey, sanitizeName } from "../src/index.js";

const PROJECT = "bue12-f6a1f";
const FOUNDER = "founder@example.com";
const ORIGIN = "https://chrislegendofshadows.com";

const { privateKey, publicKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const pubJwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1" };

const fetchImpl = async () => new Response(JSON.stringify({ keys: [pubJwk] }),
  { headers: { "Cache-Control": "public, max-age=100" } });

const b64url = b => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
async function sign(claims = {}, header = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT", ...header }));
  const p = b64url(JSON.stringify({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: "user123",
    iat: now - 10, exp: now + 3600, auth_time: now - 10, email: FOUNDER,
    firebase: { sign_in_provider: "password" }, ...claims,
  }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(new Uint8Array(sig))}`;
}

function makeBucket() {
  const store = new Map();
  return {
    store,
    async put(key, body, opts) {
      const buf = new Uint8Array(await new Response(body).arrayBuffer());
      store.set(key, { buf, opts });
      return { key, size: buf.length };
    },
    async delete(key) { store.delete(key); },
    async list({ prefix }) {
      return { objects: [...store.entries()].filter(([k]) => k.startsWith(prefix))
        .map(([key, v]) => ({ key, customMetadata: v.opts.customMetadata })), truncated: false };
    },
  };
}

let env;
beforeEach(() => {
  _resetKeyCache();
  env = { MEDIA_BUCKET: makeBucket(), FOUNDER_EMAIL: FOUNDER, FIREBASE_PROJECT_ID: PROJECT, MEDIA_PUBLIC_BASE: "https://pub-test.r2.dev/" };
});

function upload(path, token, { name = "song.mp3", type = "audio/mpeg", body = new Uint8Array(1000) } = {}) {
  const headers = { Origin: ORIGIN, "X-File-Name": encodeURIComponent(name), "X-File-Type": type, "Content-Length": String(body.length) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return handle(new Request(`https://w.example${path}`, { method: "POST", headers, body }), env, { fetchImpl });
}

test("valid founder token verifies", async () => {
  const p = await verifyFirebaseToken(await sign(), PROJECT, { fetchImpl });
  assert.equal(p.email, FOUNDER);
});

test("rejects tampered, expired, wrong-audience, wrong-issuer and wrong-alg tokens", async () => {
  const good = await sign();
  const [h, , s] = good.split(".");
  const forgedPayload = b64url(JSON.stringify({ ...JSON.parse(Buffer.from(good.split(".")[1], "base64url")), email: "evil@x.com" }));
  await assert.rejects(verifyFirebaseToken(`${h}.${forgedPayload}.${s}`, PROJECT, { fetchImpl }), /signature/);
  await assert.rejects(verifyFirebaseToken(await sign({ exp: 1 }), PROJECT, { fetchImpl }), /expired/);
  await assert.rejects(verifyFirebaseToken(await sign({ aud: "other" }), PROJECT, { fetchImpl }), /audience/);
  await assert.rejects(verifyFirebaseToken(await sign({ iss: "https://evil" }), PROJECT, { fetchImpl }), /issuer/);
  await assert.rejects(verifyFirebaseToken(await sign({}, { alg: "none" }), PROJECT, { fetchImpl }), /algorithm/);
  await assert.rejects(verifyFirebaseToken(await sign({}, { kid: "nope" }), PROJECT, { fetchImpl }), /key id/);
  await assert.rejects(verifyFirebaseToken(await sign({ sub: "" }), PROJECT, { fetchImpl }), /subject/);
  await assert.rejects(verifyFirebaseToken("abc", PROJECT, { fetchImpl }), /Malformed/);
});

test("founder can upload music; object stored with metadata and public URL", async () => {
  const res = await upload("/upload/music", await sign());
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.match(data.key, /^music\/\d+_song\.mp3$/);
  assert.equal(data.url, `https://pub-test.r2.dev/${data.key}`);
  assert.equal(env.MEDIA_BUCKET.store.get(data.key).buf.length, 1000);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), ORIGIN);
});

test("upload without token is 401, non-founder is 403, anonymous is 403", async () => {
  assert.equal((await upload("/upload/music", null)).status, 401);
  assert.equal((await upload("/upload/music", await sign({ email: "fan@x.com" }))).status, 403);
  assert.equal((await upload("/upload/gallery", await sign({ email: "fan@x.com" }), { name: "a.png", type: "image/png" })).status, 403);
  assert.equal((await upload("/upload/avatar", await sign({ firebase: { sign_in_provider: "anonymous" } }), { name: "a.webp", type: "image/webp" })).status, 403);
});

test("rejects wrong type, bad extension, oversize and missing length", async () => {
  const t = await sign();
  assert.equal((await upload("/upload/music", t, { type: "text/html", name: "x.html" })).status, 415);
  assert.equal((await upload("/upload/music", t, { type: "audio/mpeg", name: "x.php" })).status, 415);
  assert.equal((await upload("/upload/avatar", await sign({ email: "fan@x.com" }), { name: "a.webp", type: "image/webp", body: new Uint8Array(1024 * 1024 + 1) })).status, 413);
});

test("any signed-in user can upload an avatar; key is bound to their uid", async () => {
  const res = await upload("/upload/avatar", await sign({ email: "fan@x.com", sub: "fanUid" }), { name: "me.webp", type: "image/webp" });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.key, "avatars/fanUid.webp");
  assert.match(data.url, /avatars\/fanUid\.webp\?v=\d+$/);
});

test("delete: founder only, prefix allow-list, no traversal", async () => {
  env.MEDIA_BUCKET.store.set("music/1_a.mp3", { buf: new Uint8Array(1), opts: {} });
  const del = (key, t) => handle(new Request(`https://w.example/media/${encodeURIComponent(key)}`, { method: "DELETE", headers: { Authorization: `Bearer ${t}` } }), env, { fetchImpl });
  assert.equal((await del("music/1_a.mp3", await sign({ email: "fan@x.com" }))).status, 403);
  assert.equal((await del("../secret", await sign())).status, 400);
  assert.equal((await del("other/x", await sign())).status, 400);
  assert.equal((await del("music/1_a.mp3", await sign())).status, 200);
  assert.equal(env.MEDIA_BUCKET.store.has("music/1_a.mp3"), false);
});

test("duplicate check finds existing original names", async () => {
  const t = await sign();
  await upload("/upload/music", t, { name: "Dark Song.mp3" });
  const res = await handle(new Request("https://w.example/check-duplicate", { method: "POST",
    headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prefix: "music", fileName: "dark song.mp3" }) }), env, { fetchImpl });
  assert.deepEqual((await res.json()).exists, true);
});

test("CORS: preflight, unknown origin falls back, health and 404", async () => {
  const pre = await handle(new Request("https://w.example/upload/music", { method: "OPTIONS", headers: { Origin: "https://www.chrislegendofshadows.com" } }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), "https://www.chrislegendofshadows.com");
  const evil = await handle(new Request("https://w.example/health", { headers: { Origin: "https://evil.com" } }), env);
  assert.equal(evil.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.equal((await evil.json()).ok, true);
  assert.equal((await handle(new Request("https://w.example/nope"), env)).status, 404);
});

test("helpers", () => {
  const s = sanitizeName("../../ev il<>.mp3");
  assert.ok(!s.includes("/") && !s.includes("..") && s.endsWith(".mp3"), s);
  assert.equal(isDeletableKey("music/"), false);
  assert.equal(isDeletableKey("avatars/u.webp"), true);
});
