/* Site-wide configuration — the single place to change settings.
 *
 * About the Firebase config below: these values are public identifiers, not secrets.
 * Every Firebase web app ships them to the browser. Access is protected by the
 * Realtime Database rules (firebase-rules.json) and Firebase Auth — not by hiding this object.
 * Recommended: restrict the API key to your domains in Google Cloud Console (see DEPLOYMENT.md).
 */
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyAHwNhzonlsFbZFFrc1nvEqpl0ayM8N42c",
  authDomain: "bue12-f6a1f.firebaseapp.com",
  databaseURL: "https://bue12-f6a1f-default-rtdb.firebaseio.com",
  projectId: "bue12-f6a1f",
  storageBucket: "bue12-f6a1f.firebasestorage.app",
  messagingSenderId: "383513452214",
  appId: "1:383513452214:web:a86ee2969a3fc9e3459017",
};

export const FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.12.2";

/* Cloudflare Worker that writes to R2. Holds no secrets client-side. */
export const WORKER_URL = "https://chris-legend-media.nthntjrn.workers.dev";

/* Accounts with Founder (admin) powers in the UI. Server-side enforcement lives in
 * firebase-rules.json (tools/build-rules.mjs) and the worker's FOUNDER_EMAIL secret. */
export const FOUNDER_EMAILS = ["christijerina46@gmail.com"];

export const ARTIST = "Chris Legend of Shadows";

export const SOCIAL = [
  { id: "spotify", label: "Spotify", url: "https://open.spotify.com/artist/010qnpDsNjUeyIkyV2Fnlr" },
  { id: "youtube", label: "YouTube", url: "https://www.youtube.com/channel/UCE_cbs14G_QUfPOvByU1q9w" },
  { id: "apple", label: "Apple Music", url: "https://music.apple.com/us/search?term=Chris%20Legend%20of%20Shadows" },
  { id: "amazon", label: "Amazon Music", url: "https://music.amazon.com/search/Chris%20Legend%20of%20Shadows" },
];

/* Live-chat widget (tawk.to) used for the Contact button. Loaded only on demand. */
export const TAWK_SRC = "https://embed.tawk.to/6a3d7e9f94471a1d4dea3800/1js03d87e";

export const CHAT_ROOMS = [
  { id: "LOBBY", label: "Lobby", desc: "Everyone, everything" },
  { id: "MUSIC", label: "Music", desc: "Tracks, feedback, vibes" },
  { id: "ART", label: "Art", desc: "Gallery & creations" },
];

/* Static gallery images bundled with the site (shown before Firebase gallery items). */
export const STATIC_GALLERY = [
  { id: "static-samiam", title: "Sam I Am", src: "assets/img/samiam-1200.webp", thumb: "assets/img/samiam-600.webp", w: 1254, h: 1254 },
  { id: "static-tam", title: "Tam", src: "assets/img/tam-1200.webp", thumb: "assets/img/tam-600.webp", w: 1024, h: 1536 },
  { id: "static-wolf", title: "Shadow Wolf", src: "assets/img/wolf-1200.webp", thumb: "assets/img/wolf-600.webp", w: 1024, h: 1536 },
];

export const DEFAULT_ART = "assets/img/wolf-600.webp";
