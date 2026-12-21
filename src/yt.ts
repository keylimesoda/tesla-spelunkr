// --- YouTube Request Line -------------------------------------------------
// Keyless YouTube search + playback resolution for the Spelunkr console.
//
// Search scrapes the public results page (ytInitialData JSON) — no API key,
// no yt-dlp. Stream resolution *does* need a real yt-dlp-grade extractor:
// YouTube strips stream URLs from player responses served to plain HTTP
// clients (verified 2026-12: watch-page manifests carry 0/40 usable URLs;
// native yt-dlp resolves 61/61 and the URLs serve Range bytes). So
// resolution is pluggable:
//
//   shim — tools/yt-resolver-shim.py (native yt-dlp on a home machine; the
//          only path YouTube's bot wall reliably accepts, per yt-dlp-wasm's
//          own docs: Cloudflare/datacenter IPs get challenged)
//   wasm — @project516/yt-dlp-wasm (Pyodide in the browser; needs JSPI and a
//          CORS proxy; AGPL-3.0, loaded at runtime, never bundled)
//
// Playback stays in the existing WASM H.264 pipeline: we pick H.264 (avc1)
// MP4 video + AAC (mp4a) audio and feed WasmMp4Player through the same-origin
// /api/yt/media Range proxy (Cloudflare Pages Function).
//
// This module is deliberately DOM-free so tools/test-yt.ts can exercise it
// under plain Node.

export type YtVideo = {
  id: string;
  title: string;
  author: string;
  durationText: string;
  viewsText: string;
  publishedText: string;
  thumbnail: string;
};

/** One yt-dlp format dict, slimmed to what the picker reads. */
export type YtFormatDict = {
  format_id?: string | number;
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number | null;
  width?: number | null;
  fps?: number | null;
  tbr?: number | null;
  abr?: number | null;
  filesize?: number | null;
  quality?: string;
  resolution?: string;
  protocol?: string;
  audio_channels?: number | null;
};

/** A yt-dlp info dict (shim /resolve output or yt-dlp-wasm extractInfo). */
export type YtInfoDict = {
  id?: string;
  title?: string;
  duration?: number | null;
  formats?: YtFormatDict[];
};

export type YtStream = {
  formatId: string;
  url: string; // raw upstream URL — wrap with ytMediaUrl() before fetching
  ext: string;
  vcodec: string;
  acodec: string;
  height: number;
  width: number;
  fps: number;
  tbr: number;
  abr: number;
  filesize: number;
  quality: string;
  resolution: string;
  protocol: string;
  audioChannels: number;
};

export type YtPlayback = {
  id: string;
  title: string;
  durationSec: number;
  /** Muxed H.264+AAC MP4 (single URL) when YouTube still serves one. */
  progressive: YtStream | null;
  /** Video-only H.264 MP4 (DASH) — pair with `audio` for playback. */
  video: YtStream | null;
  /** AAC m4a (DASH) — null when `progressive` is set. */
  audio: YtStream | null;
};

export type YtResolver = (videoId: string) => Promise<YtPlayback>;

// --- JSON extraction -------------------------------------------------------

/**
 * Pull the first balanced JSON object after `marker` (e.g. "var ytInitialData = ").
 * Brace-scanning with string/escape state — regexes break on JSON that contains
 * "};", and raw_decode-style slicing breaks on trailing JS.
 */
