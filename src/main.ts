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

const $ = <T extends Element>(sel: string): T => document.querySelector(sel) as T;

const els = {
  liveClock: $<HTMLElement>("#live-clock"),
  settingsBtn: $<HTMLButtonElement>("#settings-btn"),
  categoryTabs: $<HTMLElement>("#category-tabs"),
  btnChannelBackGuide: $<HTMLButtonElement>("#btn-channel-back-guide"),
  chBarTitle: $<HTMLElement>("#ch-bar-title"),
  chBarCat: $<HTMLElement>("#ch-bar-cat"),
  tvShell: $<HTMLElement>("#tv-shell"),
  canvas: $<HTMLCanvasElement>("#stage-canvas"),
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
  watchOsd: $<HTMLElement>("#watch-osd"),
  osdChannelPill: $<HTMLElement>("#osd-channel-pill"),
  osdDial: $<HTMLElement>("#osd-dial"),
  osdChName: $<HTMLElement>("#osd-ch-name"),
  osdTitle: $<HTMLElement>("#osd-title"),
  osdMeta: $<HTMLElement>("#osd-meta"),
  osdProgressFill: $<HTMLElement>("#osd-progress-fill"),
  osdHud: $<HTMLElement>("#osd-hud"),
  osdClock: $<HTMLElement>("#osd-clock"),
  osdChDown: $<HTMLButtonElement>("#osd-ch-down"),
  osdChUp: $<HTMLButtonElement>("#osd-ch-up"),
  osdGuide: $<HTMLButtonElement>("#osd-guide"),
  osdChannel: $<HTMLButtonElement>("#osd-channel"),
  osdPlay: $<HTMLButtonElement>("#osd-play"),
  osdMute: $<HTMLButtonElement>("#osd-mute"),
  osdCrt: $<HTMLButtonElement>("#osd-crt"),
  osdAspect: $<HTMLButtonElement>("#osd-aspect"),
  osdHudBtn: $<HTMLButtonElement>("#osd-hud-btn"),
  osdFullscreen: $<HTMLButtonElement>("#osd-fullscreen"),
  previewExpandHint: $<HTMLButtonElement>("#preview-expand-hint"),
  nowDial: $<HTMLElement>("#now-dial"),
  nowChName: $<HTMLElement>("#now-ch-name"),
  nowChDesc: $<HTMLElement>("#now-ch-desc"),
  nowFav: $<HTMLButtonElement>("#now-fav"),
  nowKindLabel: $<HTMLElement>("#now-kind-label"),
  nowRemaining: $<HTMLElement>("#now-remaining"),
  nowTitle: $<HTMLElement>("#now-title"),
  nowYear: $<HTMLElement>("#now-year"),
  nowNextInline: $<HTMLElement>("#now-next-inline"),
  nowNextText: $<HTMLElement>("#now-next-text"),
  nowElapsed: $<HTMLElement>("#now-elapsed"),
  nowDuration: $<HTMLElement>("#now-duration"),
  nowProgressFill: $<HTMLElement>("#now-progress-fill"),
  nowTelemetry: $<HTMLElement>("#now-telemetry"),
  nowUpnextBlock: $<HTMLElement>("#now-upnext-block"),
  nowUpnextList: $<HTMLUListElement>("#now-upnext-list"),
  btnWatchFull: $<HTMLButtonElement>("#btn-watch-full"),
  btnViewChannel: $<HTMLButtonElement>("#btn-view-channel"),
  btnChDown: $<HTMLButtonElement>("#btn-ch-down"),
  btnChUp: $<HTMLButtonElement>("#btn-ch-up"),
  btnMute: $<HTMLButtonElement>("#btn-mute"),
  btnCrt: $<HTMLButtonElement>("#btn-crt"),
  guideChCount: $<HTMLElement>("#guide-ch-count"),
  guideTimeRuler: $<HTMLElement>("#guide-time-ruler"),
  tlPrev: $<HTMLButtonElement>("#tl-prev"),
  tlNow: $<HTMLButtonElement>("#tl-now"),
  tlNext: $<HTMLButtonElement>("#tl-next"),
  guideStatus: $<HTMLElement>("#guide-status"),
  guideList: $<HTMLOListElement>("#guide-list"),
  chSchedHeading: $<HTMLElement>("#ch-sched-heading"),
  channelScheduleList: $<HTMLOListElement>("#channel-schedule-list"),
  settingsSheet: $<HTMLElement>("#settings-sheet"),
  setAspectGroup: $<HTMLElement>("#set-aspect-group"),
  setCrt: $<HTMLInputElement>("#set-crt"),
  setHud: $<HTMLInputElement>("#set-hud"),
  btnSettingsClose: $<HTMLButtonElement>("#btn-settings-close"),
};

