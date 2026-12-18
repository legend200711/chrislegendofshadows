# Deployment & manual configuration

The website itself still deploys exactly as before: **push to `main` → GitHub Pages**
(`.github/workflows/static.yml`), served at `chrislegendofshadows.com`.
There is no build step.

Some steps need **your Firebase or Cloudflare account**. They could not be done from
here, and they are marked 🔑. Do them in this order.

---

## 🔑 1. Deploy the database rules (Firebase). Required.

The new site writes data in the shape the new rules expect (guest IDs, rate-limit stamps,
reserved names). **Deploy the rules at the same time as the site.** With the old rules, chat
reactions, reports and moderation will be refused.

```bash
npm install -g firebase-tools        # once
firebase login                       # once
node tools/build-rules.mjs           # regenerates firebase-rules.json (already up to date in the repo)
firebase deploy --only database      # project bue12-f6a1f, from .firebaserc
```

You can also paste `firebase-rules.json` into **Firebase Console → Realtime Database → Rules → Publish**.

Existing data is kept. Old comments and chat messages, which have no owner uid, stay visible;
only the Founder can delete them.

## 🔑 2. Authentication settings (Firebase)

In **Console → Authentication → Sign-in method**:
- **Anonymous: enable it. Required.** Visitors have no sign-in screen. When they first post, the site
  gives their browser an invisible guest ID through Firebase's Anonymous provider, so the rules can
  enforce ownership, rate limits and bans. Until this is on, posting shows "isn't switched on yet"
  (reading still works).
- **Email/Password**: must be enabled, for your Founder sign-in. It already is if the Founder login worked.
- Google and other providers aren't used; leave them off.

Optional: in **Authentication → Settings → User account cleanup** (shown on projects with Identity
Platform), you can have unused anonymous guest IDs deleted automatically after 30 days.

In **Authentication → Settings → Authorized domains**: make sure `chrislegendofshadows.com` and
`www.chrislegendofshadows.com` are listed (sign-in and password-reset links need this).

Recommended: **verify the Founder email address.** Sign in, open Profile, and press "Resend
verification email". Admin rights are granted by email address, so a verified address is the safest setup.

## 🔑 3. Redeploy the upload Worker (Cloudflare). Required for uploads.

The old Worker could not verify Firebase tokens: its certificate import always failed, so
uploads were broken. The new Worker also adds the `/upload/avatar` (profile pictures) and
`/upload/artwork` endpoints.

```bash
cd upload-worker
npm install
npm test                      # 10 tests, no Cloudflare account needed
npx wrangler login            # once
npx wrangler deploy
```

The secrets you set before are kept. If you ever need to set them again:

```bash
npx wrangler secret put FOUNDER_EMAIL         # the Founder's email
npx wrangler secret put FIREBASE_PROJECT_ID   # bue12-f6a1f
npx wrangler secret put MEDIA_PUBLIC_BASE     # https://pub-XXXX.r2.dev (your bucket's public URL)
```

Allowed browser origins are in `wrangler.toml` → `ALLOWED_ORIGINS`. The default is the apex
and www domains.

If the Worker URL ever changes, update `WORKER_URL` in `assets/js/config.js`.

## 🔑 4. R2 bucket CORS (Cloudflare). Check it.

**R2 → chris-legend-media → Settings → CORS policy.** Media is read with plain GET, and seeking
in audio uses Range requests:

```json
[{ "AllowedOrigins": ["https://chrislegendofshadows.com", "https://www.chrislegendofshadows.com"],
   "AllowedMethods": ["GET", "HEAD"], "AllowedHeaders": ["*"], "MaxAgeSeconds": 86400 }]
```

## 🔑 5. Restrict the Firebase API key (Google Cloud). Recommended.

The Firebase web config in `assets/js/config.js` is public by design: it identifies the project,
and access is controlled by the rules. To stop other websites from using your quota, go to
**Google Cloud Console → APIs & Services → Credentials → Browser key** and set
**Application restrictions → Websites** to:

```
https://chrislegendofshadows.com/*
https://www.chrislegendofshadows.com/*
```

Add `http://localhost/*` too if you test locally.

## 6. Merge and publish the site

Merge this branch into `main`. The **Deploy site to GitHub Pages** workflow publishes the site.
The **Tests** workflow runs every test suite on each push and pull request.

In **GitHub → Settings → Pages**, make sure the source is **GitHub Actions**. The old Jekyll
workflow was removed, because two deploys were racing each other.

---

## What changes for visitors

- **No sign-in for visitors.** They type a name and chat or comment; favorites and playlists are
  saved on their device. Each browser gets an invisible guest ID, so people can only edit or delete
  their own posts, spam is rate-limited, bans work, and nobody can post as "Chris" or "Founder".
- You sign in through the small ☽ link at the bottom right of every page (or `founder-login.html`).
- Music keeps playing while visitors move around the site, and their last track is restored when they come back.
- Old links still work: `chat room.html`, `founder-login.html` and `founde/` redirect to their new pages.
- After you deploy an update, returning visitors see a small "New version available — Update" bar.

## Running the tests locally

Requirements: Node 20+ (CI uses 22) and Java 11+ (CI uses 21) (for the Firebase emulators).

```bash
cd upload-worker && npm install && npm test   # Worker
cd ../tests && npm install
npx playwright install chromium               # once
npm run test:syntax
npm run test:links
npm run test:rules                            # starts the emulators itself
npm run test:e2e                              # starts the emulators itself; screenshots → tests/screenshots/
```

To try the site against local emulators, run `tests/node_modules/.bin/firebase emulators:start --only database,auth`
from the repo root (it loads `firebase-rules.json`), serve the repo root on `http://localhost:<port>`, and in the browser console run
`localStorage.useEmulators = "1"`.

## Rolling back

Everything from before the overhaul is in commit `210151d`:

```bash
git checkout 210151d -- <file>      # one file
git revert <overhaul-commit>        # the whole change
```

If you roll back the site, also roll back the rules. The old rules are in
`git show 210151d:firebase-rules.json`.
