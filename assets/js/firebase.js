/* Single Firebase app instance shared by every page module.
 * (The old site initialised a separate app per page — and two in the player — which caused
 *  auth state to be lost between modules.) */
import { FIREBASE_CONFIG, FIREBASE_SDK } from "./config.js";

const appMod = await import(`${FIREBASE_SDK}/firebase-app.js`);
export const authMod = await import(`${FIREBASE_SDK}/firebase-auth.js`);
export const dbMod = await import(`${FIREBASE_SDK}/firebase-database.js`);

export const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
export const auth = authMod.getAuth(app);
export const db = dbMod.getDatabase(app);

/* Local development / automated tests only: connect to the Firebase emulators.
 * Never active on the production domain (requires localhost AND an explicit opt-in flag). */
const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
if (isLocal && localStorage.getItem("useEmulators") === "1") {
  authMod.connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  dbMod.connectDatabaseEmulator(db, "127.0.0.1", 9000);
}

export const { ref, onValue, set, update, remove, push, get, query, orderByChild, limitToLast,
  serverTimestamp, onDisconnect, off, onChildAdded, onChildChanged, onChildRemoved } = dbMod;
