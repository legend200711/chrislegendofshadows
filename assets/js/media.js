/* Client for the Cloudflare media worker (R2). Sends the signed-in user's Firebase ID token;
 * the worker verifies it server-side. No storage credentials exist in the browser. */
import { WORKER_URL } from "./config.js";
import { session } from "./auth.js";

async function token() {
  if (!session.user) throw new Error("Please sign in first.");
  return session.user.getIdToken();
}

function friendly(status, msg) {
  if (status === 0) return "Couldn't reach the media server. Check your connection (or the worker may not be deployed).";
  if (status === 401) return "Your session expired — sign in again.";
  if (status === 403) return msg || "You don't have permission to upload this.";
  return msg || `Upload failed (HTTP ${status}).`;
}

/** Upload with real progress events. kind: music | gallery | artwork | avatar */
export async function uploadFile(file, kind, { onProgress, name } = {}) {
  const t = await token();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${WORKER_URL}/upload/${kind}`);
    xhr.setRequestHeader("Authorization", `Bearer ${t}`);
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(name || file.name));
    xhr.setRequestHeader("X-File-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Size", String(file.size));
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let data = {}; try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.ok) resolve(data);
      else reject(Object.assign(new Error(friendly(xhr.status, data.error)), { status: xhr.status }));
    };
    xhr.onerror = () => reject(Object.assign(new Error(friendly(0)), { status: 0 }));
    xhr.send(file);
  });
}

export async function deleteMedia(key) {
  if (!key) return;
  const res = await fetch(`${WORKER_URL}/media/${encodeURIComponent(key)}`, { method: "DELETE", headers: { Authorization: `Bearer ${await token()}` } });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(friendly(res.status, d.error)); }
}

export async function checkDuplicate(prefix, fileName) {
  try {
    const res = await fetch(`${WORKER_URL}/check-duplicate`, {
      method: "POST", headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, fileName }),
    });
    return res.ok ? await res.json() : { exists: false };
  } catch { return { exists: false }; }
}

/** Resize/crop an image in the browser (keeps uploads small). Returns a File. */
export async function resizeImage(file, { max = 512, square = false, type = "image/webp", quality = 0.86 } = {}) {
  const bmp = await createImageBitmap(file);
  let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
  c.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  bmp.close?.();
  let blob = await new Promise(r => c.toBlob(r, type, quality));
  if (!blob || blob.type !== type) { type = "image/jpeg"; blob = await new Promise(r => c.toBlob(r, type, quality)); } // Safari: no WebP encoder
  const ext = type === "image/webp" ? "webp" : "jpg";
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + "." + ext, { type });
}

/** Read audio duration from a local file (before upload). */
export function audioDuration(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const a = new Audio(); a.preload = "metadata";
    const done = d => { URL.revokeObjectURL(url); resolve(isFinite(d) ? d : 0); };
    a.onloadedmetadata = () => done(a.duration);
    a.onerror = () => done(0);
    setTimeout(() => done(0), 6000);
    a.src = url;
  });
}
