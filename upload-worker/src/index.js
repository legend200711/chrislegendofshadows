/**
 * Chris Legend of Shadows — Secure Media Worker (Cloudflare Workers + R2)
 *
 * Routes:
 *   OPTIONS *                 CORS preflight
 *   GET     /health           public health check
 *   POST    /upload/music     Founder: upload an audio file
 *   POST    /upload/gallery   Founder: upload a gallery image
 *   POST    /upload/artwork   Founder: upload track artwork
 *   POST    /upload/avatar    Any signed-in (non-anonymous) user: upload their profile picture
 *   POST    /check-duplicate  Founder: check whether a file name already exists under a prefix
 *   DELETE  /media/:key       Founder: delete an object from R2
 *
 * Security model
 *   Every mutating request carries a Firebase ID token (Authorization: Bearer <token>).
 *   The token is verified against Google's published JWKs (RS256): signature, expiry,
 *   issued-at, audience, issuer, subject and auth_time are all checked. Founder routes
 *   additionally require the token's email to match FOUNDER_EMAIL.
 *   R2 credentials never leave the Worker.
 *
 * Bindings / variables (wrangler.toml [vars] or `wrangler secret put`):
 *   MEDIA_BUCKET         R2 bucket binding
 *   FOUNDER_EMAIL        Founder account email (comma-separated list allowed)
 *   FIREBASE_PROJECT_ID  Firebase project id (e.g. bue12-f6a1f)
 *   MEDIA_PUBLIC_BASE    Public base URL of the bucket (e.g. https://pub-xxxx.r2.dev)
 *   ALLOWED_ORIGINS      Optional comma-separated list of allowed browser origins
 */

/* ─── LIMITS & ALLOWED TYPES ─────────────────────────────────────────── */
const MEDIA = {
  music: {
    types: new Set(["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave", "audio/ogg",
                    "audio/aac", "audio/x-m4a", "audio/mp4", "audio/flac", "audio/x-flac"]),
    exts: /\.(mp3|wav|ogg|oga|aac|m4a|mp4|flac)$/i,
    max: 100 * 1024 * 1024,
    prefix: "music",
    founderOnly: true,
  },
  gallery: {
    types: new Set(["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/avif"]),
    exts: /\.(jpe?g|png|gif|webp|avif)$/i,
    max: 25 * 1024 * 1024,
    prefix: "gallery",
    founderOnly: true,
  },
  artwork: {
    types: new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/avif"]),
    exts: /\.(jpe?g|png|webp|avif)$/i,
    max: 10 * 1024 * 1024,
    prefix: "artwork",
    founderOnly: true,
  },
  avatar: {
    types: new Set(["image/jpeg", "image/png", "image/webp"]),
    exts: /\.(jpe?g|png|webp)$/i,
    max: 1024 * 1024,
    prefix: "avatars",
    founderOnly: false,
  },
};
const DELETABLE_PREFIXES = ["music/", "gallery/", "artwork/", "avatars/"];
const DEFAULT_ORIGINS = ["https://chrislegendofshadows.com", "https://www.chrislegendofshadows.com"];
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

/* ─── CORS ───────────────────────────────────────────────────────────── */
function allowedOrigins(env) {
  const list = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_ORIGINS;
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = allowedOrigins(env);
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name, X-File-Type, X-File-Size",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function respond(request, env, obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...corsHeaders(request, env),
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}

