# Founder Access Setup — One-Time Firebase Configuration

## 1. Enable sign-in providers

Firebase Console → project **bue12-f6a1f** → **Authentication** → **Sign-in method**:

- **Email/Password** — required (Founder and member accounts).
- **Google** — optional. The "Continue with Google" button on `login.html` only works once this is enabled.

Under **Authentication → Settings → Authorized domains** make sure `chrislegendofshadows.com`
and `www.chrislegendofshadows.com` are listed.

## 2. The Founder account

The Founder is whoever signs in with the email listed in `FOUNDER_EMAILS` (`assets/js/config.js`).
The same address is hard-coded in the database rules (`tools/build-rules.mjs`) and set as the
Worker secret `FOUNDER_EMAIL`; **all three must match**.

Create it under **Authentication → Users → Add user** if it does not exist yet, with a strong
password. Recommended: verify the address (sign in, open **Profile → Resend verification email**),
because the admin check is email-based.

## 3. Database rules

```bash
node tools/build-rules.mjs          # regenerates firebase-rules.json
firebase deploy --only database     # or paste firebase-rules.json into Console → Realtime Database → Rules
```

Summary of what the rules enforce:

- Music and gallery: public read, Founder-only write.
- Comments and chat: read by everyone, posted only by signed-in non-anonymous, non-banned users,
  with a server-side rate limit (comments 15 s, chat 2 s). Users can edit/delete **only their own**
  posts; the Founder can delete anything.
- Profiles (`/users/$uid`), favorites/playlists (`/userData/$uid`) and presence are writable only by
  their owner.
- Reports are write-only for users and readable by the Founder; bans are Founder-only.
- Everything not listed is denied.

## How Founder login works

1. Sign in at `login.html` (the old `founder-login.html` link redirects there).
2. Once signed in as the Founder, a **Founder dashboard** link appears in the account menu.
3. `music-library-admin.html` shows an access-denied panel to everyone else. The page is only a UI:
   the real protection is the database rules and the Worker, which both re-check the Founder email
   on every write.
