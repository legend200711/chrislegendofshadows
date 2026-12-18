// Generates firebase-rules.json (Realtime Database security rules).
// Run: node tools/build-rules.mjs     Deploy: firebase deploy --only database
//
// Why a generator? RTDB rules have no functions, so the same "is admin" / "is banned"
// expressions would otherwise be copy-pasted dozens of times. Edit here, regenerate, commit both.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The Founder account. Must match FOUNDER_EMAILS in assets/js/config.js and the worker's FOUNDER_EMAIL secret.
const FOUNDER_EMAIL = "christijerina46@gmail.com";
const ROOMS = "/^(LOBBY|MUSIC|ART)$/";

const signedIn = "auth != null";
const fullAccount = "auth != null && auth.token.firebase.sign_in_provider !== 'anonymous'";
const admin = `(auth != null && auth.token.email === '${FOUNDER_EMAIL}')`;
const notBanned = "!root.child('moderation').child('bans').child(auth.uid).exists()";
const str = (p, min, max) => `newData.child('${p}').isString() && newData.child('${p}').val().length >= ${min} && newData.child('${p}').val().length <= ${max}`;
const httpsUrl = (max = 600) => `newData.isString() && newData.val().length <= ${max} && newData.val().beginsWith('https://')`;
const no = { ".validate": false };

/** Visitors post as guests (anonymous Firebase auth, no sign-in screen), so the display name is free text.
 *  Names that would impersonate the artist or staff are reserved for the Founder. */
const RESERVED = "/^ *(.*chris.*legend.*|.*legend of shadows.*|chris|the founder|founder|admin|administrator|moderator|mod|staff|official) *$/";
const nameOk = (p) => `(${admin} || !newData.child('${p}').val().toLowerCase().matches(${RESERVED}))`;

/** Rate limit: the write must also stamp rateLimits/<uid>/<kind> = now (which itself enforces spacing). */
const stamped = (kind, depth) => `newData${".parent()".repeat(depth)}.child('rateLimits').child(auth.uid).child('${kind}').val() === now`;

/** Shared rules for a user-authored post (chat message or comment). */
function postRules({ textMax, depth, kind, extraWrite = "true" }) {
  return {
    ".write": [
      `${signedIn} && ${extraWrite} && (`,
      // create: must be your own post (guest or account), not banned
      `(!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid && ${notBanned})`,
      // edit / delete your own
      ` || (data.exists() && data.child('uid').val() === auth.uid && (!newData.exists() || (newData.child('uid').val() === auth.uid && ${notBanned})))`,
      // admin may delete anything
      ` || (!newData.exists() && ${admin})`,
      `)`,
    ].join(""),
    ".validate": [
      `newData.hasChildren(['uid','name','message','time']) && ${str("name", 1, 40)} && ${str("message", 1, textMax)} && newData.child('time').isNumber()`,
      // new posts: no reserved names; edits: the author name cannot change
      ` && ((!data.exists() && ${nameOk("name")}) || (data.exists() && newData.child('name').val() === data.child('name').val()))`,
      ` && ((!data.exists() && newData.child('time').val() === now && ${stamped(kind, depth)})`,
      ` || (data.exists() && newData.child('time').val() === data.child('time').val()))`,
    ].join(""),
    uid: { ".validate": "newData.isString() && newData.val().length <= 128" },
    name: {}, message: {}, time: {},
    photoURL: { ".validate": httpsUrl() },
    edited: { ".validate": "newData.isNumber() && newData.val() <= now" },
    $other: no,
  };
}

const mediaItem = {
  ".validate": `newData.hasChildren(['title','src']) && ${str("title", 1, 200)} && newData.child('src').isString() && newData.child('src').val().beginsWith('https://')`,
};