// --- Persisted preferences ---
const LS_PROXY = "tesla-spelunkr.proxy";
const LS_LAST_CH = "tesla-spelunkr.last-channel";
const LS_FAVS = "tesla-spelunkr.favorites";
const LS_CRT = "tesla-spelunkr.crt";
const LS_HUD = "tesla-spelunkr.hud";
const LS_ASPECT = "tesla-spelunkr.aspect";

function base64urlDecode(s: string): string | null {
  try {
    return decodeURIComponent(atob(s.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

function applyProxyHash(): void {
  const m = location.hash.match(/^#proxy=(.+)$/);
  if (!m) return;
  const decoded = base64urlDecode(m[1]);
  if (decoded && /^https?:\/\//i.test(decoded)) {
    localStorage.setItem(LS_PROXY, decoded.replace(/\/+$/, ""));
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
let viewMode: "guide" | "channel" | "watch" = "guide";
let lastNonWatchMode: "guide" | "channel" = "guide";
let osdTimer = 0;
let zapTimer = 0;

let crtEnabled = localStorage.getItem(LS_CRT) !== "0";
let hudEnabled = localStorage.getItem(LS_HUD) === "1";
let aspectMode: AspectMode = (localStorage.getItem(LS_ASPECT) as AspectMode | null) || "fit";
if (!["fit", "4:3", "fill"].includes(aspectMode)) aspectMode = "fit";

player.setCrtEnabled(crtEnabled);
player.setAspectMode(aspectMode);

// --- Formatting Helpers ---
function formatClock(ms = Date.now()): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatClockWithSeconds(ms = Date.now()): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

function formatRemaining(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const remS = s % 60;
  if (h > 0) return `${h}h ${m}m left`;
  if (m > 0) return `${m}m ${String(remS).padStart(2, "0")}s left`;
  return `${remS}s left`;
}

function dialText(ch: SpelunkrChannel): string {
  return ch.dial !== undefined ? String(ch.dial).padStart(2, "0") : "--";
}

function channelMonogram(ch: SpelunkrChannel): string {
  const words = ch.name
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return "TV";
}

function saveFavorites(): void {
  localStorage.setItem(LS_FAVS, JSON.stringify(Array.from(favorites)));
}

function visibleChannels(): SpelunkrChannel[] {
  if (activeCategory === "all") return channels;
  if (activeCategory === "favs") return channels.filter((c) => favorites.has(c.id));
  return channels.filter((c) => c.family === activeCategory);
}

// --- View Mode (Guide · Channel · Watch) & OSD ---
function setViewMode(mode: "guide" | "channel" | "watch"): void {
  viewMode = mode;
  if (mode !== "watch") lastNonWatchMode = mode;
  document.body.classList.toggle("mode-guide", mode === "guide");
  document.body.classList.toggle("mode-channel", mode === "channel");
  document.body.classList.toggle("mode-watch", mode === "watch");
  // Tesla ergonomics: align fullscreen video to top of screen so it sits higher in sightline
  // and keeps dark room at bottom for touch controls without covering the picture.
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
    if (mode === "channel") {
      renderChannelSchedule(true);
    }
  }
  syncControlButtons();
}

function showOsdTemporarily(): void {
  els.watchOsd.classList.add("visible");
  els.zapOsd.hidden = true;
  clearTimeout(osdTimer);
  osdTimer = window.setTimeout(() => {
    if (viewMode === "watch" && !player.paused) {
      els.watchOsd.classList.remove("visible");
    }
  }, 4500);
}

function flashZapBanner(ch: SpelunkrChannel): void {
  if (viewMode !== "watch" || els.watchOsd.classList.contains("visible")) return;
  els.zapNum.textContent = `CH ${dialText(ch)}`;
  els.zapName.textContent = ch.name;
  els.zapOsd.hidden = false;
  clearTimeout(zapTimer);
  zapTimer = window.setTimeout(() => {
    els.zapOsd.hidden = true;
  }, 2600);
}

player.onAudioStateChange(() => {
  syncControlButtons();
});

function syncControlButtons(): void {
  const needsUnlock = player.needsAudioUnlock;
  const muted = player.muted;

  if (needsUnlock) {
    els.btnMute.textContent = "🔇 SOUND OFF";
    els.btnMute.title = "Browser paused audio — tap to enable sound";
    els.osdMute.textContent = "🔇 TAP SOUND";
  } else if (muted) {
    els.btnMute.textContent = "🔇 MUTED";
    els.btnMute.title = "Unmute sound";
    els.osdMute.textContent = "🔇 MUTED";
  } else {
    els.btnMute.textContent = "🔊 SOUND";
    els.btnMute.title = "Mute sound";
    els.osdMute.textContent = "🔊 SOUND";
  }

  els.btnMute.classList.toggle("needs-unlock", needsUnlock);
  els.btnMute.classList.toggle("active", !needsUnlock && !muted);
  els.osdMute.classList.toggle("needs-unlock", needsUnlock);
  els.osdMute.classList.toggle("active", !needsUnlock && !muted);

  els.osdPlay.textContent = player.paused ? "▶ PLAY" : "PAUSE";

  els.btnCrt.classList.toggle("active", crtEnabled);
  els.osdCrt.classList.toggle("active", crtEnabled);
  els.setCrt.checked = crtEnabled;

  els.osdAspect.textContent = aspectMode.toUpperCase();
  for (const btn of els.setAspectGroup.querySelectorAll<HTMLButtonElement>(".seg-btn")) {
    btn.classList.toggle("active", btn.dataset.aspect === aspectMode);
  }
  els.osdHudBtn.classList.toggle("active", hudEnabled);
  els.osdHud.hidden = !hudEnabled;
  els.nowTelemetry.hidden = !hudEnabled;
  els.setHud.checked = hudEnabled;

  els.osdFullscreen.hidden = !document.fullscreenEnabled;
  if (document.fullscreenEnabled) {
    const isFs = !!document.fullscreenElement;
    els.osdFullscreen.textContent = isFs ? "✕ EXIT FULL" : "⛶ FULL";
    els.osdFullscreen.classList.toggle("active", isFs);
  }

  if (currentChannel) {
    const isFav = favorites.has(currentChannel.id);
    els.nowFav.textContent = isFav ? "★" : "☆";
    els.nowFav.classList.toggle("is-fav", isFav);
  }
}

let lastUpNextSig = "";

// --- Now Playing & Guide Rendering ---
function updateNowPlayingUi(ch: SpelunkrChannel, schedule: ChannelSchedule | null): void {
  const dial = dialText(ch);
  els.nowDial.textContent = dial;
  els.nowDial.style.setProperty("--ch-color", ch.color || "#2e67c9");
  els.nowChName.textContent = `${ch.emoji ? `${ch.emoji} ` : ""}${ch.name}`;
  els.nowChDesc.textContent = ch.description || "";

  els.chBarTitle.textContent = `CH ${dial} · ${ch.name}`;
  els.chBarCat.textContent = channelCategory(ch.family);
  els.chSchedHeading.textContent = `SCHEDULE · CH ${dial} ${ch.name}`;

  els.osdChannelPill.style.setProperty("--ch-color", ch.color || "#2e67c9");
  els.osdDial.textContent = dial;
  els.osdChName.textContent = ch.name;

  syncControlButtons();

  if (!schedule) {
    els.nowTitle.textContent = "Loading schedule…";
    els.nowYear.textContent = "";
    els.osdTitle.textContent = "Loading schedule…";
    els.nowRemaining.textContent = "";
    els.nowElapsed.textContent = "0:00";
    els.nowDuration.textContent = "0:00";
    els.nowProgressFill.style.width = "0%";
    els.osdProgressFill.style.width = "0%";
    els.nowNextInline.hidden = true;
    els.nowUpnextBlock.hidden = true;
    lastUpNextSig = "";
    return;
  }

  const now = Date.now();
  const airing = schedule.airing(now);
  const yearStr = airing.program?.year ? String(airing.program.year) : "";
  const fullTitle = `${airing.title}${yearStr ? ` (${yearStr})` : ""}`;

  const kindLabel =
    airing.kind === "video"
      ? "LIVE"
      : airing.kind === "advertisement"
        ? "COMMERCIAL"
        : airing.kind === "upNext"
          ? "UP NEXT"
          : "BREAK";

  const durSec = Math.max(1, (airing.endMs - airing.startMs) / 1000);
  const elapsedSec = Math.max(0, Math.min(durSec, (now - airing.startMs) / 1000));

  els.nowKindLabel.textContent = kindLabel;
  els.nowTitle.textContent = airing.title;
  els.nowYear.textContent = yearStr;
  els.nowRemaining.textContent = formatRemaining(airing.remaining);
  els.nowElapsed.textContent = formatRuntimeClock(elapsedSec);
  els.nowDuration.textContent = formatRuntimeClock(durSec);
  els.nowProgressFill.style.width = `${(airing.progress * 100).toFixed(1)}%`;

  els.osdTitle.textContent = fullTitle;
  els.osdMeta.textContent = `${kindLabel} · ${formatRemaining(airing.remaining)}`;
  els.osdProgressFill.style.width = `${(airing.progress * 100).toFixed(1)}%`;

  const upcoming = schedule.upcoming(now, 2);
  if (upcoming.length) {
    els.nowNextInline.hidden = false;
    els.nowNextText.textContent = `${formatClock(upcoming[0].startMs)} ${upcoming[0].title}`;

    const upSig = upcoming.map((u) => `${u.id}@${u.startMs}`).join("|");
    if (upSig !== lastUpNextSig) {
      lastUpNextSig = upSig;
      const frag = document.createDocumentFragment();
      for (const item of upcoming) {
        const li = document.createElement("li");
        li.className = "upnext-item";
        const t = document.createElement("span");
        t.className = "upnext-time";
        t.textContent = formatClock(item.startMs);
        const title = document.createElement("span");
        title.className = "upnext-title";
        title.textContent = item.title;
        li.append(t, title);
        frag.append(li);
      }
      els.nowUpnextList.replaceChildren(frag);
    }
    els.nowUpnextBlock.hidden = false;
  } else {
    els.nowNextInline.hidden = true;
    els.nowUpnextBlock.hidden = true;
  }
}

function updateBumpOverlay(airing: Airing, ch: SpelunkrChannel): void {
  if (airing.kind === "bump" || airing.kind === "upNext") {
    els.bumpOverlay.hidden = false;
    els.bumpBadge.textContent = airing.kind === "upNext" ? `UP NEXT · CH ${dialText(ch)}` : `STATION BREAK · ${ch.name}`;
    els.bumpText.textContent = airing.currentSlide || airing.slides[0] || ch.name;
    els.bumpSub.textContent = airing.audio?.title
      ? `♪ ${airing.audio.title}${airing.audio.artist ? ` — ${airing.audio.artist}` : ""}`
      : `SPELUNKR.TV · ${formatRemaining(airing.remaining)}`;
  } else {
    els.bumpOverlay.hidden = true;
  }
}

let lastChannelSchedSig = "";

function renderChannelSchedule(force = false): void {
  if (!currentChannel) {
    els.channelScheduleList.replaceChildren();
    lastChannelSchedSig = "";
    return;
  }
  const sched = currentSchedule ?? schedules.get(currentChannel.id) ?? null;
  const now = Date.now();
  const bucket = Math.floor(now / 20_000);
  const sig = `${currentChannel.id}|${sched ? "1" : "0"}|${bucket}`;
  if (!force && sig === lastChannelSchedSig) return;
  lastChannelSchedSig = sig;

  if (!sched) {
    const li = document.createElement("li");
    li.className = "ch-sched-row";
    li.textContent = "Loading channel schedule…";
    els.channelScheduleList.replaceChildren(li);
    return;
  }

  const live = sched.airing(now);
  const upcoming = sched.upcoming(now, 12);
  const rows: Array<{ airing: Airing; isLive: boolean }> = [
    { airing: live, isLive: true },
    ...upcoming.map((a) => ({ airing: a, isLive: false })),
  ];

  const frag = document.createDocumentFragment();
  for (const { airing, isLive } of rows) {
    const li = document.createElement("li");
    li.className = "ch-sched-row" + (isLive ? " is-live" : "");

    const timeCell = document.createElement("div");
    timeCell.className = "ch-sched-time";
    if (isLive) {
      const badge = document.createElement("span");
      badge.className = "ch-sched-live-badge";
      badge.textContent = "NOW";
      timeCell.append(badge);
    }
    const timeText = document.createElement("span");
    timeText.textContent = formatClock(airing.startMs);
    timeCell.append(timeText);

    const mainCell = document.createElement("div");
    mainCell.className = "ch-sched-main";
    const titleSpan = document.createElement("span");
    titleSpan.className = "ch-sched-title";
    titleSpan.textContent = airing.title;
    mainCell.append(titleSpan);
    if (airing.program?.year) {
      const yearSpan = document.createElement("span");
      yearSpan.className = "ch-sched-year";
      yearSpan.textContent = String(airing.program.year);
      mainCell.append(yearSpan);
    }

    const metaCell = document.createElement("div");
    metaCell.className = "ch-sched-meta";
    if (isLive) {
      const rem = document.createElement("span");
      rem.className = "ch-sched-rem";
      rem.textContent = formatRemaining(airing.remaining);
      metaCell.append(rem);
    }
    const dur = document.createElement("span");
    dur.textContent = formatRuntimeClock(Math.max(1, (airing.endMs - airing.startMs) / 1000));
    metaCell.append(dur);

    li.append(timeCell, mainCell, metaCell);

    if (isLive) {
      const bar = document.createElement("div");
      bar.className = "ch-sched-live-bar";
      const fill = document.createElement("div");
      fill.className = "ch-sched-live-fill";
      fill.style.width = `${(airing.progress * 100).toFixed(1)}%`;
      bar.append(fill);
      li.append(bar);
    }

    frag.append(li);
  }

  els.channelScheduleList.replaceChildren(frag);
}

// --- Classic Cable EPG Timeline Engine (3-Hour Window in 6 × 30-Min Slots) ---
const TIMELINE_SLOT_MS = 30 * 60_000;
const TIMELINE_SLOTS = 6;
const TIMELINE_WINDOW_MS = TIMELINE_SLOT_MS * TIMELINE_SLOTS;
let timelineOffsetSlots = 0;
let lastRulerKey = "";

function formatRuntimeClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const remS = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(remS).padStart(2, "0")}`;
  return `${m}:${String(remS).padStart(2, "0")}`;
}

function getTimelineBounds(nowMs: number): { startMs: number; endMs: number; nowPct: number | null } {
  const baseStart = Math.floor(nowMs / TIMELINE_SLOT_MS) * TIMELINE_SLOT_MS;
  const startMs = baseStart + timelineOffsetSlots * TIMELINE_SLOT_MS;
  const endMs = startMs + TIMELINE_WINDOW_MS;
  const nowPct =
    nowMs >= startMs && nowMs <= endMs ? ((nowMs - startMs) / TIMELINE_WINDOW_MS) * 100 : null;
  return { startMs, endMs, nowPct };
}

function renderTimeRuler(startMs: number, nowPct: number | null): void {
  const rulerKey = `${startMs}|${nowPct !== null ? nowPct.toFixed(1) : "none"}|${timelineOffsetSlots}`;
  if (rulerKey === lastRulerKey) return;
  lastRulerKey = rulerKey;

  els.tlPrev.disabled = timelineOffsetSlots <= 0;
  els.tlNow.classList.toggle("is-shifted", timelineOffsetSlots > 0);

  const frag = document.createDocumentFragment();
  for (let i = 0; i < TIMELINE_SLOTS; i++) {
    const slot = document.createElement("div");
    slot.className = "ruler-slot";
    slot.textContent = formatClock(startMs + i * TIMELINE_SLOT_MS);
    frag.append(slot);
  }
  if (nowPct !== null) {
    const pip = document.createElement("div");
    pip.className = "ruler-now-pip";
    pip.style.left = `${nowPct.toFixed(2)}%`;
    frag.append(pip);
  }
  els.guideTimeRuler.replaceChildren(frag);
}

type GuideRowRefs = {
  li: HTMLLIElement;
  timeline: HTMLDivElement;
  blocksLayer: HTMLDivElement;
  nameClip: HTMLSpanElement;
  nameText: HTMLSpanElement;
  favDot: HTMLSpanElement;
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

function updateGuideRowContent(
  refs: GuideRowRefs,
  ch: SpelunkrChannel,
  now: number,
  startMs: number,
  endMs: number,
): void {
  const isActive = currentChannel?.id === ch.id;
  refs.li.classList.toggle("is-active", isActive);
  refs.favDot.hidden = !favorites.has(ch.id);

  const sched = schedules.get(ch.id);
  const minuteBucket = Math.floor(now / 20_000);
  const sig = `${startMs}|${sched ? "1" : "0"}|${minuteBucket}`;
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
    // Bridge short station breaks/commercials (<=3m) so consecutive shows butt cleanly like a cable grid
    const visualEndMs =
      nextItem && nextItem.startMs > item.endMs && nextItem.startMs - item.endMs <= 3 * 60_000
        ? nextItem.startMs
        : item.endMs;

    const clampedStart = Math.max(item.startMs, startMs);
    const clampedEnd = Math.min(visualEndMs, endMs);
    if (clampedEnd <= clampedStart) continue;

    const leftPct = ((clampedStart - startMs) / TIMELINE_WINDOW_MS) * 100;
    const widthPct = Math.max(1.0, ((clampedEnd - clampedStart) / TIMELINE_WINDOW_MS) * 100);
    const isLive = now >= item.startMs && now < visualEndMs;
    const contLeft = item.startMs < startMs;
    const contRight = item.endMs > endMs;
    const durSec = Math.max(1, (item.endMs - item.startMs) / 1000);
    const runtimeStr = formatRuntimeClock(durSec);

    const block = document.createElement("div");
    block.className =
      "tl-block" +
      (isLive ? " is-live" : "") +
      (contLeft ? " cont-left" : "") +
      (contRight ? " cont-right" : "");
    block.style.left = `${leftPct.toFixed(3)}%`;
    block.style.width = `${widthPct.toFixed(3)}%`;
    block.title = `${item.title}${item.program?.year ? ` (${item.program.year})` : ""} · ${formatClock(item.startMs)} – ${formatClock(item.endMs)} (${runtimeStr})`;

    const titleRow = document.createElement("div");
    titleRow.className = "tl-title-row";
    if (contLeft) {
      const lArr = document.createElement("span");
      lArr.className = "tl-cont-left";
      lArr.textContent = "◂";
      titleRow.append(lArr);
    }
    if (widthPct >= 4.5) {
      const titleSpan = document.createElement("span");
      titleSpan.className = "tl-title";
      titleSpan.textContent = item.title;
      titleRow.append(titleSpan);
      if (item.program?.year && widthPct >= 14) {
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

    if (widthPct >= 7) {
      const meta = document.createElement("div");
      meta.className = "tl-meta";
      meta.textContent = runtimeStr;
      block.append(meta);
    }

    if (isLive) {
      const prog = document.createElement("div");
      prog.className = "tl-live-bar";
      const fill = document.createElement("div");
      fill.className = "tl-live-fill";
      const pct = Math.max(0, Math.min(100, ((now - item.startMs) / Math.max(1, item.endMs - item.startMs)) * 100));
      fill.style.width = `${pct.toFixed(1)}%`;
      prog.append(fill);
      block.append(prog);
    }

    frag.append(block);
  }

  refs.blocksLayer.replaceChildren(frag);
}

function renderGuideList(scrollActiveIntoView = false): void {
  const list = visibleChannels();
  const now = Date.now();
  const { startMs, endMs, nowPct } = getTimelineBounds(now);
  renderTimeRuler(startMs, nowPct);
  els.guideChCount.textContent = list.length ? `${list.length} CH` : "";

  if (!list.length) {
    els.guideStatus.hidden = false;
    els.guideStatus.textContent =
      activeCategory === "favs"
        ? "No favorite channels yet — tap ★ in the top panel to pin a channel here."
        : "No channels in this category.";
    els.guideList.replaceChildren();
    guideRowCache.clear();
    renderedChannelOrderKey = "";
    return;
  }

  els.guideStatus.hidden = true;
  const orderKey = list.map((c) => c.id).join(",");

  // Fast in-place update when channel list hasn't changed (prevents dropped taps & scroll jank during hydration)
  if (orderKey === renderedChannelOrderKey && guideRowCache.size === list.length) {
    for (const ch of list) {
      const refs = guideRowCache.get(ch.id);
      if (refs) updateGuideRowContent(refs, ch, now, startMs, endMs);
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

    // Channel cell: classic yellow dial + colored icon + channel name + subtle category
    const chCell = document.createElement("div");
    chCell.className = "row-ch";
    const dial = document.createElement("span");
    dial.className = "row-dial";
    dial.textContent = dialText(ch);
    const icon = document.createElement("span");
    icon.className = "row-icon" + (ch.emoji ? "" : " is-monogram");
    icon.style.setProperty("--ch-color", ch.color || "#455a64");
    icon.textContent = ch.emoji || channelMonogram(ch);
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
    const favDot = document.createElement("span");
    favDot.className = "row-fav-dot";
    favDot.textContent = "★";
    favDot.hidden = !favorites.has(ch.id);
    chNameRow.append(nameClip, favDot);
    const chCat = document.createElement("span");
    chCat.className = "row-ch-cat";
    chCat.textContent = channelCategory(ch.family);
    chMeta.append(chNameRow, chCat);
    chCell.append(dial, icon, chMeta);

    // Proportional EPG timeline track
    const timeline = document.createElement("div");
    timeline.className = "row-timeline";
    const blocksLayer = document.createElement("div");
    blocksLayer.className = "tl-blocks-layer";
    timeline.append(blocksLayer);

    li.append(chCell, timeline);
    li.addEventListener("click", () => {
      if (currentChannel?.id === ch.id) {
        setViewMode("watch");
      } else {
        void tuneChannel(ch);
      }
    });

    const refs: GuideRowRefs = { li, timeline, blocksLayer, nameClip, nameText, favDot, lastBlocksSig: "" };
    updateGuideRowContent(refs, ch, now, startMs, endMs);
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

function toggleFavorite(channelId: string): void {
  if (favorites.has(channelId)) favorites.delete(channelId);
  else favorites.add(channelId);
  saveFavorites();
  syncControlButtons();
  renderGuideList();
  refreshChannelMarquees();
}

// --- Channel Tuning & Live Schedule Synchronization ---
async function playCurrentAiring(ch: SpelunkrChannel, schedule: ChannelSchedule, gen: number): Promise<void> {
  const airing = schedule.airing(Date.now());
  activeAiringId = airing.id;
  updateNowPlayingUi(ch, schedule);
  updateBumpOverlay(airing, ch);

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

  // Video or Archive Commercial
  if (airing.audio) {
    void bumpAudio.play(airing.audio.id, airing.audio.url, airing.audio.offset, airing.audio.volume);
  } else {
    bumpAudio.stop();
  }

  if (!airing.mediaIdentifier || !airing.mediaFile) {
    els.tuneOverlay.hidden = false;
    els.tuneChannel.textContent = `CH ${dialText(ch)} · ${ch.name}`;
    els.tuneMsg.textContent = "This scheduled tape has no MP4 file — waiting for next program…";
    return;
  }

  const url = client.mediaUrl(airing.mediaIdentifier, airing.mediaFile);
  els.tuneOverlay.hidden = false;
  els.tuneChannel.textContent = `CH ${dialText(ch)} · ${ch.name}`;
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
          els.tuneOverlay.hidden = true;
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
    els.tuneChannel.textContent = `CH ${dialText(ch)} · ${ch.name}`;
    els.tuneMsg.textContent = `Playback error: ${msg}`;
    els.nowTelemetry.textContent = `Error: ${msg}`;
  }
}

async function tuneChannel(ch: SpelunkrChannel, showZap = false): Promise<void> {
  // Synchronously unlock Web Audio inside user activation before any async network awaits
  player.unlockAudio();
  bumpAudio.unlock();

  const gen = ++tuneGeneration;
  currentChannel = ch;
  currentSchedule = null;
  activeAiringId = null;
  localStorage.setItem(LS_LAST_CH, ch.id);

  player.stop();
  bumpAudio.stop();
  els.bumpOverlay.hidden = true;
  els.tuneOverlay.hidden = false;
  els.tuneChannel.textContent = `CH ${dialText(ch)} · ${ch.name}`;
  els.tuneMsg.textContent = "Loading broadcast schedule…";

  if (showZap) flashZapBanner(ch);
  updateNowPlayingUi(ch, null);
  renderGuideList(showZap);
  if (viewMode === "channel") renderChannelSchedule(true);

  try {
    const schedule = await client.loadSchedule(ch);
    if (gen !== tuneGeneration) return;
    schedules.set(ch.id, schedule);
    currentSchedule = schedule;
    renderGuideList();
    if (viewMode === "channel") renderChannelSchedule(true);
    await playCurrentAiring(ch, schedule, gen);
  } catch (err) {
    if (gen !== tuneGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    els.tuneOverlay.hidden = false;
    els.tuneMsg.textContent = msg;
    els.nowTelemetry.textContent = msg;
  }
}

function surfChannel(delta: number): void {
  const list = visibleChannels().length ? visibleChannels() : channels;
  if (!list.length) return;
  const idx = currentChannel ? list.findIndex((c) => c.id === currentChannel!.id) : -1;
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  void tuneChannel(list[nextIdx], true);
}

// Background schedule hydrator so the entire 39-channel Prevue Guide shows real live titles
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
        // Ignore individual manifest failures so the rest of the guide still loads
      }
      renderGuideList();
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
}

// --- Live 1-Second Broadcast Clock Tick ---
setInterval(() => {
  const now = Date.now();
  els.liveClock.textContent = formatClockWithSeconds(now);
  els.osdClock.textContent = formatClock(now);

  if (currentChannel && currentSchedule) {
    const airing = currentSchedule.airing(now);
    updateNowPlayingUi(currentChannel, currentSchedule);
    updateBumpOverlay(airing, currentChannel);

    // Seamlessly transition when a bump/upNext card finishes or a new airing begins
    if (activeAiringId && airing.id !== activeAiringId) {
      void playCurrentAiring(currentChannel, currentSchedule, tuneGeneration);
      if (viewMode === "channel") renderChannelSchedule(true);
    } else if ((airing.kind === "bump" || airing.kind === "upNext") && airing.audio) {
      void bumpAudio.play(airing.audio.id, airing.audio.url, airing.audio.offset, airing.audio.volume);
    }
  }
}, 1000);

// Refresh guide & channel schedule progress bars every 20 seconds
setInterval(() => {
  if (viewMode === "guide" && channels.length) renderGuideList();
  else if (viewMode === "channel") renderChannelSchedule();
}, 20_000);

// --- Global User-Gesture Audio Unlock ---
// Browsers block Web Audio on initial page load until a tap/click/keypress.
// Unlock our shared AudioContext synchronously on the very first interaction anywhere,
// and remember the timestamp so clicking the glowing SOUND OFF button enables sound
// rather than immediately toggling it to muted on the following click event.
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

els.categoryTabs.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".cat-btn");
  if (!btn) return;
  activeCategory = btn.dataset.cat || "all";
  for (const el of els.categoryTabs.querySelectorAll(".cat-btn")) {
    el.classList.toggle("active", el === btn);
  }
  renderGuideList(true);
});

els.tvShell.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button")) return;
  if (viewMode !== "watch") {
    setViewMode("watch");
  } else {
    if (els.watchOsd.classList.contains("visible")) {
      els.watchOsd.classList.remove("visible");
      clearTimeout(osdTimer);
    } else {
      showOsdTemporarily();
    }
  }
});

// Reveal Watch Mode OSD gently on desktop mouse movement so exit & controls are always discoverable
let lastMouseOsdAt = 0;
els.tvShell.addEventListener("pointermove", (e) => {
  if (viewMode !== "watch" || e.pointerType !== "mouse") return;
  const now = performance.now();
  if (now - lastMouseOsdAt < 400) return;
  lastMouseOsdAt = now;
  showOsdTemporarily();
});

els.previewExpandHint.addEventListener("click", (e) => {
  e.stopPropagation();
  setViewMode("watch");
});
els.btnWatchFull.addEventListener("click", () => setViewMode("watch"));
els.btnViewChannel.addEventListener("click", () => setViewMode("channel"));
els.btnChannelBackGuide.addEventListener("click", () => setViewMode("guide"));
els.osdGuide.addEventListener("click", (e) => {
  e.stopPropagation();
  setViewMode("guide");
});
els.osdChannel.addEventListener("click", (e) => {
  e.stopPropagation();
  setViewMode("channel");
});

els.btnChDown.addEventListener("click", () => surfChannel(-1));
els.btnChUp.addEventListener("click", () => surfChannel(1));
els.osdChDown.addEventListener("click", () => {
  surfChannel(-1);
  showOsdTemporarily();
});
els.osdChUp.addEventListener("click", () => {
  surfChannel(1);
  showOsdTemporarily();
});

els.nowFav.addEventListener("click", () => {
  if (currentChannel) toggleFavorite(currentChannel.id);
});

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
els.btnMute.addEventListener("click", toggleMute);
els.osdMute.addEventListener("click", () => {
  toggleMute();
  showOsdTemporarily();
});

els.osdPlay.addEventListener("click", () => {
  player.toggle();
  syncControlButtons();
  showOsdTemporarily();
});

const toggleCrt = () => {
  crtEnabled = !crtEnabled;
  localStorage.setItem(LS_CRT, crtEnabled ? "1" : "0");
  player.setCrtEnabled(crtEnabled);
  syncControlButtons();
};
els.btnCrt.addEventListener("click", toggleCrt);
els.osdCrt.addEventListener("click", () => {
  toggleCrt();
  showOsdTemporarily();
});

els.osdAspect.addEventListener("click", () => {
  const order: AspectMode[] = ["fit", "4:3", "fill"];
  aspectMode = order[(order.indexOf(aspectMode) + 1) % order.length];
  localStorage.setItem(LS_ASPECT, aspectMode);
  player.setAspectMode(aspectMode);
  syncControlButtons();
  showOsdTemporarily();
});

els.osdHudBtn.addEventListener("click", () => {
  hudEnabled = !hudEnabled;
  localStorage.setItem(LS_HUD, hudEnabled ? "1" : "0");
  syncControlButtons();
  showOsdTemporarily();
});

els.osdFullscreen.addEventListener("click", () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => {});
  showOsdTemporarily();
});

document.addEventListener("fullscreenchange", () => {
  syncControlButtons();
});

// Keyboard shortcuts (handy for desktop testing & steering/bluetooth remotes)
window.addEventListener("keydown", (e) => {
  if (!els.settingsSheet.hidden) {
    if (e.key === "Escape") closeSettings();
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
    if (viewMode === "watch") setViewMode(lastNonWatchMode);
    else if (viewMode === "channel") setViewMode("guide");
  } else if (e.key === "g" || e.key === "G") {
    setViewMode(viewMode === "guide" ? "watch" : "guide");
  } else if (e.key === "c" || e.key === "C") {
    setViewMode(viewMode === "channel" ? "guide" : "channel");
  } else if (e.key === " ") {
    e.preventDefault();
    player.toggle();
    syncControlButtons();
  }
});

// --- Settings Sheet ---
function openSettings(): void {
  syncControlButtons();
  els.settingsSheet.hidden = false;
}

function closeSettings(): void {
  els.settingsSheet.hidden = true;
}

els.settingsBtn.addEventListener("click", openSettings);
els.btnSettingsClose.addEventListener("click", closeSettings);
els.settingsSheet.addEventListener("click", (e) => {
  if (e.target === els.settingsSheet) closeSettings();
});

els.setAspectGroup.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
  const mode = btn?.dataset.aspect as AspectMode | undefined;
  if (!mode || !["fit", "4:3", "fill"].includes(mode)) return;
  aspectMode = mode;
  localStorage.setItem(LS_ASPECT, aspectMode);
  player.setAspectMode(aspectMode);
  syncControlButtons();
});

els.setCrt.addEventListener("change", () => {
  crtEnabled = els.setCrt.checked;
  localStorage.setItem(LS_CRT, crtEnabled ? "1" : "0");
  player.setCrtEnabled(crtEnabled);
  syncControlButtons();
});

els.setHud.addEventListener("change", () => {
  hudEnabled = els.setHud.checked;
  localStorage.setItem(LS_HUD, hudEnabled ? "1" : "0");
  syncControlButtons();
});

// --- Initial Bootstrap ---
async function bootstrap(): Promise<void> {
  els.liveClock.textContent = formatClockWithSeconds();
  els.osdClock.textContent = formatClock();
  syncControlButtons();

  els.guideStatus.hidden = false;
  els.guideStatus.textContent = "Loading Spelunkr broadcast lineup…";

  try {
    const catalog = await client.loadCatalog();
    channels = catalog.channels;
    renderGuideList();

    const lastId = localStorage.getItem(LS_LAST_CH);
    const initial = channels.find((c) => c.id === lastId) ?? channels[0];
    if (initial) {
      void tuneChannel(initial);
    }

    // Hydrate the rest of the guide in the background
    void hydrateGuideSchedules(channels);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    els.guideStatus.hidden = false;
    els.guideStatus.textContent = `Could not load Spelunkr lineup: ${msg}`;
    els.tuneOverlay.hidden = false;
    els.tuneChannel.textContent = "SIGNAL LOST";
    els.tuneMsg.textContent = msg;
  }
}

void bootstrap();