/* ─── BASE64URL ──────────────────────────────────────────────────────── */
function b64urlToBytes(s) {
  let b = s.replace(/-/g, "+").replace(/_/g, "/");
  while (b.length % 4) b += "=";
  const bin = atob(b);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64urlJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

/* ─── FIREBASE ID TOKEN VERIFICATION ─────────────────────────────────── */
let jwksCache = { keys: null, expires: 0 };

async function getSigningKeys(fetchImpl = fetch) {
  const now = Date.now();
  if (jwksCache.keys && jwksCache.expires > now) return jwksCache.keys;
  const res = await fetchImpl(JWKS_URL, { cf: { cacheTtl: 3600 } });
  if (!res.ok) throw new Error("Could not fetch signing keys");
  const body = await res.json();
  const keys = {};
  for (const jwk of body.keys || []) keys[jwk.kid] = jwk;
  const m = /max-age=(\d+)/.exec(res.headers.get("Cache-Control") || "");
  jwksCache = { keys, expires: now + (m ? Number(m[1]) * 1000 : 3600 * 1000) };
  return keys;
}

/** Exposed for tests. */
export function _resetKeyCache() { jwksCache = { keys: null, expires: 0 }; }

export async function verifyFirebaseToken(idToken, projectId, { fetchImpl = fetch, nowSec } = {}) {
  if (!projectId) throw new Error("Server misconfigured");
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) throw new Error("Malformed token");

  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  const now = nowSec ?? Math.floor(Date.now() / 1000);

  if (header.alg !== "RS256") throw new Error("Bad algorithm");
  if (typeof payload.exp !== "number" || payload.exp <= now) throw new Error("Token expired");
  if (typeof payload.iat !== "number" || payload.iat > now + 300) throw new Error("Token issued in the future");
  if (typeof payload.auth_time === "number" && payload.auth_time > now + 300) throw new Error("Bad auth_time");
  if (payload.aud !== projectId) throw new Error("Wrong audience");
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error("Wrong issuer");
  if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128) throw new Error("Bad subject");

  const keys = await getSigningKeys(fetchImpl);
  const jwk = keys[header.kid];
  if (!jwk) throw new Error("Unknown key id");

  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!ok) throw new Error("Invalid signature");
  return payload;
}

function founderEmails(env) {
  return (env.FOUNDER_EMAIL || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
}

async function authenticate(request, env, { founder }, deps) {
  const h = request.headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return { error: respond(request, env, { error: "Sign-in required" }, 401) };
  let payload;
  try {
    payload = await verifyFirebaseToken(h.slice(7).trim(), env.FIREBASE_PROJECT_ID, deps);
  } catch (e) {
    console.warn("token rejected:", e.message);
    return { error: respond(request, env, { error: "Invalid or expired session. Please sign in again." }, 401) };
  }
  const provider = payload.firebase && payload.firebase.sign_in_provider;
  if (provider === "anonymous") return { error: respond(request, env, { error: "A full account is required" }, 403) };
  if (founder) {
    const email = String(payload.email || "").toLowerCase();
    if (!email || !founderEmails(env).includes(email)) {
      return { error: respond(request, env, { error: "Founder access only" }, 403) };
    }
  }
  return { payload };
}

/* ─── HELPERS ────────────────────────────────────────────────────────── */
export function sanitizeName(name) {
  const clean = String(name || "upload").normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.{2,}/g, ".").replace(/_{2,}/g, "_").replace(/^\.+/, "").slice(0, 160);
  return clean || "upload";
}

function publicUrl(env, key) {
  return `${String(env.MEDIA_PUBLIC_BASE || "").replace(/\/$/, "")}/${key}`;
}

