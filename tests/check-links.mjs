// Checks that every internal href/src in HTML pages, imports in JS modules, manifest icons and
// service-worker precache entries point at files that exist.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const errors = [];
const check = (from, target, base) => {
  if (!target || /^(https?:|mailto:|tel:|data:|blob:|#|javascript:)/.test(target) || target.includes("${")) return;
  const clean = decodeURIComponent(target.split("#")[0].split("?")[0]);
  if (!clean) return;
  const p = clean.startsWith("/") ? join(ROOT, clean) : resolve(base, clean);
  const ok = existsSync(p) && (!existsSync(join(p, "")) || existsSync(p));
  if (!ok || (clean.endsWith("/") && !existsSync(join(p, "index.html")))) errors.push(`${from}: missing ${target}`);
};
const html = [...readdirSync(ROOT).filter(f => f.endsWith(".html")), "founde/index.html"];
for (const f of html) {
  const src = readFileSync(join(ROOT, f), "utf8");
  const base = /<base href="\/">/.test(src) ? ROOT : dirname(join(ROOT, f));
  for (const m of src.matchAll(/\b(?:href|src)="([^"]+)"/g)) check(f, m[1].replace(/&amp;/g, "&"), base);
  for (const m of src.matchAll(/url=([^"]+)"/g)) check(f, m[1], base);
}
const jsDir = join(ROOT, "assets/js");
const jsFiles = [...readdirSync(jsDir).filter(f => f.endsWith(".js")).map(f => join(jsDir, f)), ...readdirSync(join(jsDir, "pages")).map(f => join(jsDir, "pages", f))];
const hrefs = new Set();
for (const f of jsFiles) {
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/(?:import|from)\s*\(?\s*["'](\.[^"']+)["']/g)) check(f.replace(ROOT, ""), m[1], dirname(f));
  for (const m of src.matchAll(/href:\s*[`"']([a-z0-9-]+\.html)/gi)) hrefs.add(m[1]);
  for (const m of src.matchAll(/["'`](assets\/[^"'`?]+)["'`]/g)) check(f.replace(ROOT, ""), m[1], ROOT);
}
for (const f of hrefs) check("js href", f, ROOT);
// pages referenced by data-page must have a module
for (const f of html) {
  const m = /data-page="([a-z]+)"/.exec(readFileSync(join(ROOT, f), "utf8"));
  if (m) check(`${f} data-page`, `assets/js/pages/${m[1]}.js`, ROOT);
}
const manifest = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
for (const i of [...manifest.icons, ...manifest.shortcuts.flatMap(s => s.icons)]) check("manifest", i.src, ROOT);
for (const s of manifest.shortcuts) check("manifest shortcut", s.url, ROOT);
const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
for (const m of /PRECACHE = \[([\s\S]*?)\]/.exec(sw)[1].matchAll(/"([^"]+)"/g)) if (m[1] !== "./") check("sw precache", m[1], ROOT);

console.log(errors.length ? errors.join("\n") : `links OK (${html.length} pages, ${jsFiles.length} modules)`);
process.exit(errors.length ? 1 : 0);
