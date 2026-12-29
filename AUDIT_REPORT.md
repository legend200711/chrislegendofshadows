# Chris Legend of Shadows: Audit & Overhaul Report

**Restore point:** every file from before this overhaul is in git commit `210151d`.
To bring any single file back: `git checkout 210151d -- <file>`. The original PNG artwork
(`wolf.png`, `tam.png`, `samiam.png`) is kept unchanged in the repo root.

Deployment and the steps that need your Firebase or Cloudflare account are in **[DEPLOYMENT.md](DEPLOYMENT.md)**.

---

## 1. Audit findings (state before the overhaul)

### Critical: security
| # | Finding | Impact |
|---|---------|--------|
| S1 | **Chat had no authentication at all.** The rule `messages/$id: ".write": "!data.exists() \|\| founder"` let anyone create messages with any content, any name and any size. | Spam, impersonation and storage abuse. Anyone could post as "Chris". |
| S2 | **No validation anywhere.** Comments and chat accepted arbitrary fields, unlimited sizes and client-set timestamps. | Garbage or huge payloads, and fake dates. |
| S3 | **Presence was writable by anyone** (`auth == null` was allowed). | Fake online users, and wiping other people's presence. |
| S4 | **No rate limiting or spam protection.** | Flooding. |
| S5 | **The default for unlisted paths was not deny**, and `docs/firebase-database-rules.json` contradicted `firebase-rules.json`. | It was unclear which rules were live, and easy to deploy the wrong ones. |
| S6 | The upload Worker imported Google's X.509 certificates as `spki`. That always throws `DataError`, so **every upload failed** (verified in a test). Error messages also leaked internals. | The admin uploads were broken. |
| S7 | The Worker did not check the token's `iat` or `auth_time`, did not reject anonymous tokens, did not require `Content-Length`, and allowed `DELETE` on any key, including `..` paths. | Weaker token checks and possible deletion outside media folders. |
| S8 | `progressier.js` imported a third-party service worker script that nothing used. | Third-party code running at the site's origin for no reason. |
| S9 | Inline scripts everywhere and no Content-Security-Policy. | No defence-in-depth against XSS. Several pages built HTML from user text with `innerHTML`. |

### Functional bugs
| # | Finding |
|---|---------|
| B1 | Music stopped on every page change: each page was a separate full load with its own `<audio>`. |
| B2 | Two different Firebase app instances on one page (`music-player.html`), plus a localStorage "blob" fallback that stored audio as data URLs and quickly hit the storage quota. |
| B3 | Gallery comments were pushed **without a uid while signed out**. The rules required auth, so they failed, and those that existed could never be deleted by their owner. |
| B4 | Chat reactions had no rules, so default-deny refused every reaction. Chat "auto-delete old messages" ran in the visitor's browser and was refused for everyone except the Founder. |
| B5 | Chat presence had no periodic heartbeat (it only re-registered on tab focus), and any visitor's browser deleted entries older than 5 minutes. People with the chat open for more than 5 minutes vanished from the online list. |
| B6 | `index.html` scaled the whole `body` with a CSS transform. That broke `position: fixed`, blurred text and caused horizontal overflow on phones. |
| B7 | The service worker served JS and CSS cache-first with a manual version bump, so visitors could get new HTML with old scripts after a deploy. The page also force-reloaded on `controllerchange`. |
| B8 | Two GitHub Pages deploy workflows (`static.yml` and `jekyll-gh-pages.yml`) raced each other on every push. Jekyll processing could also drop files. |
| B9 | `music.html` had a stray "c" character rendered on the page. |
| B10 | The manifest icons pointed at the 2.8 MB `wolf.png` with `sizes: "any"`, the same file was also used as the maskable icon, and there were no 192 px or 512 px icons, so the install icon was poor. |
| B11 | The legacy founder login lived in two places (`founder-login.html`, `founde/index.html`) with duplicated config. |

