# Founder Access Setup — One-Time Firebase Configuration

## 1. Enable sign-in providers

Firebase Console → project **bue12-f6a1f** → **Authentication** → **Sign-in method**:

- **Email/Password**: required, for the Founder sign-in.
- **Anonymous**: required. Visitors have no sign-in screen. Their browser gets an invisible guest ID on
  their first post, so the rules can enforce ownership, rate limits and bans.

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
- Comments and chat: read by everyone. Posting needs a guest ID or the Founder account and must not
  be banned, with a server-side rate limit (comments 15 s, chat 2 s). People can edit or delete **only
  their own** posts, and the Founder can delete anything. Names like "Chris", "Founder" and "Admin"
  are reserved for the Founder.
- Profiles (`/users/$uid`) and synced favorites/playlists (`/userData/$uid`) are for real accounts
  (the Founder) and writable only by their owner. Presence is writable only by its owner.
- Reports are write-only for users and readable by the Founder; bans are Founder-only.
- Everything not listed is denied.

## How Founder login works

1. Click the small ☽ at the bottom right of any page, or go to `login.html`. The old `founder-login.html` link redirects there too.
2. Once signed in as the Founder, a **Founder dashboard** link appears in the account menu.
3. `music-library-admin.html` shows an access-denied panel to everyone else. The page is only a UI:
   the real protection is the database rules and the Worker, which both re-check the Founder email
   on every write.
