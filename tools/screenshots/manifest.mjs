// Writes manifest.json next to the screenshots: the app version and commit they
// were taken from, and the SHA-256 of every image. vectana-docs checks its
// images against this file, so an image that did not come out of capture.mjs
// (drawn, generated or edited by hand) fails its build.
//   node manifest.mjs <out-dir> <repo-root>
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [out, root] = process.argv.slice(2);
const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
const version = JSON.parse(readFileSync(join(root, "web/package.json"), "utf8")).version;
const dirty = git("status", "--porcelain", "--untracked-files=no", "--", "web", "api") !== "";

const images = {};
for (const locale of readdirSync(out, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
  for (const file of readdirSync(join(out, locale)).filter((f) => f.endsWith(".png")).sort()) {
    images[`${locale}/${file}`] = createHash("sha256").update(readFileSync(join(out, locale, file))).digest("hex");
  }
}

const manifest = {
  tool: "vectana/tools/screenshots",
  version,
  commit: git("rev-parse", "HEAD"),
  dirty,
  platform: process.platform,
  images,
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`manifest.json: ${Object.keys(images).length} images from ${version} (${manifest.commit.slice(0, 7)}${dirty ? ", uncommitted changes" : ""})`);