### Performance
- Gallery and hero images were 2.6–3.1 MB PNGs. They are now WebP at 600 px and 1200 px (64–271 KB), and a 2.8 MB PNG was being used as the app icon.
- Three full-screen canvases animated at once on the home page, even when the tab was hidden. There is now one canvas, DPR-capped, paused when hidden, and static when the visitor prefers reduced motion.
- Large inline CSS and JS was duplicated in every page (more than 6,000 lines). It is now one shared stylesheet and ES modules that are cached once.

---

## 2. What was built / changed

### Architecture (still static GitHub Pages, no build step)
- **One shared shell** (`assets/js/app.js`): header (one nav for all screen sizes; no hamburger menu), footer and the global player bar.
- **Client-side navigation**: links swap only `<main>`, so **music keeps playing across pages**. Every page is still a real HTML file. Deep links, refresh, back/forward and search engines all work, and the site falls back to normal navigation if anything fails.
- **Single Firebase instance** (`assets/js/firebase.js`), configured once in `assets/js/config.js`.
- **CSP on every page**. No inline scripts, and all user text is rendered as text, never as HTML.

### Music system (`player.js`, `library.js`, `userlib.js`, `now-playing.js`, `pages/music.js`)
- **One Music page** (`music.html`) holds the big player, the library and the queue (the "Up next" tab). The old `music-player.html` address redirects there.
- Persistent playback across navigation. Play/pause, next/previous, seek (click or drag, with a buffered indicator), volume and mute.
- Shuffle (keeps the original order so it can be undone) and repeat (off, all, one).
- The queue can be viewed, reordered by jumping to a track, added to and removed from.
- Session restore: after a reload or a return visit, the last track comes back paused at the same position.
- Search (title, album, genre, year), sort (featured, newest, oldest, A–Z, longest) and an album filter.
- **Favorites, Recently played (last 30) and Playlists.** Visitors' lists are saved on their device, with no account needed. The Founder's lists sync to the Founder account.
- Artwork, artist and album shown everywhere, with a fallback image.
- Media Session API: lock-screen and headset controls with artwork.
- Keyboard shortcuts: Space, Shift+←/→ and M.
- A broken file is skipped automatically, up to 5 in a row, and an error toast is shown. The library is cached so it loads instantly and still lists tracks offline.
- **R2 is untouched:** tracks keep the same `/music` schema (`src`, `r2Key`, `art`, …), and files are still served from the same R2 bucket.

