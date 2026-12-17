// End-to-end proof for the YouTube request line engine (no browser needed):
//   1. live search-page scrape -> parseSearchResults
//   2. home shim: /health, /search, /resolve, /media Range passthrough
//   3. pickPlayback: H.264-only selection, and resolved URLs actually serve bytes
//
// Run: node tools/test-yt.ts        (Node >= 23.6 strips TS types natively)
// Optional: YTDLP_BIN=/path/to/yt-dlp node tools/test-yt.ts

import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { parseSearchPage, ytSearch, createShimResolver } from "../src/yt.ts";

const SHIM_PORT = 8765;
const SHIM = `http://127.0.0.1:${SHIM_PORT}`;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

/**
 * googlevideo intermittently 403s under request bursts (edge/rate sampling —
 * the same URL flaps between 206 and 403 within minutes). Real playback is one
 * sequential stream, far gentler than test bursts, so retry like a player would.
 */
async function fetchRangeRetry(
  url: string, range: string, wantBytes: number, attempts = 4,
): Promise<{ ok: boolean; detail: string }> {
  let detail = "no attempt";
  for (let i = 0; i < attempts; i += 1) {
    try {
      const r = await fetch(url, { headers: { Range: range } });
      const buf = await r.arrayBuffer();
      const cr = r.headers.get("content-range");
      detail = `status ${r.status}, ${buf.byteLength} bytes${cr ? `, ${cr}` : ""}`;
      if (r.status === 206 && buf.byteLength === wantBytes) return { ok: true, detail };
    } catch (e) {
      detail = String(e).slice(0, 90);
    }
    if (i < attempts - 1) await delay(4000);
  }
  return { ok: false, detail: `${detail} (after ${attempts} attempts — googlevideo 403 flap?)` };
}

async function waitForHealth(proc: ChildProcess): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch(`${SHIM}/health`);
      if (r.ok) {
        const j = (await r.json()) as { ytdlp?: string };
        console.log(`      shim up (yt-dlp ${j.ytdlp})`);
        return;
      }
    } catch {
      // not up yet
    }
    if (proc.exitCode !== null) throw new Error("shim exited early");
    await delay(250);
  }
  throw new Error("shim did not come up");
}

async function main(): Promise<void> {
  // 1. Live search scrape (direct — what the dev middleware / Pages Function do)
  const res = await fetch(
    "https://www.youtube.com/results?search_query=" + encodeURIComponent("cool cats") + "&hl=en&gl=US",
    { headers: { "User-Agent": "Mozilla/5.0", "Accept-Encoding": "identity", Cookie: "***" } },
  );
  check("results page fetch", res.ok, `status ${res.status}`);
  const html = await res.text();
  const results = parseSearchPage(html, 10);
  check("parseSearchPage yields videos", results.length >= 5, `${results.length} results`);
  if (results.length > 0) {
    const v = results[0];
    check("first result shape", v.id.length > 0 && v.title.length > 0,
      `${v.id} | ${v.title.slice(0, 44)} | ${v.durationText}`);
  }

  // 2. Spin up the home shim (spawns native yt-dlp per resolve)
  const shimPath = new URL("./yt-resolver-shim.py", import.meta.url).pathname;
  const proc = spawn("python3", [shimPath, "--port", String(SHIM_PORT)], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  try {
    await waitForHealth(proc);

    // 2a. shim-side search
    const shimResults = await ytSearch("lofi hip hop", { shimUrl: SHIM, limit: 8 });
    check("shim /search", shimResults.length >= 3, `${shimResults.length} results via shim`);

    // 2b. resolve + H.264-only pick (prefer a real VOD — live streams are HLS-only
    // and the Range-based VOD pipeline deliberately does not play them)
    const vod = shimResults.find((v) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(v.durationText));
    const videoId = vod ? vod.id : "aqz-KE-bpKQ";
    const resolver = createShimResolver(SHIM, { maxHeight: 720 });
    const playback = await resolver(videoId);
    check("resolve returns metadata", playback.title.length > 0, playback.title.slice(0, 50));

    const chosen = playback.progressive ?? playback.video;
    if (!chosen) {
      check("picked H.264 video", false, "no playable streams returned");
    } else {
      check("picked H.264 video", chosen.vcodec.startsWith("avc1"),
        `itag ${chosen.formatId} ${chosen.height}p ${chosen.vcodec}`);
      check("video height sane", chosen.height === 0 || chosen.height <= 720, `${chosen.height}p`);
      if (playback.progressive) {
        check("progressive carries AAC", playback.progressive.acodec.startsWith("mp4a"), playback.progressive.acodec);
      } else {
        check("picked AAC audio", !!playback.audio && playback.audio.acodec.startsWith("mp4a"),
          playback.audio ? `itag ${playback.audio.formatId} ${playback.audio.acodec}` : "none");
      }

      // 2c. media passthrough: Range bytes through the shim, like the player will do
      const vr = await fetchRangeRetry(
        `${SHIM}/media?u=${encodeURIComponent(chosen.url)}`, "bytes=0-4095", 4096,
      );
      check("shim /media Range passthrough", vr.ok, vr.detail);

      if (playback.audio) {
        const ar = await fetchRangeRetry(
          `${SHIM}/media?u=${encodeURIComponent(playback.audio.url)}`, "bytes=0-1023", 1024,
        );
        check("shim /media audio Range", ar.ok, ar.detail);
      }
    }

    // 2d. host allowlist rejects non-YouTube targets
    const bad = await fetch(`${SHIM}/media?u=${encodeURIComponent("https://example.com/x")}`);
    check("shim /media rejects foreign hosts", bad.status === 400, `status ${bad.status}`);
  } finally {
    proc.kill();
  }

  console.log(failures > 0 ? `\n${failures} FAILURE(S)` : "\nALL CHECKS PASSED");
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("harness error:", err);
  process.exit(1);
});