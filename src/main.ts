import {
  channelCategory,
  ChannelSchedule,
  SpelunkrClient,
  type Airing,
  type SpelunkrChannel,
} from "./spelunkr";
import {
  BumpAudioPlayer,
  WasmMp4Player,
  type AspectMode,
  type PlayerTelemetry,
} from "./wasm-mp4-player";
import {
  createShimResolver,
  createWasmResolver,
  ytMediaUrl,
  ytSearch,
  type YtPlayback,
  type YtResolver,
  type YtVideo,
} from "./yt";

const $ = <T extends Element>(sel: string): T => document.querySelector(sel) as T;

const els = {
  // Monitor & Overlays
  tvShell: $<HTMLElement>("#tv-shell"),
  canvas: $<HTMLCanvasElement>("#stage-canvas"),
  tuneFlash: $<HTMLElement>("#tune-flash"),
  bvmFullBadge: $<HTMLButtonElement>("#bvm-full-badge"),
  bumpOverlay: $<HTMLElement>("#bump-overlay"),
  bumpBadge: $<HTMLElement>("#bump-badge"),
  bumpText: $<HTMLElement>("#bump-text"),
  bumpSub: $<HTMLElement>("#bump-sub"),
  tuneOverlay: $<HTMLElement>("#tune-overlay"),
  tuneChannel: $<HTMLElement>("#tune-channel"),
  tuneMsg: $<HTMLElement>("#tune-msg"),
  zapOsd: $<HTMLElement>("#zap-osd"),
  zapNum: $<HTMLElement>("#zap-num"),
  zapName: $<HTMLElement>("#zap-name"),
  zapShow: $<HTMLElement>("#zap-show"),

  // Watch Mode Whisper Console
  watchOsd: $<HTMLElement>("#watch-osd"),
  osdTitle: $<HTMLElement>("#osd-title"),
  osdYear: $<HTMLElement>("#osd-year"),
  osdMeta: $<HTMLElement>("#osd-meta"),
  osdProgressFill: $<HTMLElement>("#osd-progress-fill"),
  osdHud: $<HTMLElement>("#osd-hud"),
  osdClock: $<HTMLElement>("#osd-clock"),
  osdGuide: $<HTMLButtonElement>("#osd-guide"),
  osdChDown: $<HTMLButtonElement>("#osd-ch-down"),
  osdChannelPill: $<HTMLButtonElement>("#osd-channel-pill"),
  osdDial: $<HTMLElement>("#osd-dial"),
  osdChName: $<HTMLElement>("#osd-ch-name"),
  osdFavStar: $<SVGSVGElement>("#osd-fav-star"),
  osdChUp: $<HTMLButtonElement>("#osd-ch-up"),
  osdMute: $<HTMLButtonElement>("#osd-mute"),
  osdEq: $<HTMLElement>("#osd-eq"),
  osdMuteLabel: $<HTMLElement>("#osd-mute-label"),
  osdPlay: $<HTMLButtonElement>("#osd-play"),
  osdIcoPause: $<SVGSVGElement>("#osd-ico-pause"),
  osdIcoPlay: $<SVGSVGElement>("#osd-ico-play"),
  osdCal: $<HTMLButtonElement>("#osd-cal"),

  // Guide Mode Console Strip
  dkDial: $<HTMLElement>("#dk-dial"),
  dkCh: $<HTMLElement>("#dk-ch"),
  dkFav: $<HTMLButtonElement>("#dk-fav"),
  dkFavSvg: $<SVGSVGElement>("#dk-fav-svg"),
  dkRem: $<HTMLElement>("#dk-rem"),
  liveClock: $<HTMLElement>("#live-clock"),
  dkTitle: $<HTMLElement>("#dk-title"),
  dkYear: $<HTMLElement>("#dk-year"),
  dkProgFill: $<HTMLElement>("#dk-prog-fill"),
  dkNextBtn: $<HTMLButtonElement>("#dk-next-btn"),
  dkNextTime: $<HTMLElement>("#dk-next-time"),
  dkNextTitle: $<HTMLElement>("#dk-next-title"),
  nowTelemetry: $<HTMLElement>("#now-telemetry"),
  dkWatch: $<HTMLButtonElement>("#dk-watch"),
  dkSound: $<HTMLButtonElement>("#dk-sound"),
  dkEq: $<HTMLElement>("#dk-eq"),
  dkCal: $<HTMLButtonElement>("#dk-cal"),

  // Control Rail
  tabGrid: $<HTMLButtonElement>("#tab-grid"),
  tabNow: $<HTMLButtonElement>("#tab-now"),
  categoryTabs: $<HTMLElement>("#category-tabs"),
  railStepper: $<HTMLElement>("#rail-stepper"),
  tlPrev: $<HTMLButtonElement>("#tl-prev"),
  tlNow: $<HTMLButtonElement>("#tl-now"),
  tlNext: $<HTMLButtonElement>("#tl-next"),
  railJumps: $<HTMLElement>("#rail-jumps"),

  // Browse Panes
  paneGrid: $<HTMLElement>("#pane-grid"),
  guideChCount: $<HTMLElement>("#guide-ch-count"),
  guideTimeRuler: $<HTMLElement>("#guide-time-ruler"),
  playheadCap: $<HTMLElement>("#playhead-cap"),
  playheadLine: $<HTMLElement>("#playhead-line"),
  guideStatus: $<HTMLElement>("#guide-status"),
  guideList: $<HTMLOListElement>("#guide-list"),
  paneNow: $<HTMLElement>("#pane-now"),
  nowCardsStatus: $<HTMLElement>("#now-cards-status"),
  nowCardsGrid: $<HTMLElement>("#now-cards-grid"),

  // YouTube Request Line
  tabYt: $<HTMLButtonElement>("#tab-yt"),
  paneYt: $<HTMLElement>("#pane-yt"),
  ytInput: $<HTMLInputElement>("#yt-input"),
  ytGo: $<HTMLButtonElement>("#yt-go"),
  ytStatus: $<HTMLElement>("#yt-status"),
  ytResults: $<HTMLOListElement>("#yt-results"),

  // Request Line resolver settings
  ytResolverGroup: $<HTMLElement>("#yt-resolver-group"),
  ytResolverUrl: $<HTMLInputElement>("#yt-resolver-url"),
  ytResolverKey: $<HTMLInputElement>("#yt-resolver-key"),
  ytResolverHint: $<HTMLElement>("#yt-resolver-hint"),

  // Monitor Calibration Popover
  calBackdrop: $<HTMLElement>("#cal-backdrop"),
  calPopover: $<HTMLElement>("#cal-popover"),
  calClose: $<HTMLButtonElement>("#cal-close"),
  setAspectGroup: $<HTMLElement>("#set-aspect-group"),
  setCrt: $<HTMLButtonElement>("#set-crt"),
  setHud: $<HTMLButtonElement>("#set-hud"),
  calFullscreen: $<HTMLButtonElement>("#cal-fullscreen"),
  calFsLabel: $<HTMLElement>("#cal-fs-label"),

  // Archival Schedule Folio Drawer
  folioBackdrop: $<HTMLElement>("#folio-backdrop"),
  folioDrawer: $<HTMLElement>("#folio-drawer"),
  flDial: $<HTMLElement>("#fl-dial"),
  flName: $<HTMLElement>("#fl-name"),
  flCat: $<HTMLElement>("#fl-cat"),
  flFav: $<HTMLButtonElement>("#fl-fav"),
  flFavSvg: $<SVGSVGElement>("#fl-fav-svg"),
  flClose: $<HTMLButtonElement>("#fl-close"),
  flDesc: $<HTMLElement>("#fl-desc"),
  flSub: $<HTMLElement>("#fl-sub"),
  flList: $<HTMLOListElement>("#fl-list"),
  flPrev: $<HTMLButtonElement>("#fl-prev"),
  flNext: $<HTMLButtonElement>("#fl-next"),
  flWatch: $<HTMLButtonElement>("#fl-watch"),
};

// --- Persisted preferences ---
const LS_PROXY = "tesla-spelunkr.proxy";
const LS_LAST_CH = "tesla-spelunkr.last-channel";
const LS_FAVS = "tesla-spelunkr.favorites";
const LS_CRT = "tesla-spelunkr.crt";
const LS_HUD = "tesla-spelunkr.hud";
const LS_ASPECT = "tesla-spelunkr.aspect";
const LS_YT_RESOLVER = "***";
const LS_YT_RESOLVER_URL = "tesla-spelunkr.yt-resolver-url";
const LS_YT_RESOLVER_KEY = "***";