### Community
- **No sign-in screen for visitors.** A visitor just types a name (remembered on their device) to chat or comment. On their first post, react or report, the browser silently gets a Firebase *anonymous* guest ID. There is no form, password or email; the ID only lets the database rules tell visitors apart. So rate limits, "edit or delete only your own" and bans keep working. No guest ID is created just by browsing.
- **No impersonation:** names such as "Chris", "Chris Legend of Shadows", "Founder", "Admin" and "Moderator" are reserved for the Founder. The database rules enforce this. Ordinary names like "Christina" are fine. An author's name can't be changed by editing a post.
- **Founder sign-in** (email and password, plus password reset) is reached through a discreet ☽ link in the footer and the old founder URLs. Redirects after sign-in are restricted to same-site pages, which closes an open-redirect hole.
- **Founder profile:** display name, bio, and a profile picture (resized in the browser and uploaded through the Worker's `/upload/avatar`, 1 MB max). Default names are never derived from the email address.
- **Chat:** three rooms (Lobby, Music, Art). Real-time messages, online list with a heartbeat, reactions, edit and delete of your own messages, report, a "new messages" pill, Enter to send and Shift+Enter for a new line. Anyone can read and post. Guests appear in the online list once they have chatted. On phones, tapping a message shows its buttons.
- **Comments / guestbook** on the gallery: same ownership model, edit and delete your own, report.
- **Moderation:** report button, Founder dashboard reports queue, delete any message or comment, purge old chat, and ban/unban (⛔ next to any message, comment or report). A ban is enforced by the database rules, not just the UI. *Limit:* a guest ban applies to that browser's guest ID, so a determined person can return by clearing their browser data or using another device. Rate limits and delete-on-sight still apply to them.
- **Spam protection:** server-enforced rate limits (chat 2 s, comments 15 s, reports 10 s), length limits, a link and repeated-character filter, and duplicate-message blocking.
- **Ownership is enforced by the rules.** Users cannot edit or delete anyone else's content, profile, favorites or presence. Tested.

### Founder dashboard (`music-library-admin.html`)
- Music: drag-and-drop multi-file upload with per-file progress, automatic title from the filename, duration detection, duplicate check against R2. Failed files stay in the list with their error, and pressing Upload again retries them.
- Edit title, artist, album, genre and year, and upload artwork. Reorder the featured order. Delete either the entry only, or the entry and the R2 file.
- Gallery: upload, title, reorder and delete.
- Moderation: reports, per-room chat, purge, comments.
- Users & bans: searchable member list with online status, ban and unban.

### Security backend
- **`firebase-rules.json`** is generated from `tools/build-rules.mjs`. It denies by default, validates every field, uses server timestamps only, and enforces rate limits, bans and ownership. Legacy data (old comments and messages without a uid) stays readable but can only be deleted by the Founder.
- **Worker** (`upload-worker/src/index.js`):
  - Token verification is rewritten using Google's JWKS with RS256 WebCrypto, and checks `alg`, `kid`, `exp`, `iat`, `auth_time`, `aud`, `iss` and `sub`. Anonymous tokens are refused.
  - Every endpoint has a MIME and size allow-list, and `Content-Length` is required.
  - CORS is allowed only from the site's origins.
  - Deletes are limited to the media prefixes and `..` is rejected. Errors returned to the browser are generic.

### Design
- A cinematic dark-fantasy design system (`assets/css/site.css`):
  - Colours: a midnight and electric-blue base with neon-green accents.
  - Surfaces: glassmorphism cards and glow states.
  - Effects: one ambient canvas with embers, sparks and occasional lightning.
- Typography is Cinzel / Cinzel Decorative for display text and Outfit for body text.
- Mobile-first throughout, with fluid type and 44 px touch targets. On phones the nav links sit in a row under the logo (no hamburger menu). There is no horizontal overflow on any page (tested at 390 px).
- Accessible: skip link, visible focus rings, ARIA roles for tabs and dialogs, `prefers-reduced-motion` respected, and a `<noscript>` navigation.
- Home: orbital hero with the wolf emblem, latest tracks, streaming links and a community call-out. The About page keeps the original story text with its typewriter effect, now skippable and shown once per session.

### Performance
- WebP images with `srcset`, explicit sizes and lazy loading. Fonts are preconnected with `display=swap`, and JS modules load only on the pages that use them.
- Service worker v8:
  - HTML, JS, CSS and JSON are network-first, so a deploy shows up straight away.
  - Images and fonts are cache-first.
  - It never touches Firebase, R2, cross-origin or range (audio seek) requests.
  - Offline fallback pages are included.
- When a new version is deployed, a "New version available — Update" bar appears; nothing reloads by itself.

### Repository / deployment
- One deploy workflow (`.github/workflows/static.yml`). It publishes only the site files, not tests, tools, the worker or docs. `.nojekyll` was added.
- A new CI workflow (`.github/workflows/test.yml`) runs all the test suites on every push and pull request.
- The legacy URLs `chat room.html`, `founder-login.html` and `founde/` redirect to their new pages, so old links and bookmarks keep working.

### Removed (with reasons)
| File | Why |
|------|-----|
| `.github/workflows/jekyll-gh-pages.yml` | Duplicate deploy that raced `static.yml`. |
| `progressier.js` | Unreferenced third-party service-worker import (security and perf risk). |
| `docs/firebase-database-rules.json` | Outdated and conflicting copy of the rules. `firebase-rules.json` is now the only source. |
| Chat "auto-delete old messages" | It could never work from a visitor's browser. It is replaced by the Founder's **Purge** button. |
| Unauthenticated chat posting (anyone could write anything as anyone) | Replaced by guest IDs with rules-enforced ownership, rate limits, bans and reserved names (see S1). Old messages and comments are preserved and still displayed. |
| Visitor accounts (registration, Google sign-in, member profiles, synced playlists) | Removed at your request: visitors use the site without signing in. Only the Founder signs in. |

---

## 3. Bugs found and fixed during testing

The tests caught these:
- The CSP blocked Firebase's long-polling transport and iframe, so the database would have failed on networks without WebSockets. `script-src` and `frame-src` were updated.
- **First visit reloaded the page:** the service worker's first activation triggered the reload handler and wiped what the visitor was doing. The page now reloads only when an existing worker is replaced.
- Player state could be lost when the tab was closed within 250 ms of a change. It is now saved immediately on `pagehide` or when the tab is hidden.
- The music search box was wiped when the library finished loading. The list now refreshes in place.
- The profile "Saved" message vanished because the saved profile re-rendered the page.
- Text typed while a comment or chat message was still sending got cleared when the send completed. The box now clears on send and restores the text if the server refuses it.
- The comment and chat composers were rebuilt on unrelated session updates, losing half-typed text.
- Deleting a chat message left its reactions orphaned, because the reactions were removed after the message, when the owner check no longer passes. Both are now removed in one atomic write.
- Rate-limit errors were not recognised. The SDK reports them in `message`, not `code`.
- Default display names used the email prefix (a privacy leak). That is replaced with "Legend XXXX".
- A stale `<main>` reference after navigation, accumulating document listeners in menus and emoji pickers, the queue scrolling the whole page, a race in profile creation on registration, and `sanitizeName` letting `..` through.

---

## 4. Test results (all run in this environment)

| Suite | Command | Result |
|-------|---------|--------|
| Worker (token verification with real RS256 signatures, permissions, validation, CORS, delete prefixes) | `cd upload-worker && npm test` | **10 / 10 pass** |
| Database rules against the Firebase emulator (every path: guests, ownership, reserved names, validation, rate limits, bans, legacy data, default-deny) | `cd tests && npm run test:rules` | **15 / 15 pass** |
| Syntax: every JS file, inline script and JSON file | `cd tests && npm run test:syntax` | **OK (68 files)** |
| Links: every href, src, import, data-page module, manifest and SW precache entry | `cd tests && npm run test:links` | **OK (13 pages, 21 modules)** |
| End-to-end in Chromium against the Firebase Auth and Database emulators running the production rules (details below) | `cd tests && npm run test:e2e` | **10 / 10 pass** (two consecutive full runs plus a final one) |

The end-to-end suite covers:
- home page and live track list
- music continuing across navigation and restoring after a reload
- library search, sort, favorites, playlists and recently played
- full player: shuffle, repeat, queue and seek
- no sign-in prompts for visitors; guest comments with a remembered name, reserved-name refusal, ownership (also across a reload and against another visitor) and rate limit
- two-guest real-time chat with presence, reactions, report, rate limit and delete, plus a brand-new visitor who can write straight away
- Founder dashboard: gating, upload, edit, reports, banning a guest from their message (then enforced in chat and the guestbook), and the Founder profile
- tapping a message on a phone to show its buttons
- mobile header nav (all links visible, no hamburger) and no overflow on all pages
- legacy redirects, the 404 page and the offline service worker
- **zero console errors or CSP violations** across all of the above

Screenshots (desktop and 390 px mobile for every page) are written to `tests/screenshots/` and were reviewed.

### Not tested here (and why)
- **The live Firebase project and the deployed Cloudflare Worker / R2.** This environment has no access to your accounts. Uploads were tested against a stub Worker in the browser tests and against a mocked R2 bucket in the Worker tests.
- The Spotify and YouTube embeds (third-party, blocked in tests).
- Real iOS Safari or Android devices. Mobile was tested with Chromium phone emulation.
