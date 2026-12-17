# SPELUNKR · Tesla Retro Cable

An unofficial Tesla browser client for [Spelunkr.tv](https://spelunkr.tv) — 24/7 synchronized retro cable TV from the Internet Archive — powered by a **zero-`<video>` WebAssembly H.264 → WebGL2** pipeline with **WebCodecs AAC + closed-loop A/V sync PLL**. An optional **YouTube request line** adds keyless search on top, playing resolved H.264/AAC streams through the same pipeline.

## Architecture

- **Zero `<video>` elements**: H.264 frames are decoded in a `-O3 -msimd128` `libav.js` WebAssembly worker and uploaded zero-copy to a WebGL2 `R8`/`RED` surface (`UNPACK_ROW_LENGTH`), with optional GPU CRT scanlines and 4:3 / Fit / Fill aspect modes.
- **Instant mid-tape seeking**: A pure-TypeScript ISO BMFF (`moov`) sample-table parser ([`src/mp4-demux.ts`](src/mp4-demux.ts)) uses HTTP `Range` requests (`206 Partial Content`) and 2 MiB sliding-window prefetch chunks to jump straight to the exact live broadcast second inside 2–6 hour Internet Archive VHS rips.
- **Closed-loop A/V Sync**: WebCodecs `AudioDecoder` + Web Audio (`AudioContext.getOutputTimestamp()` speaker clock) paired with a 3-zone EMA PLL (`±25 ms` deadband, gentle micro-slew up to `±1.5 ms/frame`, and `>250 ms` hard drop/hold recovery).
- **Spelunkr Engine 5 Schedule**: Full deterministic TypeScript implementation ([`src/spelunkr.ts`](src/spelunkr.ts)) of Spelunkr's live synchronized channel clocks, station-break bumps + audio cues, Up Next cards, and era-matched archive commercials.
- **Tesla Touchscreen UX**: Classic Prevue Guide split-screen (live WebGL monitor + 74px touch rows + category pills + favorites) and full-bleed Watch Mode with tap-to-toggle 66px touch OSD and instant `CH −` / `CH +` channel surfing.

## 60-Second Deploy to Cloudflare Pages (Free Tier, Zero CORS)

Because browser `fetch()` of raw MP4 bytes requires same-origin or CORS headers, this repo includes a tiny same-origin Cloudflare Pages Function (`functions/api/[[path]].ts`) strictly allowlisted to `spelunkr.tv/broadcast/*`, `audio.spelunkr.tv/bumps/*`, and `archive.org/download/*` (preserving HTTP `Range` requests).

GitHub Actions automatically compiles the Vite app + `-O3 -msimd128` WASM runtime and pushes the ready-to-serve bundle (including `functions/`) to the **`deploy`** branch on every push to `main`.

1. Sign in to [Cloudflare Dashboard](https://dash.cloudflare.com/) (free account).
2. Go to **Workers & Pages → Create → Pages → Connect to Git**.
3. Select **`keylimesoda/tesla-spelunkr`**.
4. Configure build settings:
   - **Production branch**: `deploy`
   - **Build command**: *(leave empty)*
   - **Build output directory**: `/` (or leave empty)
5. Click **Save and Deploy**.

Your site will be live at `https://tesla-spelunkr.pages.dev` (or a custom domain) in ~15 seconds — open it directly in the Tesla browser with zero proxy setup.

### Alternative: GitHub Pages + Standalone Worker

If you prefer hosting the static bundle on GitHub Pages (from the `deploy` branch), deploy [`worker/spelunkr-proxy.js`](worker/spelunkr-proxy.js) as a free Cloudflare Worker and enter its URL once in the in-app **Settings** modal (or generate a `#proxy=...` wiring link from your phone).

## YouTube Request Line

An optional searchable YouTube mode on the same console: the **SEARCH** tab (or the `S` key)
scrapes YouTube's public results page, and tapping a result resolves real stream URLs and
plays them through the exact same WASM H.264 → WebGL2 pipeline as the archival channels —
CRT scanlines, station-break bumps, and all. When a request finishes, the console zaps back
to the last tuned channel, like a real TV moving on to the next program.

### How the pieces fit

| Piece | Role | yt-dlp? |
| --- | --- | --- |
| Search | Scrape `youtube.com/results` → `ytInitialData` walk (`src/yt.ts`), via the same-origin `/api/yt/search` Pages Function or the home shim | No |
| Resolve | Turn a video id into H.264 MP4 + AAC M4A stream URLs. YouTube strips stream URLs from player responses served to plain HTTP clients (verified: 0/40 formats usable raw; native yt-dlp resolves 61/61), so this step needs a real extractor | **Yes** |
| Play | Existing `WasmMp4Player` (+ new `audioUrl` option for DASH video/audio pairs), bytes through the `/api/yt/media` Range proxy | No |

Only H.264 (avc1) MP4 + AAC (mp4a) streams are selected — the WASM decoder handles exactly
those. VP9/AV1/Opus formats are skipped by the picker.

### Resolver modes (CALIBRATE → YOUTUBE REQUEST LINE)

- **SHIM** (recommended): run `tools/yt-resolver-shim.py` on an always-on home machine with
  yt-dlp installed (`pipx install yt-dlp`), then point the console at it:

  ```sh
  python3 tools/yt-resolver-shim.py --host 0.0.0.0 --port 8099
  ```

  Expose it however you already trust (Tailscale, Cloudflare Tunnel, port forward + TLS) —
  the shim has no auth of its own. Search, resolve, and media then all stay on your
  residential IP, which is the only thing YouTube's bot wall reliably accepts today.
- **WASM** (experimental): `@project516/yt-dlp-wasm` runs yt-dlp in the browser on Pyodide
  (~20 MB first load, needs JSPI — Chrome 137+/current Firefox/Safari). It is loaded at
  runtime from a CDN and never bundled (AGPL-3.0). Set its CORS proxy URL (and key, if the
  proxy requires one) in the same settings row. Upstream warns that YouTube often refuses
  Cloudflare Worker IPs — their `packages/cors-proxy` + `setup.sh` home install (residential
  IP via Cloudflare Tunnel) is the reliable choice.

### Reliability notes

- YouTube's bot wall is an arms race. Datacenter IPs (including Cloudflare Workers) get
  challenged; residential IPs work today. Expect occasional breakage — keep yt-dlp updated.
- Resolved googlevideo URLs expire (hours). Each request re-resolves; a stream that dies
  mid-video shows a playback error — zap and re-request.
- Unofficial fan project, personal use only: this scrapes YouTube against its ToS, like
  every other unofficial client in this README's spirit. Keep it that way.

### Dev testing

`npm run dev` serves `/api/yt/*` locally (`dev/yt-dev-middleware.mjs` mirrors the Pages
Function). For the full engine test — live search scrape, shim resolve, H.264 pick, and
Range-byte playback proof (the harness spawns its own shim on port 8765):

```sh
node tools/test-yt.ts
```

## Local Development

```bash
npm install
npm run dev
```

`vite.config.ts` proxies `/api/broadcast/*`, `/api/audio/*`, and `/api/media/*` locally. To test WASM playback locally, copy the compiled `libav-h264/` runtime files from the `deploy` branch into `public/libav-h264/`.

## Credits

- Unofficial fan project, unaffiliated with Spelunkr.tv or Tesla.
- Broadcast schedules, channel curation, and station breaks by **[Spelunkr.tv](https://spelunkr.tv)**.
- Archival video hosted by the **[Internet Archive](https://archive.org)**.
