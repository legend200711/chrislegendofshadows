# Cloudflare R2 Media Integration — Deployment Guide

## What Was Built

```
┌─────────────────────────────────────────────────┐
│               CHRIS LEGEND OF SHADOWS            │
│                                                   │
│  Public Website ──────── reads ──────────────>   │
│    music-player.html      Firebase /music         │
│    gallery.html           Firebase /gallery       │
│    gallery.html           Firebase /comments      │
│                                                   │
│  Founder Control ──────────────────────────────> │
│    music-library-admin.html                       │
│      │                                            │
│      ├─ POST file + Firebase ID token             │
│      │     ↓                                      │
│      │  Cloudflare Worker (chris-legend-media)    │
│      │  • Verifies Firebase ID token              │
│      │  • Confirms Founder email                  │
│      │  • Writes file to R2                       │
│      │  • Returns public R2 URL                   │
│      │     ↓                                      │
│      └─ Saves metadata to Firebase /music         │
│                          Firebase /gallery        │
└─────────────────────────────────────────────────┘
```

---

## Step 1 — Create the R2 Bucket

```bash
cd upload-worker
npm install

# Create the bucket
npx wrangler r2 bucket create chris-legend-media
```

---

## Step 2 — Enable Public Access on the Bucket

1. Go to **Cloudflare Dashboard → R2 → chris-legend-media → Settings**
2. Under **Public Access**, enable the **r2.dev** subdomain
3. Copy the public URL — it looks like:
   `https://pub-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.r2.dev`

---

## Step 3 — Set Worker Secrets

```bash
cd upload-worker

# The exact Founder email
npx wrangler secret put FOUNDER_EMAIL
# Enter: christijerina46@gmail.com

# Firebase Project ID
npx wrangler secret put FIREBASE_PROJECT_ID
# Enter: bue12-f6a1f

# The public R2 base URL from Step 2
npx wrangler secret put MEDIA_PUBLIC_BASE
# Enter: https://pub-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.r2.dev
```

---

## Step 4 — Deploy the Worker

```bash
cd upload-worker
npx wrangler deploy
```

The worker will be available at:
`https://chris-legend-media.YOUR-SUBDOMAIN.workers.dev`

---

## Step 5 — Point the Website at the Worker URL

The Worker URL is set in one place: `assets/js/config.js` → `WORKER_URL`
(currently `https://chris-legend-media.nthntjrn.workers.dev`). Change it only if
your deployed Worker lives at a different address.

---

## Step 6 — Update Firebase Security Rules

The rules are generated from `tools/build-rules.mjs` (edit that file, never the JSON by hand):

```bash
node tools/build-rules.mjs          # regenerates firebase-rules.json
firebase deploy --only database     # or paste firebase-rules.json into Console → Realtime Database → Rules
```

---

## Step 7 — Configure CORS on the R2 Bucket

1. Go to **Cloudflare Dashboard → R2 → chris-legend-media → Settings → CORS Policy**
2. Add this CORS rule:

```json
[
  {
    "AllowedOrigins": ["https://chrislegendofshadows.com"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "MaxAgeSeconds": 86400
  }
]
```

> Note: The Worker handles uploads (POST), so only GET/HEAD needs to be in R2 CORS.
> The Worker itself sets CORS headers for upload responses.

---

## Step 8 — Test the System

Automated (no Cloudflare account needed): `cd upload-worker && npm test` runs the Worker's
token-verification, permission and validation tests against a mocked R2 bucket.

Manual, after deploying:

1. **Logged out**: `curl -X POST https://<worker>/upload/music` → `401`
2. **Normal user**: upload music with a non-Founder token → `403` (only `/upload/avatar` is allowed for normal users)
3. **Founder**: sign in at `login.html`, open **Admin** (`music-library-admin.html`) → uploads work
4. A normal signed-in user can change their profile picture on `profile.html` (uses `/upload/avatar`, 1 MB max)

### Endpoints

| Method | Path | Who | Limits |
|--------|------|-----|--------|
| POST | `/upload/music` | Founder | audio types, 100 MB |
| POST | `/upload/gallery` | Founder | images, 25 MB |
| POST | `/upload/artwork` | Founder | images, 10 MB |
| POST | `/upload/avatar` | any verified account (not anonymous) | images, 1 MB, stored as `avatars/<uid>.<ext>` |
| GET | `/check-duplicate?type=&name=` | Founder | — |
| DELETE | `/delete?key=` | Founder | only keys under `music/`, `gallery/`, `artwork/`, `avatars/` |

---

## Architecture Notes

### What's in Firebase vs R2

| Content | Location |
|---------|----------|
| Audio files (.mp3, .wav, etc.) | **R2** |
| Gallery images (.jpg, .png, etc.) | **R2** |
| Track metadata (title, URL, duration, etc.) | **Firebase /music** |
| Gallery image metadata (title, URL, etc.) | **Firebase /gallery** |
| Comments | **Firebase /comments** |
| Authentication | **Firebase Auth** |

### Security Model

```
Browser (Founder) ──── Firebase ID Token ──→ Worker
                                              │
                                              ├─ verifyFirebaseToken()
                                              │   • checks signature via Google public keys
                                              │   • validates expiry, audience, issuer
                                              │
                                              ├─ checks email === FOUNDER_EMAIL
                                              │
                                              └─ uploads to R2 ── returns public URL
```

R2 credentials **never leave the Worker**. The browser never sees them.

### Existing Media

The built-in gallery images (Sam I Am, Tam, Wolf) are served as optimized WebP copies from
`assets/img/`; the original PNGs are kept in the repo root. Firebase `/music` and `/gallery`
entries keep their existing schema — no data was deleted or migrated.

---

## File Summary

| File | Purpose |
|------|---------|
| `upload-worker/wrangler.toml` | Worker config, R2 binding, allowed origins |
| `upload-worker/src/index.js` | Secure upload Worker (JWKS-verified Firebase tokens) |
| `upload-worker/test/worker.test.js` | Worker tests (`npm test`) |
| `tools/build-rules.mjs` → `firebase-rules.json` | Realtime Database security rules |
| `assets/js/config.js` | Public Firebase config, Worker URL, Founder email, social links |
| `assets/js/media.js` | Browser upload/delete client |
| `music-library-admin.html` + `assets/js/pages/admin.js` | Founder dashboard |