export function extractJsonObject(text: string, marker: string): unknown | null {
  const idx = text.indexOf(marker);
  if (idx < 0) return null;
  const start = text.indexOf("{", idx + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// --- Search ----------------------------------------------------------------

type AnyMap = Record<string, unknown>;

function textOf(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as AnyMap;
  if (typeof n.simpleText === "string") return n.simpleText;
  if (Array.isArray(n.runs)) {
    let out = "";
    for (const r of n.runs) {
      if (r && typeof r === "object") out += String((r as AnyMap).text ?? "");
    }
    return out;
  }
  return "";
}

function thumbnailOf(node: unknown, videoId: string): string {
  const fallback = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
  if (!node || typeof node !== "object") return fallback;
  const thumbs = (node as AnyMap).thumbnails;
  if (!Array.isArray(thumbs) || !thumbs.length) return fallback;
  const last = thumbs[thumbs.length - 1];
  if (last && typeof last === "object" && typeof (last as AnyMap).url === "string") {
    return (last as AnyMap).url as string;
  }
  return fallback;
}

const SEARCH_RENDERERS = ["videoRenderer", "compactVideoRenderer", "gridVideoRenderer"] as const;

/**
 * Walk a parsed ytInitialData blob and collect video renderers (the same
 * approach GopherTube uses, minus the Go). Shorts/reels are skipped: this is
 * a request line, not a doomscroll.
 */
export function parseSearchResults(blob: unknown, limit = 25): YtVideo[] {
  const out: YtVideo[] = [];
  const seen = new Set<string>();

  const visit = (node: unknown): void => {
    if (out.length >= limit) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!node || typeof node !== "object") return;
    const map = node as AnyMap;
    for (const key of SEARCH_RENDERERS) {
      const vr = map[key];
      if (vr && typeof vr === "object") {
        const r = vr as AnyMap;
        const id = typeof r.videoId === "string" ? r.videoId : "";
        const title = textOf(r.title);
        if (id && title && !seen.has(id)) {
          seen.add(id);
          const authorNode = r.ownerText ?? r.longBylineText ?? r.shortBylineText ?? r.author;
          const lengthNode = r.lengthText;
          const viewsNode = r.viewCountText;
          const publishedNode = r.publishedTimeText;
          out.push({
            id,
            title,
            author: textOf(authorNode),
            durationText: textOf(lengthNode),
            viewsText: textOf(viewsNode),
            publishedText: textOf(publishedNode),
            thumbnail: thumbnailOf(r.thumbnail, id),
          });
          if (out.length >= limit) return;
        }
      }
    }
    for (const value of Object.values(map)) visit(value);
  };

  visit(blob);
  return out;
}

export function parseSearchPage(html: string, limit = 25): YtVideo[] {
  const blob = extractJsonObject(html, "var ytInitialData = ");
  if (!blob) return [];
  return parseSearchResults(blob, limit);
}

// --- URL helpers -----------------------------------------------------------

function sameOriginApiBase(): string {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
  const base = env && typeof env.BASE_URL === "string" ? env.BASE_URL : "/";
  return `${base}api/yt`;
}

/** Base for the same-origin (or standalone-worker) YouTube proxy routes. */
export function ytApiBase(proxyBase?: string | null): string {
  const base = (proxyBase ?? "").replace(/\/+$/, "");
  return base ? `${base}/yt` : sameOriginApiBase();
}

export function ytSearchUrl(query: string, proxyBase?: string | null): string {
  return `${ytApiBase(proxyBase)}/search?q=${encodeURIComponent(query)}`;
}

/** Wrap a resolved googlevideo URL through the Range-forwarding media proxy. */
export function ytMediaUrl(rawUrl: string, proxyBase?: string | null): string {
  return `${ytApiBase(proxyBase)}/media?u=${encodeURIComponent(rawUrl)}`;
}

export type YtSearchOptions = {
  proxyBase?: string | null;
  /** Home shim base URL — when set, search runs there instead (residential IP). */
  shimUrl?: string | null;
  limit?: number;
};

export async function ytSearch(query: string, opts: YtSearchOptions = {}): Promise<YtVideo[]> {
  const q = query.trim();
  if (!q) return [];
  const limit = opts.limit ?? 25;
  const shim = (opts.shimUrl ?? "").replace(/\/+$/, "");
  if (shim) {
    const res = await fetch(`${shim}/search?q=${encodeURIComponent(q)}&limit=${limit}`);
    if (!res.ok) throw new Error(`search failed: shim returned ${res.status}`);
    const j = (await res.json()) as { results?: YtVideo[] };
    return (j.results ?? []).slice(0, limit);
  }
  const res = await fetch(ytSearchUrl(q, opts.proxyBase));
  if (!res.ok) throw new Error(`search failed: proxy returned ${res.status}`);
  const html = await res.text();
  const results = parseSearchPage(html, limit);
  if (!results.length) {
    throw new Error("search returned no parseable results (YouTube layout change or bot wall)");
  }
  return results;
}

// --- Format selection (H.264-only: the WASM pipeline decodes avc1 + AAC) ---

export const YT_DEFAULT_MAX_HEIGHT = 720;

function isH264(vcodec: string | undefined): boolean {
  if (!vcodec || vcodec === "none") return false;
  return vcodec.startsWith("avc1") || vcodec.startsWith("h264") || vcodec.includes("avc");
}

function isMp4a(acodec: string | undefined): boolean {
  return !!acodec && acodec !== "none" && acodec.startsWith("mp4a");
}

const AAC_LC = /^mp4a\.40\.2$/;

function httpOnly(f: YtFormatDict): boolean {
  return (
    typeof f.url === "string" &&
    f.url.length > 0 &&
    typeof f.protocol === "string" &&
    /^https?$/i.test(f.protocol)
  );
}

function num(v: number | null | undefined): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function toStream(f: YtFormatDict): YtStream {
  return {
    formatId: String(f.format_id ?? ""),
    url: String(f.url),
    ext: String(f.ext ?? ""),
    vcodec: String(f.vcodec ?? "none"),
    acodec: String(f.acodec ?? "none"),
    height: num(f.height),
    width: num(f.width),
    fps: num(f.fps),
    tbr: num(f.tbr),
    abr: num(f.abr),
    filesize: num(f.filesize),
    quality: String(f.quality ?? ""),
    resolution: String(f.resolution ?? ""),
    protocol: String(f.protocol ?? ""),
    audioChannels: num(f.audio_channels),
  };
}

/**
 * Pick the best streams the WASM pipeline can actually decode:
 * H.264 (avc1) MP4 video + AAC (mp4a) audio, never VP9/AV1/WebM/Opus.
 * Prefers a muxed progressive file when one exists; otherwise the best
 * video-only + audio-only DASH pair at or under `maxHeight`.
 */
export function pickPlayback(info: YtInfoDict, opts: { maxHeight?: number } = {}): YtPlayback {
  const maxHeight = opts.maxHeight ?? YT_DEFAULT_MAX_HEIGHT;
  const formats = (info.formats ?? []).filter(httpOnly);
  const byRes = (a: YtFormatDict, b: YtFormatDict): number =>
    num(a.height) - num(b.height) || num(a.tbr) - num(b.tbr);

  let h264 = formats.filter((f) => f.ext === "mp4" && isH264(f.vcodec));
  const capped = h264.filter((f) => num(f.height) <= maxHeight && num(f.height) > 0);
  if (capped.length) h264 = capped;

  const withAudio = h264.filter((f) => isMp4a(f.acodec)).sort(byRes);
  const progressive = withAudio.length ? withAudio[withAudio.length - 1] : null;

  let video: YtStream | null = null;
  let audio: YtStream | null = null;
  if (!progressive) {
    const videoOnly = h264
      .filter((f) => !f.acodec || f.acodec === "none")
      .sort(byRes);
    if (videoOnly.length) video = toStream(videoOnly[videoOnly.length - 1]);
    const audioFormats = formats.filter(
      (f) => (!f.vcodec || f.vcodec === "none") && isMp4a(f.acodec) && (f.ext === "m4a" || f.ext === "mp4"),
    );
    const lc = audioFormats.filter((f) => AAC_LC.test(String(f.acodec)));
    const pool = (lc.length ? lc : audioFormats).sort((a, b) => num(a.abr) - num(b.abr));
    if (pool.length) audio = toStream(pool[pool.length - 1]);
  }

  return {
    id: String(info.id ?? ""),
    title: String(info.title ?? ""),
    durationSec: num(info.duration),
    progressive: progressive ? toStream(progressive) : null,
    video,
    audio,
  };
}

// --- Resolvers -------------------------------------------------------------

export function createShimResolver(shimUrl: string, opts: { maxHeight?: number } = {}): YtResolver {
  const base = shimUrl.replace(/\/+$/, "");
  return async (videoId: string): Promise<YtPlayback> => {
    const res = await fetch(`${base}/resolve/${encodeURIComponent(videoId)}`);
    if (!res.ok) {
      let msg = `resolver returned ${res.status}`;
      try {
        const j = (await res.json()) as { error?: string };
        if (j && typeof j.error === "string") msg = j.error;
      } catch {
        // keep generic message
      }
      throw new Error(msg);
    }
    const info = (await res.json()) as YtInfoDict;
    return pickPlayback(info, opts);
  };
}

/**
 * Default module URL for the in-browser yt-dlp. Loaded at runtime (never
 * bundled — it is AGPL-3.0 and ~20 MB). If a bundler/CDN cannot serve the
 * wheel, `npm i @project516/yt-dlp-wasm` and point this at a local build.
 */
export const YT_DLP_WASM_MODULE_URL = "https://esm.sh/@project516/yt-dlp-wasm";

type WasmModule = {
  createYtDlp?: (options: Record<string, unknown>) => Promise<{
    extractInfo: (url: string) => Promise<Record<string, unknown>>;
    close?: () => Promise<void>;
  }>;
  default?: { createYtDlp?: WasmModule["createYtDlp"] };
};

const wasmResolvers = new Map<string, Promise<YtResolver>>();

export type YtWasmOptions = {
  maxHeight?: number;
  /** Access key for the CORS proxy (X-Ytdlp-Key), if the proxy requires one. */
  key?: string;
  moduleUrl?: string;
  onPhase?: (msg: string) => void;
};

/**
 * In-browser resolver: real yt-dlp on Pyodide (needs JSPI). All of its HTTP
 * goes through `corsProxyUrl` — deploy your own (the yt-dlp-wasm cors-proxy
 * package runs on Cloudflare or a home Linux box); YouTube frequently refuses
 * datacenter IPs, so a home proxy is the reliable choice.
 */
export function createWasmResolver(corsProxyUrl: string, opts: YtWasmOptions = {}): Promise<YtResolver> {
  const moduleUrl = opts.moduleUrl ?? YT_DLP_WASM_MODULE_URL;
  const proxy = corsProxyUrl.trim().replace(/\/+$/, "") + "/";
  const cacheKey = `${moduleUrl}|${proxy}|${opts.key ?? ""}`;
  let pending = wasmResolvers.get(cacheKey);
  if (!pending) {
    pending = (async (): Promise<YtResolver> => {
      opts.onPhase?.("Booting yt-dlp runtime (first run downloads ~20 MB)…");
      const mod = (await import(/* @vite-ignore */ moduleUrl)) as WasmModule;
      const create = mod.createYtDlp ?? mod.default?.createYtDlp;
      if (!create) throw new Error("yt-dlp-wasm module loaded without a createYtDlp export");
      const options: Record<string, unknown> = { corsProxy: proxy };
      if (opts.key) options.corsProxyKey = opts.key;
      const ytdlp = await create(options);
      return async (videoId: string): Promise<YtPlayback> => {
        opts.onPhase?.("Resolving stream…");
        const info = (await ytdlp.extractInfo(
          `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        )) as unknown as YtInfoDict;
        return pickPlayback(info, opts);
      };
    })();
    // Allow a later retry after a failed boot (e.g. browser without JSPI).
    pending.catch(() => {
      if (wasmResolvers.get(cacheKey) === pending) wasmResolvers.delete(cacheKey);
    });
    wasmResolvers.set(cacheKey, pending);
  }
  return pending;
}