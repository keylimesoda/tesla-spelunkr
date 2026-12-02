# SPELUNKR · Tesla Retro Cable

An unofficial Tesla browser client for [Spelunkr.tv](https://spelunkr.tv) — 24/7 synchronized retro cable TV from the Internet Archive — powered by a **zero-`<video>` WebAssembly H.264 → WebGL2** pipeline with **WebCodecs AAC + closed-loop A/V sync PLL**.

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
