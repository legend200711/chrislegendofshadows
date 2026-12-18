// Parses every JS module and every inline <script> in the site; validates JSON config files.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = new URL("..", import.meta.url).pathname;
const SKIP = new Set(["node_modules", ".git", "tests", "_site", ".wrangler"]);
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    if (SKIP.has(f)) continue;
    const p = join(d, f);
    statSync(p).isDirectory() ? walk(p) : files.push(p);
  }
})(ROOT);

let bad = 0;
for (const f of files) {
  const rel = relative(ROOT, f);
  try {
    if (f.endsWith(".js") || f.endsWith(".mjs")) {
      execFileSync(process.execPath, ["--check", ...(f.endsWith(".js") && rel.startsWith("assets") ? ["--input-type=module"] : []), ...(rel.startsWith("assets") ? [] : [f])],
        { stdio: ["pipe", "pipe", "pipe"], ...(rel.startsWith("assets") ? { input: readFileSync(f) } : {}) });
    } else if (f.endsWith(".json")) JSON.parse(readFileSync(f, "utf8"));
    else if (f.endsWith(".html")) {
      const html = readFileSync(f, "utf8");
      for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) if (m[1].trim()) new Function(m[1]);
      if (/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(html)) console.log(`note: inline script in ${rel} (blocked by CSP)`);
    }
  } catch (e) { bad++; console.log(`FAIL ${rel}: ${String(e.stderr || e.message).split("\n").slice(0, 4).join(" ")}`); }
}
console.log(bad ? `${bad} file(s) failed` : `syntax OK (${files.length} files checked)`);
process.exit(bad ? 1 : 0);
