// Ensures the compiled -O3 -msimd128 libav.js H.264 WASM runtime is present in dist/libav-h264/
// during Cloudflare Workers/Pages builds (which don't have Emscripten installed).
// Skipped during GitHub Actions WASM compilation via SKIP_WASM_FETCH=1.

import fs from "node:fs";
import path from "node:path";

if (process.env.SKIP_WASM_FETCH === "1") {
  console.log("[fetch-wasm] SKIP_WASM_FETCH=1, skipping prebuilt WASM download.");
  process.exit(0);
}

const FILES = [
  "libav-6.10.9.0-h264-mp4.js",
  "libav-6.10.9.0-h264-mp4.wasm.js",
  "libav-6.10.9.0-h264-mp4.wasm.wasm",
];

const OUT_DIR = path.resolve("dist/libav-h264");
const LOCAL_DIR = path.resolve("public/libav-h264");
const RAW_BASE = "https://raw.githubusercontent.com/keylimesoda/tesla-spelunkr/deploy/libav-h264";

fs.mkdirSync(OUT_DIR, { recursive: true });

for (const file of FILES) {
  const dest = path.join(OUT_DIR, file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) continue;

  const localSrc = path.join(LOCAL_DIR, file);
  if (fs.existsSync(localSrc) && fs.statSync(localSrc).size > 0) {
    fs.copyFileSync(localSrc, dest);
    console.log(`[fetch-wasm] Copied local ${file}`);
    continue;
  }

  const url = `${RAW_BASE}/${file}`;
  console.log(`[fetch-wasm] Downloading ${url} ...`);
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`[fetch-wasm] Saved ${file} (${(buf.byteLength / 1024).toFixed(1)} KiB)`);
}