/* ─── UPLOAD ─────────────────────────────────────────────────────────── */
async function handleUpload(request, env, kind, deps) {
  const spec = MEDIA[kind];
  const { error, payload } = await authenticate(request, env, { founder: spec.founderOnly }, deps);
  if (error) return error;

  let fileName;
  try { fileName = decodeURIComponent(request.headers.get("X-File-Name") || "upload"); }
  catch { return respond(request, env, { error: "Bad file name" }, 400); }
  const contentType = (request.headers.get("X-File-Type") || request.headers.get("Content-Type") || "")
    .split(";")[0].trim().toLowerCase();
  const length = Number(request.headers.get("Content-Length") || NaN);

  if (!spec.types.has(contentType)) return respond(request, env, { error: `File type not allowed: ${contentType || "unknown"}` }, 415);
  if (!spec.exts.test(fileName)) return respond(request, env, { error: "File extension not allowed" }, 415);
  if (!Number.isFinite(length) || length <= 0) return respond(request, env, { error: "Content-Length required" }, 411);
  if (length > spec.max) return respond(request, env, { error: `File too large. Maximum is ${Math.round(spec.max / 1048576)} MB` }, 413);
  if (!request.body) return respond(request, env, { error: "Empty body" }, 400);

  const isAvatar = kind === "avatar";
  const key = isAvatar
    ? `${spec.prefix}/${payload.sub}.${(/\.(\w+)$/.exec(fileName) || [, "img"])[1].toLowerCase().replace("jpeg", "jpg")}`
    : `${spec.prefix}/${Date.now()}_${sanitizeName(fileName)}`;

  try {
    const obj = await env.MEDIA_BUCKET.put(key, request.body, {
      httpMetadata: {
        contentType,
        cacheControl: isAvatar ? "public, max-age=300" : "public, max-age=31536000, immutable",
      },
      customMetadata: {
        originalName: fileName.slice(0, 200),
        uploadedBy: payload.sub,
        uploadedAt: new Date().toISOString(),
        mediaType: kind,
      },
    });
    const url = publicUrl(env, key) + (isAvatar ? `?v=${Date.now()}` : "");
    return respond(request, env, { ok: true, key: obj.key, url, size: obj.size, mediaType: kind });
  } catch (e) {
    console.error("R2 put failed:", e);
    return respond(request, env, { error: "Upload failed. Please try again." }, 500);
  }
}

/* ─── DELETE ─────────────────────────────────────────────────────────── */
export function isDeletableKey(key) {
  return typeof key === "string" && key.length < 400 && !key.includes("..") && !key.startsWith("/")
    && DELETABLE_PREFIXES.some(p => key.startsWith(p) && key.length > p.length);
}

async function handleDelete(request, env, key, deps) {
  const { error } = await authenticate(request, env, { founder: true }, deps);
  if (error) return error;
  if (!isDeletableKey(key)) return respond(request, env, { error: "Invalid key" }, 400);
  try {
    await env.MEDIA_BUCKET.delete(key);
    return respond(request, env, { ok: true, deleted: key });
  } catch (e) {
    console.error("R2 delete failed:", e);
    return respond(request, env, { error: "Delete failed" }, 500);
  }
}

/* ─── DUPLICATE CHECK ────────────────────────────────────────────────── */
async function handleCheckDuplicate(request, env, deps) {
  const { error } = await authenticate(request, env, { founder: true }, deps);
  if (error) return error;
  const { prefix, fileName } = await request.json().catch(() => ({}));
  if (!["music", "gallery", "artwork"].includes(prefix) || typeof fileName !== "string") {
    return respond(request, env, { error: "prefix and fileName required" }, 400);
  }
  const wanted = fileName.toLowerCase();
  let cursor;
  do {
    const listed = await env.MEDIA_BUCKET.list({ prefix: `${prefix}/`, include: ["customMetadata"], cursor });
    const match = listed.objects.find(o => (o.customMetadata?.originalName || "").toLowerCase() === wanted);
    if (match) return respond(request, env, { exists: true, key: match.key });
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return respond(request, env, { exists: false, key: null });
}

/* ─── ROUTER ─────────────────────────────────────────────────────────── */
export async function handle(request, env, deps = {}) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (method === "GET" && url.pathname === "/health") return respond(request, env, { ok: true, service: "chris-legend-media" });

  const up = /^\/upload\/(music|gallery|artwork|avatar)$/.exec(url.pathname);
  if (method === "POST" && up) return handleUpload(request, env, up[1], deps);
  if (method === "POST" && url.pathname === "/check-duplicate") return handleCheckDuplicate(request, env, deps);
  if (method === "DELETE" && url.pathname.startsWith("/media/")) {
    let key;
    try { key = decodeURIComponent(url.pathname.slice("/media/".length)); }
    catch { return respond(request, env, { error: "Invalid key" }, 400); }
    return handleDelete(request, env, key, deps);
  }
  return respond(request, env, { error: "Not found" }, 404);
}

export default {
  fetch(request, env) { return handle(request, env); },
};