const rules = {
  rules: {
    ".read": false,
    ".write": false,

    // Public catalogue — Founder-managed (admin dashboard).
    music: { ".read": true, ".write": admin, ".indexOn": ["added", "order"], $track: mediaItem },
    gallery: { ".read": true, ".write": admin, ".indexOn": ["added", "order"], $image: mediaItem },

    // Gallery guestbook comments. Old comments (no uid) stay readable; only the admin can delete them.
    comments: {
      ".read": true,
      ".indexOn": ["time"],
      $commentId: postRules({ textMax: 1000, depth: 2, kind: "comment" }),
    },

    rooms: {
      $room: {
        messages: {
          ".read": true,
          ".indexOn": ["time"],
          $msg: postRules({ textMax: 500, depth: 4, kind: "chat", extraWrite: `$room.matches(${ROOMS})` }),
        },
        reactions: {
          ".read": true,
          $msg: {
            // the message owner or admin may clear all reactions when deleting a message
            ".write": `${signedIn} && !newData.exists() && (${admin} || root.child('rooms').child($room).child('messages').child($msg).child('uid').val() === auth.uid)`,
            $emoji: {
              $uid: {
                ".write": `${signedIn} && auth.uid === $uid && ${notBanned} && $emoji.matches(/^(fire|laugh|skull|heart|bolt)$/) && root.child('rooms').child($room).child('messages').child($msg).exists()`,
                ".validate": "newData.val() === true",
              },
            },
          },
        },
        presence: {
          ".read": true,
          $uid: {
            ".write": `${signedIn} && $room.matches(${ROOMS}) && (auth.uid === $uid || (!newData.exists() && ${admin}))`,
            ".validate": `newData.hasChildren(['name','ts']) && ${str("name", 1, 40)} && ${nameOk("name")} && newData.child('ts').isNumber()`,
            name: {}, ts: {}, photoURL: { ".validate": httpsUrl() }, $other: no,
          },
        },
      },
    },

    // Global online status (written by the owner; cleared via onDisconnect).
    status: {
      ".read": true,
      $uid: {
        ".write": `${signedIn} && auth.uid === $uid`,
        ".validate": "newData.hasChildren(['state','last']) && newData.child('state').isString() && newData.child('state').val().matches(/^(online|offline)$/) && newData.child('last').isNumber()",
        state: {}, last: {}, $other: no,
      },
    },

    // Public profiles. Users cannot grant themselves roles — no role field is allowed.
    users: {
      ".read": true,
      $uid: {
        ".write": `${fullAccount} && auth.uid === $uid`,
        ".validate": `newData.hasChildren(['displayName','createdAt']) && ${str("displayName", 1, 40)} && newData.child('createdAt').isNumber() && (!data.exists() || newData.child('createdAt').val() === data.child('createdAt').val())`,
        displayName: {}, createdAt: {},
        photoURL: { ".validate": httpsUrl() },
        bio: { ".validate": "newData.isString() && newData.val().length <= 300" },
        updatedAt: { ".validate": "newData.isNumber() && newData.val() <= now" },
        $other: no,
      },
    },

    // Private per-user music data: favorites, recently played, playlists.
    userData: {
      $uid: {
        ".read": `${signedIn} && auth.uid === $uid`,
        ".write": `${fullAccount} && auth.uid === $uid`, // guests keep favorites/playlists on their device
        favorites: { $track: { ".validate": "$track.length <= 64 && newData.isNumber()" } },
        recent: { $track: { ".validate": "$track.length <= 64 && newData.isNumber()" } },
        playlists: {
          $pl: {
            ".validate": `$pl.length <= 64 && newData.hasChildren(['name','created']) && ${str("name", 1, 60)} && newData.child('created').isNumber()`,
            name: {}, created: {},
            updated: { ".validate": "newData.isNumber()" },
            tracks: { $i: { ".validate": "$i.matches(/^[0-9]{1,3}$/) && newData.isString() && newData.val().length <= 64" } },
            $other: no,
          },
        },
        $other: no,
      },
    },

    // Spam protection timestamps (see stamped()). Cannot be deleted to reset the limit.
    rateLimits: {
      $uid: {
        ".read": `${signedIn} && auth.uid === $uid`,
        $kind: {
          ".write": `${signedIn} && auth.uid === $uid && newData.exists()`,
          ".validate": "newData.isNumber() && newData.val() === now && (!data.exists() || ($kind === 'chat' && data.val() <= now - 2000) || ($kind === 'comment' && data.val() <= now - 15000) || ($kind === 'report' && data.val() <= now - 10000))",
        },
      },
    },

    // User reports for moderation (admin-only read).
    reports: {
      ".read": admin,
      ".indexOn": ["time"],
      $id: {
        ".write": `(${signedIn} && !data.exists() && newData.child('uid').val() === auth.uid && ${notBanned}) || (!newData.exists() && ${admin})`,
        ".validate": `newData.hasChildren(['uid','type','path','time']) && newData.child('type').isString() && newData.child('type').val().matches(/^(chat|comment|user)$/) && ${str("path", 1, 200)} && newData.child('time').val() === now && ${stamped("report", 2)}`,
        uid: { ".validate": "newData.isString()" }, type: {}, path: {}, time: {},
        reason: { ".validate": "newData.isString() && newData.val().length <= 300" },
        $other: no,
      },
    },

    moderation: {
      bans: {
        ".read": admin,
        $uid: {
          ".read": `${signedIn} && auth.uid === $uid`,
          ".write": admin,
          ".validate": "newData.hasChildren(['time']) && newData.child('time').isNumber()",
          time: {}, reason: { ".validate": "newData.isString() && newData.val().length <= 300" },
          name: { ".validate": "newData.isString() && newData.val().length <= 40" },
          $other: no,
        },
      },
    },
  },
};

const out = fileURLToPath(new URL("../firebase-rules.json", import.meta.url));
writeFileSync(out, JSON.stringify(rules, null, 2) + "\n");
console.log("wrote", out);