function base64urlDecode(s: string): string | null {
  try {
    return decodeURIComponent(atob(s.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

function applyProxyHash(): void {
  const m = location.hash.match(/^#(proxy|ytshim)=(.+)$/);
  if (!m) return;
  const kind = m[1];
  const raw = m[2];
  const decoded = /^https?:\/\//i.test(raw) ? raw : base64urlDecode(raw);
  if (decoded && /^https?:\/\//i.test(decoded)) {
    const clean = decoded.replace(/\/+$/, "");
    if (kind === "proxy") {
      localStorage.setItem(LS_PROXY, clean);
    } else {
      localStorage.setItem(LS_YT_RESOLVER, "shim");
      localStorage.setItem(LS_YT_RESOLVER_URL, clean);
    }
    history.replaceState(null, "", location.pathname + location.search);
  }
}

applyProxyHash();

const client = new SpelunkrClient(localStorage.getItem(LS_PROXY) ?? "");
const player = new WasmMp4Player(els.canvas);
const bumpAudio = new BumpAudioPlayer(() => player.getAudioContext());

let channels: SpelunkrChannel[] = [];
const schedules = new Map<string, ChannelSchedule>();
const favorites = new Set<string>(
  (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_FAVS) || "[]");
      return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  })(),
);

let activeCategory = "all";
let currentChannel: SpelunkrChannel | null = null;
let currentSchedule: ChannelSchedule | null = null;
let activeAiringId: string | null = null;
let tuneGeneration = 0;

// Primary Modes & Overlays
let viewMode: "watch" | "guide" = "watch";
let browseTab: "grid" | "now" | "yt" = "grid";
let nowJumpMin = 0; // 0 | 30 | 60
let folioOpen = false;
let calOpen = false;
let osdTimer = 0;
let zapTimer = 0;

let crtEnabled = localStorage.getItem(LS_CRT) !== "0";
let hudEnabled = localStorage.getItem(LS_HUD) === "1";
let aspectMode: AspectMode = (localStorage.getItem(LS_ASPECT) as AspectMode | null) || "fit";
if (!["fit", "4:3", "fill"].includes(aspectMode)) aspectMode = "fit";

// --- YouTube Request Line state ---
const YT_MAX_HEIGHT = 720; // Tesla screens are ~720p-class; H.264 1080p60 decodes rough on them
const DEFAULT_YT_SHIM_URL =
  ((import.meta.env.VITE_YT_SHIM_URL as string | undefined) ?? "").trim().replace(/\/+$/, "") ||
  "https://yt.electriclab.net/d54af26aeeaba66a35c771727471f399";
const storedYtUrl = localStorage.getItem(LS_YT_RESOLVER_URL);
const storedYtMode = localStorage.getItem(LS_YT_RESOLVER) as "shim" | "wasm" | "" | null;
let ytResolverUrl = storedYtUrl !== null ? storedYtUrl : DEFAULT_YT_SHIM_URL;
let ytResolverMode: "shim" | "wasm" | "" =
  storedYtMode !== null ? storedYtMode : ytResolverUrl ? "shim" : "";
let ytResolverKey = localStorage.getItem(LS_YT_RESOLVER_KEY) ?? "";
let ytResults: YtVideo[] = [];
let ytSearching = false;
let activeVod: { video: YtVideo; prevChannel: SpelunkrChannel | null } | null = null;
let wasmResolverPromise: Promise<YtResolver> | null = null;

player.setCrtEnabled(crtEnabled);
player.setAspectMode(aspectMode);
player.setVerticalAlign("top");

// --- Formatting Helpers ---
function formatClock(ms = Date.now()): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatClockWithSeconds(ms = Date.now()): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const remS = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(remS).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(remS).padStart(2, "0")}`;
}

function formatRemainingText(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const remS = s % 60;
  if (h > 0) return `${h}h ${m}m left`;
  if (m > 0) return `${m}m ${String(remS).padStart(2, "0")}s left`;
  return `${remS}s left`;
}

function formatDurationBadge(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60));
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem ? `${h}H ${rem}M` : `${h}H`;
  }
  return `${m}M`;
}

function dialText(ch: SpelunkrChannel): string {
  return ch.dial !== undefined ? String(ch.dial).padStart(2, "0") : "--";
}

function shortCategory(family: string | undefined): string {
  if (family === "tv-series") return "SERIES";
  if (family === "film") return "MOVIES";
  if (family === "rewind") return "REWIND";
  if (family === "archive") return "ARCHIVE";
  return channelCategory(family).toUpperCase();
}

function saveFavorites(): void {
  localStorage.setItem(LS_FAVS, JSON.stringify(Array.from(favorites)));
}

function visibleChannels(): SpelunkrChannel[] {
  if (activeCategory === "all") return channels;
  if (activeCategory === "favs") return channels.filter((c) => favorites.has(c.id));
  return channels.filter((c) => c.family === activeCategory);
}

// --- CRT Tune-Sync Phosphor Pulse ---
function triggerTuneFlash(): void {
  els.tuneFlash.classList.remove("is-pulsing");
  void els.tuneFlash.offsetWidth;
  els.tuneFlash.classList.add("is-pulsing");
}

// --- View Modes, Browse Tabs, Calibration Popover & Schedule Folio ---
function setViewMode(mode: "watch" | "guide"): void {
  viewMode = mode;
  closeCalibration();
  document.body.classList.toggle("mode-watch", mode === "watch");
  document.body.classList.toggle("mode-guide", mode === "guide");
  player.setVerticalAlign(mode === "watch" ? "top" : "center");

  if (mode === "watch") {
    els.zapOsd.hidden = true;
    showOsdTemporarily();
  } else {
    clearTimeout(osdTimer);
    els.zapOsd.hidden = true;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    renderActiveBrowsePane(true);
  }
  syncControlButtons();
}

function setBrowseTab(tab: "grid" | "now" | "yt"): void {
  browseTab = tab;
  const isGrid = tab === "grid";
  const isYt = tab === "yt";
  els.tabGrid.classList.toggle("active", isGrid);
  els.tabGrid.setAttribute("aria-selected", String(isGrid));
  els.tabNow.classList.toggle("active", tab === "now");
  els.tabNow.setAttribute("aria-selected", String(tab === "now"));
  els.tabYt.classList.toggle("active", isYt);
  els.tabYt.setAttribute("aria-selected", String(isYt));
  els.railStepper.hidden = !isGrid;
  els.railJumps.hidden = isGrid || isYt;
  els.paneGrid.hidden = !isGrid;
  els.paneNow.hidden = tab !== "now";
  els.paneYt.hidden = !isYt;
  renderActiveBrowsePane(true);
  if (isYt) {
    // Let the tap land first, then raise the on-screen keyboard.
    window.setTimeout(() => els.ytInput.focus({ preventScroll: true }), 80);
  }
}

function renderActiveBrowsePane(scrollActive = false): void {
  if (browseTab === "grid") {
    renderGuideList(scrollActive);
    refreshChannelMarquees();
  } else if (browseTab === "yt") {
    renderYtResults();
  } else {
    renderNowCards(true);
  }
}

function openFolio(): void {
  closeCalibration();
  folioOpen = true;
  els.folioBackdrop.hidden = false;
  els.folioDrawer.classList.add("open");
  els.folioDrawer.setAttribute("aria-hidden", "false");
  if (viewMode === "watch") clearTimeout(osdTimer);
  renderFolioSchedule(true);
  syncControlButtons();
}

function closeFolio(): void {
  if (!folioOpen) return;
  folioOpen = false;
  els.folioBackdrop.hidden = true;
  els.folioDrawer.classList.remove("open");
  els.folioDrawer.setAttribute("aria-hidden", "true");
  if (viewMode === "watch" && els.watchOsd.classList.contains("visible")) {
    showOsdTemporarily();
  }
  syncControlButtons();
}

function toggleFolio(): void {
  if (folioOpen) closeFolio();
  else openFolio();
}

function openCalibration(): void {
  closeFolio();
  calOpen = true;
  syncControlButtons();
  els.calBackdrop.hidden = false;
  els.calPopover.classList.add("open");
  els.calPopover.setAttribute("aria-hidden", "false");
  if (viewMode === "watch") clearTimeout(osdTimer);
}

function closeCalibration(): void {
  if (!calOpen) return;
  calOpen = false;
  els.calBackdrop.hidden = true;
  els.calPopover.classList.remove("open");
  els.calPopover.setAttribute("aria-hidden", "true");
  if (viewMode === "watch" && els.watchOsd.classList.contains("visible")) {
    showOsdTemporarily();
  }
}

function toggleCalibration(): void {
  if (calOpen) closeCalibration();
  else openCalibration();
}

function showOsdTemporarily(): void {
  els.watchOsd.classList.add("visible");
  els.zapOsd.hidden = true;
  clearTimeout(osdTimer);
  // Keep Whisper Console visible while tuning, paused, awaiting autoplay audio unlock, or inspecting overlays
  if (!els.tuneOverlay.hidden || player.paused || player.needsAudioUnlock || folioOpen || calOpen) return;
  osdTimer = window.setTimeout(() => {
    if (viewMode === "watch" && els.tuneOverlay.hidden && !player.paused && !player.needsAudioUnlock && !folioOpen && !calOpen) {
      els.watchOsd.classList.remove("visible");
    }
  }, 5000);
}

function flashZapBanner(ch: SpelunkrChannel): void {
  if (viewMode !== "watch" || els.watchOsd.classList.contains("visible") || folioOpen || calOpen) return;
  els.zapNum.textContent = dialText(ch);
  els.zapName.textContent = ch.name;
  const sched = schedules.get(ch.id);
  els.zapShow.textContent = sched ? sched.airing(Date.now()).title : "Tuning broadcast…";
  els.zapOsd.hidden = false;
  clearTimeout(zapTimer);
  zapTimer = window.setTimeout(() => {
    els.zapOsd.hidden = true;
  }, 2600);
}

player.onAudioStateChange(() => {
  syncControlButtons();
  if (viewMode === "watch" && !player.needsAudioUnlock && els.watchOsd.classList.contains("visible")) {
    showOsdTemporarily();
  }
});

function syncControlButtons(): void {
  const needsUnlock = player.needsAudioUnlock;
  const muted = player.muted;
  const audioLive = !needsUnlock && !muted && !player.paused;

  // Audio keycaps (Watch Whisper Bar + Console Strip) + Animated EQ bars
  els.osdMute.classList.toggle("hw-vermilion", needsUnlock);
  els.osdMute.classList.toggle("is-audio-on", !needsUnlock && !muted);
  els.osdMute.classList.toggle("is-muted", !needsUnlock && muted);

  els.dkSound.classList.toggle("hw-vermilion", needsUnlock);
  els.dkSound.classList.toggle("is-audio-on", !needsUnlock && !muted);
  els.dkSound.classList.toggle("is-muted", !needsUnlock && muted);

  els.osdEq.classList.toggle("eq-live", audioLive);
  els.osdEq.classList.toggle("is-muted", !needsUnlock && muted);
  els.dkEq.classList.toggle("eq-live", audioLive);
  els.dkEq.classList.toggle("is-muted", !needsUnlock && muted);

  if (needsUnlock) {
    els.osdMuteLabel.textContent = "ENABLE AUDIO";
    els.osdMute.title = "Browser paused audio — tap to enable sound";
    els.dkSound.title = "Tap to enable audio";
  } else if (muted) {
    els.osdMuteLabel.textContent = "MUTED";
    els.osdMute.title = "Unmute audio";
    els.dkSound.title = "Unmute audio";
  } else {
    els.osdMuteLabel.textContent = "AUDIO ON";
    els.osdMute.title = "Mute audio";
    els.dkSound.title = "Mute audio";
  }

  // Play / Pause SVG icons
  els.osdIcoPause.toggleAttribute("hidden", player.paused);
  els.osdIcoPlay.toggleAttribute("hidden", !player.paused);

  // Calibration controls
  els.setCrt.setAttribute("aria-checked", String(crtEnabled));
  els.setHud.setAttribute("aria-checked", String(hudEnabled));
  els.osdHud.hidden = !hudEnabled;
  els.nowTelemetry.hidden = !hudEnabled;

  for (const btn of els.setAspectGroup.querySelectorAll<HTMLButtonElement>(".seg-btn")) {
    btn.classList.toggle("active", btn.dataset.aspect === aspectMode);
  }

  els.calFullscreen.hidden = !document.fullscreenEnabled;
  if (document.fullscreenEnabled) {
    const isFs = !!document.fullscreenElement;
    els.calFsLabel.textContent = isFs ? "EXIT FULLSCREEN" : "BROWSER FULLSCREEN";
  }

  // YouTube request line resolver controls
  for (const btn of els.ytResolverGroup.querySelectorAll<HTMLButtonElement>(".seg-btn")) {
    btn.classList.toggle("active", btn.dataset.resolver === ytResolverMode);
  }
  if (document.activeElement !== els.ytResolverUrl) els.ytResolverUrl.value = ytResolverUrl;
  if (document.activeElement !== els.ytResolverKey) els.ytResolverKey.value = ytResolverKey;
  els.ytResolverKey.hidden = ytResolverMode !== "wasm";
  els.ytResolverUrl.placeholder =
    ytResolverMode === "wasm"
      ? "https://home-proxy.example (yt-dlp-wasm CORS proxy)"
      : "http://home-box:8099 (yt-resolver-shim)";
  els.ytResolverHint.textContent =
    ytResolverMode === "wasm"
      ? "EXPERIMENTAL — runs yt-dlp in the browser (Pyodide, needs JSPI, ~20 MB first load). Point at your own yt-dlp-wasm CORS proxy; YouTube often refuses Cloudflare Worker IPs, so a home proxy works best."
      : ytResolverMode === "shim"
        ? "Run tools/yt-resolver-shim.py on an always-on home machine (native yt-dlp). Search and playback then stay off datacenter IPs. Empty URL = same-origin proxy only."
        : "Pick a resolver to enable YouTube playback. Search and browsing work without one.";

  if (currentChannel) {
    const isFav = favorites.has(currentChannel.id);
    els.dkFavSvg.classList.toggle("is-fav", isFav);
    els.flFavSvg.classList.toggle("is-fav", isFav);
    els.osdFavStar.toggleAttribute("hidden", !isFav);
    els.osdFavStar.classList.toggle("is-fav", isFav);
  }
}

// --- Now Playing Console Strip & Watch Slate ---
function updateNowPlayingUi(ch: SpelunkrChannel, schedule: ChannelSchedule | null): void {
  const dial = dialText(ch);

  els.dkDial.textContent = `CH.${dial}`;
  els.dkCh.textContent = ch.name;
  els.osdDial.textContent = dial;
  els.osdChName.textContent = ch.name;

  els.flDial.textContent = `CH.${dial}`;
  els.flName.textContent = ch.name;
  els.flCat.textContent = `${shortCategory(ch.family)} CHANNEL`;
  els.flDesc.textContent = ch.description || "";
  els.flDesc.hidden = !ch.description;

  syncControlButtons();

  if (!schedule) {
    els.dkTitle.textContent = "Loading schedule…";
    els.dkYear.textContent = "";
    els.dkRem.hidden = true;
    els.dkProgFill.style.width = "0%";
    els.dkNextBtn.hidden = true;

    els.osdTitle.textContent = "Loading schedule…";
    els.osdYear.textContent = "";
    els.osdMeta.textContent = "TUNING";
    els.osdProgressFill.style.width = "0%";
    return;
  }

  const now = Date.now();
  const airing = schedule.airing(now);
  const yearStr = airing.program?.year ? String(airing.program.year) : "";
  const pctStr = `${(airing.progress * 100).toFixed(1)}%`;

  const kindLabel =
    airing.kind === "video"
      ? "ON AIR"
      : airing.kind === "advertisement"
        ? "COMMERCIAL"
        : airing.kind === "upNext"
          ? "UP NEXT"
          : "BREAK";

  els.dkTitle.textContent = airing.title;
  els.dkYear.textContent = yearStr;
  els.dkRem.textContent = `-${formatCountdown(airing.remaining)}`;
  els.dkRem.hidden = false;
  els.dkProgFill.style.width = pctStr;

  els.osdTitle.textContent = airing.title;
  els.osdYear.textContent = yearStr;
  els.osdMeta.textContent = `${kindLabel} · ${formatCountdown(airing.remaining)} LEFT`;
  els.osdProgressFill.style.width = pctStr;

  if (!els.zapOsd.hidden) {
    els.zapShow.textContent = `${airing.title}${yearStr ? ` (${yearStr})` : ""}`;
  }

  const upcoming = schedule.upcoming(now, 1);
  if (upcoming.length) {
    els.dkNextBtn.hidden = false;
    els.dkNextTime.textContent = formatClock(upcoming[0].startMs);
    els.dkNextTitle.textContent = upcoming[0].title;
  } else {
    els.dkNextBtn.hidden = true;
  }
}

function updateBumpOverlay(airing: Airing, ch: SpelunkrChannel): void {
  if (airing.kind === "bump" || airing.kind === "upNext") {
    els.bumpOverlay.hidden = false;
    els.bumpBadge.textContent =
      airing.kind === "upNext" ? `UP NEXT · CH.${dialText(ch)}` : `STATION BREAK · ${ch.name}`;
    els.bumpText.textContent = airing.currentSlide || airing.slides[0] || ch.name;
    els.bumpSub.textContent = airing.audio?.title
      ? `${airing.audio.title}${airing.audio.artist ? ` — ${airing.audio.artist}` : ""}`
      : `ARCHIVETV · ${formatRemainingText(airing.remaining)}`;
  } else {
    els.bumpOverlay.hidden = true;
  }
}

// --- Shared Archival Schedule Folio (Slide-Over Drawer) ---
let lastFolioSig = "";

function renderFolioSchedule(force = false): void {
  if (!currentChannel) {
    els.flList.replaceChildren();
    lastFolioSig = "";
    return;
  }
  const sched = currentSchedule ?? schedules.get(currentChannel.id) ?? null;
  const now = Date.now();
  const bucket = Math.floor(now / 20_000);
  const sig = `${currentChannel.id}|${sched ? "1" : "0"}|${bucket}`;
  if (!force && sig === lastFolioSig) return;
  lastFolioSig = sig;

  if (!sched) {
    els.flSub.textContent = "LOADING…";
    const li = document.createElement("li");
    li.className = "folio-row";
    li.textContent = "Loading broadcast log…";
    els.flList.replaceChildren(li);
    return;
  }

  const live = sched.airing(now);
  const upcoming = sched.upcoming(now, 12);
  els.flSub.textContent = `${upcoming.length} UPCOMING`;

  const rows: Array<{ airing: Airing; isLive: boolean }> = [
    { airing: live, isLive: true },
    ...upcoming.map((a) => ({ airing: a, isLive: false })),
  ];

  const frag = document.createDocumentFragment();
  for (const { airing, isLive } of rows) {
    const li = document.createElement("li");
    li.className = "folio-row" + (isLive ? " is-live" : "");

    const timeCell = document.createElement("div");
    timeCell.className = "folio-time";
    if (isLive) {
      const tag = document.createElement("span");
      tag.className = "folio-live-tag";
      tag.textContent = "ON AIR";
      timeCell.append(tag);
    } else {
      timeCell.textContent = formatClock(airing.startMs);
    }

    const mainCell = document.createElement("div");
    mainCell.className = "folio-main";
    const titleSpan = document.createElement("span");
    titleSpan.className = "folio-title";
    titleSpan.textContent = airing.title;
    mainCell.append(titleSpan);
    if (airing.program?.year) {
      const yearSpan = document.createElement("span");
      yearSpan.className = "folio-year";
      yearSpan.textContent = String(airing.program.year);
      mainCell.append(yearSpan);
    }

    const durCell = document.createElement("div");
    durCell.className = "folio-dur";
    durCell.textContent = isLive
      ? `-${formatCountdown(airing.remaining)}`
      : formatDurationBadge(Math.max(60, (airing.endMs - airing.startMs) / 1000));

    li.append(timeCell, mainCell, durCell);

    if (isLive) {
      const bar = document.createElement("div");
      bar.className = "folio-live-bar";
      const fill = document.createElement("div");
      fill.className = "folio-live-fill";
      fill.style.width = `${(airing.progress * 100).toFixed(1)}%`;
      bar.append(fill);
      li.append(bar);
    }

    frag.append(li);
  }

  els.flList.replaceChildren(frag);
}

// --- Adaptive Studio Guide Timeline Engine (90-Min Tesla / 2-Hr Desktop + Continuous Vermilion Playhead) ---
const TIMELINE_SLOT_MS = 30 * 60_000;
let timelineOffsetSlots = 0;
let lastRulerKey = "";

function getTimelineSlots(): number {
  return window.innerWidth <= 980 ? 3 : 4;
}

function getTimelineBounds(nowMs: number): {
  startMs: number;
  endMs: number;
  nowFrac: number | null;
  slots: number;
  windowMs: number;
} {
  const slots = getTimelineSlots();
  const windowMs = TIMELINE_SLOT_MS * slots;
  const baseStart = Math.floor(nowMs / TIMELINE_SLOT_MS) * TIMELINE_SLOT_MS;
  const startMs = baseStart + timelineOffsetSlots * TIMELINE_SLOT_MS;
  const endMs = startMs + windowMs;
  const nowFrac =
    nowMs >= startMs && nowMs <= endMs ? (nowMs - startMs) / windowMs : null;
  return { startMs, endMs, nowFrac, slots, windowMs };
}

function renderTimeRuler(startMs: number, nowFrac: number | null, slots: number): void {
  const rulerKey = `${startMs}|${nowFrac !== null ? nowFrac.toFixed(3) : "none"}|${timelineOffsetSlots}|${slots}`;
  if (rulerKey === lastRulerKey) return;
  lastRulerKey = rulerKey;

  els.tlPrev.disabled = timelineOffsetSlots <= 0;
  els.tlNow.classList.toggle("is-shifted", timelineOffsetSlots > 0);

  const frag = document.createDocumentFragment();
  for (let i = 0; i < slots; i++) {
    const slot = document.createElement("div");
    slot.className = "ruler-slot";
    slot.textContent = formatClock(startMs + i * TIMELINE_SLOT_MS);
    frag.append(slot);
  }
  els.guideTimeRuler.replaceChildren(frag);

  // Position Continuous Vermilion Playhead Cap & Vertical Line across ALL channels
  if (nowFrac !== null) {
    els.paneGrid.style.setProperty("--now-frac", nowFrac.toFixed(4));
    els.playheadCap.hidden = false;
    els.playheadLine.hidden = false;
  } else {
    els.playheadCap.hidden = true;
    els.playheadLine.hidden = true;
  }
}

type GuideRowRefs = {
  li: HTMLLIElement;
  timeline: HTMLDivElement;
  blocksLayer: HTMLDivElement;
  nameClip: HTMLSpanElement;
  nameText: HTMLSpanElement;
  favIcon: SVGSVGElement;
  lastBlocksSig: string;
};

const guideRowCache = new Map<string, GuideRowRefs>();
let renderedChannelOrderKey = "";
let marqueeRaf = 0;

function refreshChannelMarquees(): void {
  cancelAnimationFrame(marqueeRaf);
  marqueeRaf = requestAnimationFrame(() => {
    for (const refs of guideRowCache.values()) {
      const avail = refs.nameClip.clientWidth;
      if (avail <= 0) continue;
      const overflow = Math.ceil(refs.nameText.scrollWidth - avail);
      if (overflow > 2) {
        refs.nameText.style.setProperty("--ch-overflow", `-${overflow + 6}px`);
        const dur = Math.max(4.6, Math.min(9.0, 3.8 + overflow / 24)).toFixed(1);
        refs.nameText.style.setProperty("--ch-dur", `${dur}s`);
        refs.nameClip.classList.add("is-overflow");
      } else {
        refs.nameClip.classList.remove("is-overflow");
        refs.nameText.style.removeProperty("--ch-overflow");
      }
    }
  });
}

if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => refreshChannelMarquees()).observe(els.guideList);
}
document.fonts?.ready.then(() => refreshChannelMarquees()).catch(() => {});

let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (viewMode === "guide" && channels.length) {
      renderActiveBrowsePane();
    }
  }, 120);
});

function createStarSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("row-fav-icon");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1z");
  svg.append(path);
  return svg;
}

function updateGuideRowContent(
  refs: GuideRowRefs,
  ch: SpelunkrChannel,
  now: number,
  startMs: number,
  endMs: number,
  slots: number,
  windowMs: number,
): void {
  const isActive = currentChannel?.id === ch.id;
  refs.li.classList.toggle("is-active", isActive);
  refs.favIcon.style.display = favorites.has(ch.id) ? "" : "none";

  const sched = schedules.get(ch.id);
  const minuteBucket = Math.floor(now / 20_000);
  const sig = `${startMs}|${slots}|${isActive ? "1" : "0"}|${sched ? "1" : "0"}|${minuteBucket}`;
  if (refs.lastBlocksSig === sig) return;
  refs.lastBlocksSig = sig;

  if (!sched) {
    const loading = document.createElement("div");
    loading.className = "tl-loading";
    loading.textContent = "Loading schedule…";
    refs.blocksLayer.replaceChildren(loading);
    return;
  }

  const items = sched.window(startMs, endMs);
  const frag = document.createDocumentFragment();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const nextItem = items[i + 1];
    // Bridge short station breaks/commercials (<=3m) so consecutive programs butt cleanly
    const visualEndMs =
      nextItem && nextItem.startMs > item.endMs && nextItem.startMs - item.endMs <= 3 * 60_000
        ? nextItem.startMs
        : item.endMs;

    const clampedStart = Math.max(item.startMs, startMs);
    const clampedEnd = Math.min(visualEndMs, endMs);
    if (clampedEnd <= clampedStart) continue;

    const leftPct = ((clampedStart - startMs) / windowMs) * 100;
    const widthPct = Math.max(1.4, ((clampedEnd - clampedStart) / windowMs) * 100);
    const isLive = now >= item.startMs && now < visualEndMs;
    const isActiveLive = isActive && isLive;
    const contLeft = item.startMs < startMs;
    const contRight = item.endMs > endMs;
    const durSec = Math.max(1, (item.endMs - item.startMs) / 1000);
    const remSec = Math.max(0, (item.endMs - now) / 1000);

    const block = document.createElement("div");
    block.className =
      "tl-block" +
      (isLive ? " is-live" : "") +
      (contLeft ? " cont-left" : "") +
      (contRight ? " cont-right" : "");
    block.style.left = `${leftPct.toFixed(3)}%`;
    block.style.width = `${widthPct.toFixed(3)}%`;
    block.title = `${item.title}${item.program?.year ? ` (${item.program.year})` : ""} · ${formatClock(item.startMs)} – ${formatClock(item.endMs)}`;

    const titleRow = document.createElement("div");
    titleRow.className = "tl-title-row";
    if (contLeft) {
      const lArr = document.createElement("span");
      lArr.className = "tl-cont-left";
      lArr.textContent = "◂";
      titleRow.append(lArr);
    }
    if (widthPct >= 5) {
      const titleSpan = document.createElement("span");
      titleSpan.className = "tl-title";
      titleSpan.textContent = item.title;
      titleRow.append(titleSpan);
      if (item.program?.year && widthPct >= 18) {
        const yearSpan = document.createElement("span");
        yearSpan.className = "tl-year";
        yearSpan.textContent = String(item.program.year);
        titleRow.append(yearSpan);
      }
    }
    if (contRight && widthPct >= 8) {
      const rArr = document.createElement("span");
      rArr.className = "tl-cont-arrow";
      rArr.textContent = "▸";
      titleRow.append(rArr);
    }
    block.append(titleRow);

    if (widthPct >= 8) {
      const metaRow = document.createElement("div");
      metaRow.className = "tl-meta-row";
      const meta = document.createElement("span");
      meta.className = "tl-meta";
      meta.textContent = isLive ? formatRemainingText(remSec) : formatDurationBadge(durSec);
      metaRow.append(meta);

      if (isActiveLive && widthPct >= 22) {
        const folioCue = document.createElement("button");
        folioCue.type = "button";
        folioCue.className = "tl-folio-cue";
        folioCue.textContent = "FOLIO ›";
        folioCue.addEventListener("click", (e) => {
          e.stopPropagation();
          openFolio();
        });
        metaRow.append(folioCue);
      }
      block.append(metaRow);
    }

    frag.append(block);
  }

  refs.blocksLayer.replaceChildren(frag);
}

function renderGuideList(scrollActiveIntoView = false): void {
  const list = visibleChannels();
  const now = Date.now();
  const { startMs, endMs, nowFrac, slots, windowMs } = getTimelineBounds(now);
  renderTimeRuler(startMs, nowFrac, slots);
  els.guideChCount.textContent = list.length ? `${String(list.length).padStart(2, "0")} CH` : "";

  if (!list.length) {
    els.guideStatus.hidden = false;
    els.guideStatus.textContent =
      activeCategory === "favs"
        ? "No pinned channels yet — tap the star in the top broadcast console to pin favorites here."
        : "No channels in this category.";
    els.guideList.replaceChildren();
    guideRowCache.clear();
    renderedChannelOrderKey = "";
    return;
  }

  els.guideStatus.hidden = true;
  const orderKey = list.map((c) => c.id).join(",");

  if (orderKey === renderedChannelOrderKey && guideRowCache.size === list.length) {
    for (const ch of list) {
      const refs = guideRowCache.get(ch.id);
      if (refs) updateGuideRowContent(refs, ch, now, startMs, endMs, slots, windowMs);
    }
    if (scrollActiveIntoView && currentChannel) {
      guideRowCache.get(currentChannel.id)?.li.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    return;
  }

  const frag = document.createDocumentFragment();
  guideRowCache.clear();

  for (const ch of list) {
    const li = document.createElement("li");
    li.className = "guide-row";
    li.dataset.id = ch.id;

    const chCell = document.createElement("div");
    chCell.className = "row-ch";
    const dial = document.createElement("span");
    dial.className = "row-dial";
    dial.textContent = dialText(ch);
    const pinBar = document.createElement("span");
    pinBar.className = "row-pin-bar";
    pinBar.style.setProperty("--ch-color", ch.color || "#6a7d8a");

    const chMeta = document.createElement("div");
    chMeta.className = "row-ch-meta";
    const chNameRow = document.createElement("div");
    chNameRow.className = "row-ch-name-row";
    const nameClip = document.createElement("span");
    nameClip.className = "row-ch-name-clip";
    const nameText = document.createElement("span");
    nameText.className = "row-ch-name-text";
    nameText.textContent = ch.name;
    nameClip.append(nameText);
    const favIcon = createStarSvg();
    favIcon.style.display = favorites.has(ch.id) ? "" : "none";
    chNameRow.append(nameClip, favIcon);

    const chCat = document.createElement("span");
    chCat.className = "row-ch-cat";
    chCat.textContent = shortCategory(ch.family);
    chMeta.append(chNameRow, chCat);
    chCell.append(dial, pinBar, chMeta);

    const timeline = document.createElement("div");
    timeline.className = "row-timeline";
    const blocksLayer = document.createElement("div");
    blocksLayer.className = "tl-blocks-layer";
    timeline.append(blocksLayer);

    li.append(chCell, timeline);
    li.addEventListener("click", () => {
      if (currentChannel?.id === ch.id) {
        closeFolio();
        setViewMode("watch");
      } else {
        void tuneChannel(ch);
      }
    });

    const refs: GuideRowRefs = { li, timeline, blocksLayer, nameClip, nameText, favIcon, lastBlocksSig: "" };
    updateGuideRowContent(refs, ch, now, startMs, endMs, slots, windowMs);
    guideRowCache.set(ch.id, refs);
    frag.append(li);
  }

  renderedChannelOrderKey = orderKey;
  els.guideList.replaceChildren(frag);
  refreshChannelMarquees();
  if (scrollActiveIntoView && currentChannel) {
    guideRowCache.get(currentChannel.id)?.li.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

// --- Zero-Truncation "On Now" Archival Index Cards (with NOW / +30M / +60M Discrete Jump) ---
let lastNowCardsSig = "";

function renderNowCards(force = false): void {
  const list = visibleChannels();
  const now = Date.now();
  const targetMs = now + nowJumpMin * 60_000;
  const isFuture = nowJumpMin > 0;
  const bucket = Math.floor(now / 20_000);
  const loadedCount = list.reduce((acc, c) => acc + (schedules.has(c.id) ? 1 : 0), 0);
  const sig = `${activeCategory}|${nowJumpMin}|${currentChannel?.id ?? ""}|${loadedCount}|${bucket}`;
  if (!force && sig === lastNowCardsSig) return;
  lastNowCardsSig = sig;

  if (!list.length) {
    els.nowCardsStatus.hidden = false;
    els.nowCardsStatus.textContent =
      activeCategory === "favs"
        ? "No pinned channels yet — tap the star in the top broadcast console to pin favorites here."
        : "No channels in this category.";
    els.nowCardsGrid.replaceChildren();
    return;
  }

  els.nowCardsStatus.hidden = true;
  const frag = document.createDocumentFragment();

  for (const ch of list) {
    const isActive = currentChannel?.id === ch.id;
    const sched = schedules.get(ch.id);
    const airing = sched ? sched.airing(targetMs) : null;

    const card = document.createElement("div");
    card.className = "now-card" + (isActive ? " is-active" : "");
    card.setAttribute("role", "listitem");

    const topBlock = document.createElement("div");

    const head = document.createElement("div");
    head.className = "nc-head";

    const chLeft = document.createElement("div");
    chLeft.className = "nc-ch-left";
    const dial = document.createElement("span");
    dial.className = "nc-dial";
    dial.textContent = dialText(ch);
    const pin = document.createElement("span");
    pin.className = "nc-pin";
    pin.style.setProperty("--ch-color", ch.color || "#6a7d8a");
    const chName = document.createElement("span");
    chName.className = "nc-ch-name";
    chName.textContent = ch.name;
    chLeft.append(dial, pin, chName);

    const badge = document.createElement("span");
    badge.className = "nc-time-badge" + (isFuture ? " is-future" : "");
    if (!airing) {
      badge.textContent = "…";
    } else if (isFuture) {
      badge.textContent = formatClock(targetMs);
    } else {
      badge.textContent = formatRemainingText(airing.remaining);
    }

    head.append(chLeft, badge);

    const title = document.createElement("div");
    title.className = "nc-title";
    if (!airing) {
      title.textContent = "Loading schedule…";
    } else {
      title.textContent = airing.title;
      if (airing.program?.year) {
        const yr = document.createElement("span");
        yr.className = "nc-year";
        yr.textContent = String(airing.program.year);
        title.append(yr);
      }
    }

    topBlock.append(head, title);

    const foot = document.createElement("div");
    foot.className = "nc-foot";
    const bar = document.createElement("div");
    bar.className = "nc-bar";
    const fill = document.createElement("div");
    fill.className = "nc-bar-fill" + (isFuture ? " is-future" : "");
    fill.style.width = isFuture ? "100%" : airing ? `${(airing.progress * 100).toFixed(1)}%` : "0%";
    bar.append(fill);

    const cat = document.createElement("span");
    cat.className = "nc-cat";
    cat.textContent = isActive ? "TUNED · TAP TO WATCH" : shortCategory(ch.family);

    foot.append(bar, cat);
    card.append(topBlock, foot);

    card.addEventListener("click", () => {
      if (currentChannel?.id === ch.id) {
        closeFolio();
        setViewMode("watch");
      } else {
        void tuneChannel(ch);
      }
    });

    frag.append(card);
  }

  els.nowCardsGrid.replaceChildren(frag);
}

function toggleFavorite(channelId: string): void {
  if (favorites.has(channelId)) favorites.delete(channelId);
  else favorites.add(channelId);
  saveFavorites();
  syncControlButtons();
  renderActiveBrowsePane();
}

// --- YouTube Request Line (search → resolve → existing WASM H.264 pipeline) ---
function setYtStatus(message: string, kind: "info" | "error" = "info"): void {
  els.ytStatus.hidden = !message;
  els.ytStatus.textContent = message;
  els.ytStatus.classList.toggle("is-error", kind === "error");
}

function ytResolverConfigured(): boolean {
  return !!ytResolverUrl && (ytResolverMode === "shim" || ytResolverMode === "wasm");
}

/** The home shim also serves /search, keeping YouTube fully off datacenter IPs. */
function shimUrlForSearch(): string | null {
  return ytResolverMode === "shim" && ytResolverUrl ? ytResolverUrl.replace(/\/+$/, "") : null;
}

async function getResolver(onPhase?: (msg: string) => void): Promise<YtResolver> {
  if (!ytResolverConfigured()) {
    throw new Error(
      "No resolver configured — open CALIBRATE → YOUTUBE REQUEST LINE and point it at your shim or WASM proxy (see README).",
    );
  }
  if (ytResolverMode === "shim") {
    return createShimResolver(ytResolverUrl, { maxHeight: YT_MAX_HEIGHT });
  }
  if (!wasmResolverPromise) {
    wasmResolverPromise = createWasmResolver(ytResolverUrl, {
      key: ytResolverKey || undefined,
      maxHeight: YT_MAX_HEIGHT,
      onPhase,
    });
  }
  return wasmResolverPromise;
}

function ytThumbUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}

async function runYtSearch(): Promise<void> {
  const q = els.ytInput.value.trim();
  if (!q || ytSearching) return;
  ytSearching = true;
  els.ytGo.disabled = true;
  setYtStatus(`SEARCHING "${q}"…`);
  els.ytResults.replaceChildren();
  try {
    const results = await ytSearch(q, {
      proxyBase: client.getProxyBase(),
      shimUrl: shimUrlForSearch(),
      limit: 25,
    });
    ytResults = results;
    renderYtResults();
    setYtStatus(results.length ? `${results.length} RESULTS · TAP TO REQUEST` : "NO RESULTS");
  } catch (err) {
    setYtStatus(err instanceof Error ? err.message : String(err), "error");
  } finally {
    ytSearching = false;
    els.ytGo.disabled = false;
  }
}

function renderYtResults(): void {
  const frag = document.createDocumentFragment();
  for (const video of ytResults) {
    const isPlaying = activeVod?.video.id === video.id;
    const li = document.createElement("li");
    li.className = "yt-row" + (isPlaying ? " is-playing" : "");

    const thumb = document.createElement("div");
    thumb.className = "yt-thumb";
    const img = document.createElement("img");
    img.loading = "lazy";
    img.decoding = "async";
    img.alt = "";
    img.src = video.thumbnail || ytThumbUrl(video.id);
    img.addEventListener("error", () => img.remove());
    thumb.append(img);
    if (video.durationText) {
      const dur = document.createElement("span");
      dur.className = "yt-dur";
      dur.textContent = video.durationText;
      thumb.append(dur);
    }

    const main = document.createElement("div");
    main.className = "yt-main";
    const title = document.createElement("div");
    title.className = "yt-title";
    title.textContent = video.title;
    const meta = document.createElement("div");
    meta.className = "yt-meta";
    meta.textContent = [video.author, video.viewsText, video.publishedText].filter(Boolean).join(" · ");
    main.append(title, meta);

    li.append(thumb, main);
    li.addEventListener("click", () => {
      void tuneYoutubeVideo(video);
    });
    frag.append(li);
  }
  els.ytResults.replaceChildren(frag);
}

function updateVodUi(video: YtVideo): void {
  els.osdTitle.textContent = video.title;
  els.osdYear.textContent = "";
  els.osdMeta.textContent = video.author ? `YOUTUBE · ${video.author}` : "YOUTUBE";
  els.osdProgressFill.style.width = "0%";
  els.osdChName.textContent = "YOUTUBE";
  els.osdDial.textContent = "--";
  els.dkCh.textContent = "REQUEST LINE";
  els.dkDial.textContent = "CH.--";
  els.dkTitle.textContent = video.title;
  els.dkYear.textContent = "";
  els.dkRem.hidden = true;
  els.dkProgFill.style.width = "0%";
  els.dkNextBtn.hidden = true;
  syncControlButtons();
}

async function tuneYoutubeVideo(video: YtVideo): Promise<void> {
  // Synchronously unlock Web Audio inside the user gesture, before any await.
  player.unlockAudio();
  bumpAudio.unlock();

  const gen = ++tuneGeneration;
  activeVod = { video, prevChannel: currentChannel };
  currentSchedule = null;
  activeAiringId = null;

  triggerTuneFlash();
  player.stop();
  bumpAudio.stop();
  els.bumpOverlay.hidden = true;
  els.tuneOverlay.hidden = false;
  els.tuneChannel.textContent = "YOUTUBE REQUEST";
  els.tuneMsg.textContent = `Resolving "${video.title}"…`;
  updateVodUi(video);
  setViewMode("watch");
  renderYtResults();

  try {
    const resolver = await getResolver((msg) => {
      if (gen === tuneGeneration) els.tuneMsg.textContent = msg;
    });
    if (gen !== tuneGeneration) return;
    const playback: YtPlayback = await resolver(video.id);
    if (gen !== tuneGeneration) return;
    const chosen = playback.progressive ?? playback.video;
    if (!chosen) {
      throw new Error("No playable H.264 stream for this video (live, age-gated, private, or codec-unsupported).");
    }
    const proxyBase = client.getProxyBase();
    // In shim mode keep media on the residential IP: the shim's /media proxy
    // fetches googlevideo itself with browser-like headers (and retries
    // transient 403 flaps). The same-origin (Cloudflare) media route stays the
    // fallback for other resolver modes.
    const shimBase = shimUrlForSearch();
    const mediaRoute = (raw: string): string =>
      shimBase ? `${shimBase}/media?u=${encodeURIComponent(raw)}` : ytMediaUrl(raw, proxyBase);
    const videoUrl = mediaRoute(chosen.url);
    const audioUrl =
      playback.progressive || !playback.audio ? undefined : mediaRoute(playback.audio.url);

    els.tuneMsg.textContent = `Tuning ${video.title}…`;
    await player.loadMp4(videoUrl, {
      audioUrl,
      onStatus: (t: PlayerTelemetry) => {
        if (gen !== tuneGeneration) return;
        els.nowTelemetry.textContent = t.message;
        els.osdHud.textContent = t.message;
        if (t.phase === "playing") {
          const wasTuning = !els.tuneOverlay.hidden;
          els.tuneOverlay.hidden = true;
          if (wasTuning && viewMode === "watch" && els.watchOsd.classList.contains("visible")) {
            showOsdTemporarily();
          }
        } else if (t.phase === "loading" || t.phase === "seeking") {
          els.tuneOverlay.hidden = false;
          els.tuneMsg.textContent = t.message;
        }
      },
      onEnded: () => {
        if (gen !== tuneGeneration || !activeVod) return;
        els.tuneOverlay.hidden = false;
        els.tuneChannel.textContent = "YOUTUBE REQUEST";
        els.tuneMsg.textContent = "Request complete — zapping back to cable…";
        // Cable-box courtesy: drift back to the last tuned channel after a beat.
        window.setTimeout(() => {
          if (gen !== tuneGeneration || !activeVod) return;
          const back = activeVod.prevChannel ?? channels[0] ?? null;
          activeVod = null;
          if (back) void tuneChannel(back);
        }, 6000);
      },
    });
  } catch (err) {
    if (gen !== tuneGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    activeVod = null;
    els.tuneOverlay.hidden = false;
    els.tuneChannel.textContent = "YOUTUBE REQUEST";
    els.tuneMsg.textContent = `Playback error: ${msg}`;
    els.nowTelemetry.textContent = `Error: ${msg}`;
  }
}

// --- Channel Tuning & Live Schedule Synchronization ---
async function playCurrentAiring(ch: SpelunkrChannel, schedule: ChannelSchedule, gen: number): Promise<void> {
  const airing = schedule.airing(Date.now());
  activeAiringId = airing.id;
  updateNowPlayingUi(ch, schedule);
  updateBumpOverlay(airing, ch);
  if (folioOpen) renderFolioSchedule(true);

  if (airing.kind === "bump" || airing.kind === "upNext") {
    player.stop();
    els.tuneOverlay.hidden = true;
    if (airing.audio) {
      void bumpAudio.play(airing.audio.id, airing.audio.url, airing.audio.offset, airing.audio.volume);
    } else {
      bumpAudio.stop();
    }
    return;
  }

  if (airing.audio) {
    void bumpAudio.play(airing.audio.id, airing.audio.url, airing.audio.offset, airing.audio.volume);
  } else {
    bumpAudio.stop();
  }

  if (!airing.mediaIdentifier || !airing.mediaFile) {
    els.tuneOverlay.hidden = false;
    els.tuneChannel.textContent = `CH.${dialText(ch)} · ${ch.name}`;
    els.tuneMsg.textContent = "This scheduled tape has no MP4 file — waiting for next program…";
    return;
  }

  const url = client.mediaUrl(airing.mediaIdentifier, airing.mediaFile);
  els.tuneOverlay.hidden = false;
  els.tuneChannel.textContent = `CH.${dialText(ch)} · ${ch.name}`;
  els.tuneMsg.textContent = `Tuning ${airing.title}…`;

  try {
    await player.loadMp4(url, {
      startOffsetSec: airing.mediaOffset,
      moovHint: airing.moovHint,
      gainDb: airing.advertisementGainDb,
      onStatus: (t: PlayerTelemetry) => {
        if (gen !== tuneGeneration) return;
        els.nowTelemetry.textContent = t.message;
        els.osdHud.textContent = t.message;
        if (t.phase === "playing") {
          const wasTuning = !els.tuneOverlay.hidden;
          els.tuneOverlay.hidden = true;
          if (wasTuning && viewMode === "watch" && els.watchOsd.classList.contains("visible")) {
            showOsdTemporarily();
          }
        } else if (t.phase === "loading" || t.phase === "seeking") {
          els.tuneOverlay.hidden = false;
          els.tuneMsg.textContent = t.message;
        }
      },
      onEnded: () => {
        if (gen !== tuneGeneration || !currentChannel || !currentSchedule) return;
        activeAiringId = null;
        void playCurrentAiring(currentChannel, currentSchedule, gen);
      },
    });
  } catch (err) {
    if (gen !== tuneGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    els.tuneOverlay.hidden = false;
    els.tuneChannel.textContent = `CH.${dialText(ch)} · ${ch.name}`;
    els.tuneMsg.textContent = `Playback error: ${msg}`;
    els.nowTelemetry.textContent = `Error: ${msg}`;
  }
}

async function tuneChannel(ch: SpelunkrChannel, showZap = false): Promise<void> {
  // Synchronously unlock Web Audio inside user activation before any async awaits
  player.unlockAudio();
  bumpAudio.unlock();

  const gen = ++tuneGeneration;
  activeVod = null; // zapping to cable cancels any YouTube request
  const isSwitch = currentChannel !== null && currentChannel.id !== ch.id;
  currentChannel = ch;
  currentSchedule = null;
  activeAiringId = null;
  localStorage.setItem(LS_LAST_CH, ch.id);

  if (isSwitch) triggerTuneFlash();

  player.stop();
  bumpAudio.stop();
  els.bumpOverlay.hidden = true;
  els.tuneOverlay.hidden = false;
  if (viewMode === "watch" && els.watchOsd.classList.contains("visible")) {
    clearTimeout(osdTimer);
  }
  els.tuneChannel.textContent = `CH.${dialText(ch)} · ${ch.name}`;
  els.tuneMsg.textContent = "Loading broadcast schedule…";

  if (showZap) flashZapBanner(ch);
  updateNowPlayingUi(ch, null);
  renderActiveBrowsePane(showZap);
  if (folioOpen) renderFolioSchedule(true);

  try {
    const schedule = await client.loadSchedule(ch);
    if (gen !== tuneGeneration) return;
    schedules.set(ch.id, schedule);
    currentSchedule = schedule;
    renderActiveBrowsePane();
    if (folioOpen) renderFolioSchedule(true);
    await playCurrentAiring(ch, schedule, gen);
  } catch (err) {
    if (gen !== tuneGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    els.tuneOverlay.hidden = false;
    els.tuneMsg.textContent = msg;
    els.nowTelemetry.textContent = msg;
  }
}

function surfChannel(delta: number, quietZap = false): void {
  const list = visibleChannels().length ? visibleChannels() : channels;
  if (!list.length) return;
  const idx = currentChannel ? list.findIndex((c) => c.id === currentChannel!.id) : -1;
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  if (quietZap && viewMode === "watch") {
    els.watchOsd.classList.remove("visible");
    clearTimeout(osdTimer);
  }
  void tuneChannel(list[nextIdx], true);
}

// Background schedule hydrator so all channels populate live titles & cards
async function hydrateGuideSchedules(list: SpelunkrChannel[]): Promise<void> {
  const concurrency = 4;
  let cursor = 0;

  const worker = async () => {
    while (cursor < list.length) {
      const ch = list[cursor++];
      if (schedules.has(ch.id)) continue;
      try {
        const sched = await client.loadSchedule(ch);
        schedules.set(ch.id, sched);
      } catch {
        // Ignore individual manifest failures so the rest of the lineup loads
      }
      if (viewMode === "guide") renderActiveBrowsePane();
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
}

// --- Live 1-Second Broadcast Clock Tick ---
setInterval(() => {
  const now = Date.now();
  els.liveClock.textContent = formatClockWithSeconds(now);
  els.osdClock.textContent = formatClock(now);

  if (currentChannel && currentSchedule && !activeVod) {
    const airing = currentSchedule.airing(now);
    updateNowPlayingUi(currentChannel, currentSchedule);
    updateBumpOverlay(airing, currentChannel);

    if (activeAiringId && airing.id !== activeAiringId) {
      void playCurrentAiring(currentChannel, currentSchedule, tuneGeneration);
    } else if ((airing.kind === "bump" || airing.kind === "upNext") && airing.audio) {
      void bumpAudio.play(airing.audio.id, airing.audio.url, airing.audio.offset, airing.audio.volume);
    }
  }
}, 1000);

// Refresh guide playhead, progress bars, On Now cards & folio every 20 seconds
setInterval(() => {
  if (viewMode === "guide" && channels.length) renderActiveBrowsePane();
  if (folioOpen) renderFolioSchedule();
}, 20_000);

// --- Global User-Gesture Audio Unlock ---
let unlockedByGestureAt = 0;
const unlockOnGesture = () => {
  if (player.needsAudioUnlock) {
    unlockedByGestureAt = performance.now();
  }
  player.unlockAudio();
  bumpAudio.unlock();
  syncControlButtons();
};
window.addEventListener("pointerdown", unlockOnGesture, { capture: true, passive: true });
window.addEventListener("keydown", unlockOnGesture, { capture: true, passive: true });

// --- Event Wiring ---
els.tabGrid.addEventListener("click", () => setBrowseTab("grid"));
els.tabNow.addEventListener("click", () => setBrowseTab("now"));
els.tabYt.addEventListener("click", () => setBrowseTab("yt"));

els.ytGo.addEventListener("click", () => {
  void runYtSearch();
});
els.ytInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    void runYtSearch();
  }
});

els.tlPrev.addEventListener("click", () => {
  if (timelineOffsetSlots > 0) {
    timelineOffsetSlots--;
    renderGuideList();
  }
});
els.tlNow.addEventListener("click", () => {
  if (timelineOffsetSlots !== 0) {
    timelineOffsetSlots = 0;
    renderGuideList();
  }
});
els.tlNext.addEventListener("click", () => {
  if (timelineOffsetSlots < 24) {
    timelineOffsetSlots++;
    renderGuideList();
  }
});

els.railJumps.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".jump-key");
  if (!btn) return;
  nowJumpMin = Number(btn.dataset.jumpMin || "0");
  for (const el of els.railJumps.querySelectorAll(".jump-key")) {
    el.classList.toggle("active", el === btn);
  }
  renderNowCards(true);
});

els.categoryTabs.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".cat-btn");
  if (!btn) return;
  activeCategory = btn.dataset.cat || "all";
  for (const el of els.categoryTabs.querySelectorAll(".cat-btn")) {
    el.classList.toggle("active", el === btn);
  }
  renderActiveBrowsePane(true);
});

// Watch Mode Direct Touch: Tap toggles Whisper Console · Vertical Swipe (>55px) zaps channels quietly!
let lastMouseOsdAt = 0;
let osdShownByMouseAt = 0;
let swipeStartY: number | null = null;
let swipeConsumedAt = 0;

els.tvShell.addEventListener("pointerdown", (e) => {
  if (viewMode !== "watch" || (e.target as HTMLElement).closest("button")) return;
  swipeStartY = e.clientY;
});

els.tvShell.addEventListener("pointerup", (e) => {
  if (swipeStartY === null) return;
  const dy = e.clientY - swipeStartY;
  swipeStartY = null;
  if (viewMode === "watch" && !folioOpen && !calOpen && Math.abs(dy) > 55) {
    swipeConsumedAt = performance.now();
    surfChannel(dy < 0 ? 1 : -1, true);
  }
});

els.tvShell.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button")) return;
  if (performance.now() - swipeConsumedAt < 300) return;

  if (viewMode !== "watch") {
    closeFolio();
    closeCalibration();
    setViewMode("watch");
  } else {
    if (calOpen) {
      closeCalibration();
      return;
    }
    if (folioOpen) {
      closeFolio();
      return;
    }
    const now = performance.now();
    if (now - unlockedByGestureAt < 450 || now - osdShownByMouseAt < 450) {
      showOsdTemporarily();
      return;
    }
    if (els.watchOsd.classList.contains("visible")) {
      els.watchOsd.classList.remove("visible");
      clearTimeout(osdTimer);
    } else {
      showOsdTemporarily();
    }
  }
});

els.tvShell.addEventListener("pointermove", (e) => {
  if (viewMode !== "watch" || folioOpen || calOpen || e.pointerType !== "mouse") return;
  const now = performance.now();
  if (now - lastMouseOsdAt < 400) return;
  lastMouseOsdAt = now;
  if (!els.watchOsd.classList.contains("visible")) {
    osdShownByMouseAt = now;
  }
  showOsdTemporarily();
});

// Watch <-> Guide & Strip Buttons
els.bvmFullBadge.addEventListener("click", (e) => {
  e.stopPropagation();
  closeFolio();
  setViewMode("watch");
});
els.dkWatch.addEventListener("click", () => {
  closeFolio();
  setViewMode("watch");
});
els.osdGuide.addEventListener("click", (e) => {
  e.stopPropagation();
  closeFolio();
  setViewMode("guide");
});

// Unified Hardware Channel Dial & Folio Triggers
els.osdChDown.addEventListener("click", (e) => {
  e.stopPropagation();
  surfChannel(-1);
  showOsdTemporarily();
});
els.osdChUp.addEventListener("click", (e) => {
  e.stopPropagation();
  surfChannel(1);
  showOsdTemporarily();
});
els.osdChannelPill.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleFolio();
});
els.dkNextBtn.addEventListener("click", () => toggleFolio());

els.folioBackdrop.addEventListener("click", closeFolio);
els.flClose.addEventListener("click", closeFolio);
els.flPrev.addEventListener("click", () => surfChannel(-1));
els.flNext.addEventListener("click", () => surfChannel(1));
els.flWatch.addEventListener("click", () => {
  closeFolio();
  setViewMode("watch");
});

// Pin Favorites
els.dkFav.addEventListener("click", () => {
  if (currentChannel) toggleFavorite(currentChannel.id);
});
els.flFav.addEventListener("click", () => {
  if (currentChannel) toggleFavorite(currentChannel.id);
});

// Audio & Playback
const toggleMute = () => {
  if (player.needsAudioUnlock || performance.now() - unlockedByGestureAt < 450) {
    unlockedByGestureAt = 0;
    player.setMuted(false);
    bumpAudio.setMuted(false);
    player.unlockAudio();
    bumpAudio.unlock();
    syncControlButtons();
    return;
  }
  const nextMuted = !player.muted;
  player.setMuted(nextMuted);
  bumpAudio.setMuted(nextMuted);
  syncControlButtons();
};

els.dkSound.addEventListener("click", toggleMute);
els.osdMute.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleMute();
  showOsdTemporarily();
});

els.osdPlay.addEventListener("click", (e) => {
  e.stopPropagation();
  player.toggle();
  syncControlButtons();
  showOsdTemporarily();
});

// Shared Monitor Calibration Popover
els.dkCal.addEventListener("click", toggleCalibration);
els.osdCal.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleCalibration();
});
els.calBackdrop.addEventListener("click", closeCalibration);
els.calClose.addEventListener("click", closeCalibration);

els.setAspectGroup.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
  const mode = btn?.dataset.aspect as AspectMode | undefined;
  if (!mode || !["fit", "4:3", "fill"].includes(mode)) return;
  aspectMode = mode;
  localStorage.setItem(LS_ASPECT, aspectMode);
  player.setAspectMode(aspectMode);
  syncControlButtons();
});

els.setCrt.addEventListener("click", () => {
  crtEnabled = !crtEnabled;
  localStorage.setItem(LS_CRT, crtEnabled ? "1" : "0");
  player.setCrtEnabled(crtEnabled);
  syncControlButtons();
});

els.setHud.addEventListener("click", () => {
  hudEnabled = !hudEnabled;
  localStorage.setItem(LS_HUD, hudEnabled ? "1" : "0");
  syncControlButtons();
});

// YouTube request line resolver settings
els.ytResolverGroup.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
  const mode = btn?.dataset.resolver as "shim" | "wasm" | undefined;
  if (!mode) return;
  ytResolverMode = ytResolverMode === mode ? "" : mode; // tap the active one again to unset
  localStorage.setItem(LS_YT_RESOLVER, ytResolverMode);
  wasmResolverPromise = null;
  syncControlButtons();
});
const saveYtResolverUrl = (): void => {
  ytResolverUrl = els.ytResolverUrl.value.trim().replace(/\/+$/, "");
  localStorage.setItem(LS_YT_RESOLVER_URL, ytResolverUrl);
  syncControlButtons();
};
els.ytResolverUrl.addEventListener("change", saveYtResolverUrl);
els.ytResolverUrl.addEventListener("blur", saveYtResolverUrl);
els.ytResolverKey.addEventListener("change", () => {
  ytResolverKey = els.ytResolverKey.value.trim();
  localStorage.setItem(LS_YT_RESOLVER_KEY, ytResolverKey);
});

els.calFullscreen.addEventListener("click", () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => {});
  closeCalibration();
});

document.addEventListener("fullscreenchange", () => {
  syncControlButtons();
});

// Keyboard shortcuts (desktop testing & Bluetooth/steering remotes)
window.addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement | null;
  const typing =
    !!target &&
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
  if (typing) {
    if (e.key === "Escape") target.blur();
    return;
  }
  if (calOpen) {
    if (e.key === "Escape") closeCalibration();
    return;
  }
  if (e.key === "ArrowUp" || e.key === "PageUp") {
    e.preventDefault();
    surfChannel(-1);
  } else if (e.key === "ArrowDown" || e.key === "PageDown") {
    e.preventDefault();
    surfChannel(1);
  } else if (e.key === "m" || e.key === "M") {
    toggleMute();
  } else if (e.key === "Escape") {
    if (folioOpen) {
      closeFolio();
    } else if (viewMode === "guide") {
      setViewMode("watch");
    } else if (els.watchOsd.classList.contains("visible") && !player.needsAudioUnlock) {
      els.watchOsd.classList.remove("visible");
      clearTimeout(osdTimer);
    }
  } else if (e.key === "g" || e.key === "G") {
    closeFolio();
    setViewMode(viewMode === "guide" ? "watch" : "guide");
  } else if (e.key === "s" || e.key === "S") {
    closeFolio();
    setBrowseTab("yt");
    if (viewMode !== "guide") setViewMode("guide");
  } else if (e.key === "i" || e.key === "I" || e.key === "f" || e.key === "F") {
    toggleFolio();
  } else if (e.key === " ") {
    e.preventDefault();
    player.toggle();
    syncControlButtons();
    if (viewMode === "watch") showOsdTemporarily();
  }
});

// --- Initial Bootstrap ---
async function bootstrap(): Promise<void> {
  els.liveClock.textContent = formatClockWithSeconds();
  els.osdClock.textContent = formatClock();
  setViewMode("watch");

  els.guideStatus.hidden = false;
  els.guideStatus.textContent = "Loading broadcast lineup…";

  try {
    const catalog = await client.loadCatalog();
    channels = catalog.channels;
    renderGuideList();

    const lastId = localStorage.getItem(LS_LAST_CH);
    const initial = channels.find((c) => c.id === lastId) ?? channels[0];
    if (initial) {
      void tuneChannel(initial);
    }

    // Hydrate remaining schedules in the background
    void hydrateGuideSchedules(channels);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    els.guideStatus.hidden = false;
    els.guideStatus.textContent = `Could not load broadcast lineup: ${msg}`;
    els.tuneOverlay.hidden = false;
    els.tuneChannel.textContent = "SIGNAL LOST";
    els.tuneMsg.textContent = msg;
  }
}

void bootstrap();
