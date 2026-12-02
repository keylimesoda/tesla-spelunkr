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
  osdPlay: $<HTMLButtonElement>("#osd-play"),
  osdMute: $<HTMLButtonElement>("#osd-mute"),
  osdCrt: $<HTMLButtonElement>("#osd-crt"),
  osdAspect: $<HTMLButtonElement>("#osd-aspect"),
  osdHudBtn: $<HTMLButtonElement>("#osd-hud-btn"),
  osdFullscreen: $<HTMLButtonElement>("#osd-fullscreen"),
  soundUnlockPill: $<HTMLButtonElement>("#sound-unlock-pill"),
  previewExpandHint: $<HTMLButtonElement>("#preview-expand-hint"),
  nowDial: $<HTMLElement>("#now-dial"),
  nowChName: $<HTMLElement>("#now-ch-name"),
  nowChDesc: $<HTMLElement>("#now-ch-desc"),
  nowFav: $<HTMLButtonElement>("#now-fav"),
  nowKindLabel: $<HTMLElement>("#now-kind-label"),
  nowRemaining: $<HTMLElement>("#now-remaining"),
  nowTitle: $<HTMLElement>("#now-title"),
  nowProgressFill: $<HTMLElement>("#now-progress-fill"),
  nowTelemetry: $<HTMLElement>("#now-telemetry"),
  upcomingList: $<HTMLUListElement>("#upcoming-list"),
  btnWatchFull: $<HTMLButtonElement>("#btn-watch-full"),
  btnChDown: $<HTMLButtonElement>("#btn-ch-down"),
  btnChUp: $<HTMLButtonElement>("#btn-ch-up"),
  btnMute: $<HTMLButtonElement>("#btn-mute"),
  btnCrt: $<HTMLButtonElement>("#btn-crt"),
  guideStatus: $<HTMLElement>("#guide-status"),
  guideList: $<HTMLOListElement>("#guide-list"),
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
let viewMode: "guide" | "watch" = "guide";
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
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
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

function saveFavorites(): void {
  localStorage.setItem(LS_FAVS, JSON.stringify(Array.from(favorites)));
}

function visibleChannels(): SpelunkrChannel[] {
  if (activeCategory === "all") return channels;
  if (activeCategory === "favs") return channels.filter((c) => favorites.has(c.id));
  return channels.filter((c) => c.family === activeCategory);
}

// --- View Mode & OSD ---
function setViewMode(mode: "guide" | "watch"): void {
  viewMode = mode;
  document.body.classList.toggle("mode-guide", mode === "guide");
  document.body.classList.toggle("mode-watch", mode === "watch");
  if (mode === "watch") {
    showOsdTemporarily();
  } else {
    clearTimeout(osdTimer);
  }
}

function showOsdTemporarily(): void {
  els.watchOsd.classList.add("visible");
  clearTimeout(osdTimer);
  osdTimer = window.setTimeout(() => {
    if (viewMode === "watch" && !player.paused) {
      els.watchOsd.classList.remove("visible");
    }
  }, 4500);
}

function flashZapBanner(ch: SpelunkrChannel): void {
  if (viewMode !== "watch") return;
  els.zapNum.textContent = `CH ${dialText(ch)}`;
  els.zapName.textContent = ch.name;
  els.zapOsd.hidden = false;
  clearTimeout(zapTimer);
  zapTimer = window.setTimeout(() => {
    els.zapOsd.hidden = true;
  }, 2600);
}

function syncSoundUnlockBadge(): void {
  els.soundUnlockPill.hidden = !player.isAudioSuspended || player.muted;
}

player.onAudioStateChange(() => {
  syncSoundUnlockBadge();
});

function syncControlButtons(): void {
  const muted = player.muted;
  els.btnMute.textContent = muted ? "MUTED" : "SOUND";
  els.btnMute.classList.toggle("active", !muted);
  els.osdMute.textContent = muted ? "MUTED" : "SOUND ON";
  els.osdMute.classList.toggle("active", !muted);

  els.osdPlay.textContent = player.paused ? "PLAY" : "PAUSE";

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

  if (currentChannel) {
    const isFav = favorites.has(currentChannel.id);
    els.nowFav.textContent = isFav ? "★" : "☆";
    els.nowFav.classList.toggle("is-fav", isFav);
  }
  syncSoundUnlockBadge();
}

// --- Now Playing & Guide Rendering ---
function updateNowPlayingUi(ch: SpelunkrChannel, schedule: ChannelSchedule | null): void {
  const dial = dialText(ch);
  els.nowDial.textContent = dial;
  els.nowDial.style.setProperty("--ch-color", ch.color || "#ff6f00");
  els.nowChName.textContent = `${ch.emoji ? `${ch.emoji} ` : ""}${ch.name}`;
  els.nowChDesc.textContent = ch.description;

  els.osdChannelPill.style.setProperty("--ch-color", ch.color || "#ff6f00");
  els.osdDial.textContent = dial;
  els.osdChName.textContent = ch.name;

  syncControlButtons();

  if (!schedule) {
    els.nowTitle.textContent = "Loading schedule…";
    els.osdTitle.textContent = "Loading schedule…";
    els.nowRemaining.textContent = "";
    els.nowProgressFill.style.width = "0%";
    els.osdProgressFill.style.width = "0%";
    els.upcomingList.replaceChildren();
    return;
  }

  const now = Date.now();
  const airing = schedule.airing(now);
  const yearSuffix = airing.program?.year ? ` (${airing.program.year})` : "";
  const fullTitle = `${airing.title}${yearSuffix}`;

  const kindLabel =
    airing.kind === "video"
      ? "ON AIR NOW"
      : airing.kind === "advertisement"
        ? "ARCHIVE COMMERCIAL"
        : airing.kind === "upNext"
          ? "UP NEXT"
          : "STATION BREAK";

  els.nowKindLabel.textContent = kindLabel;
  els.nowTitle.textContent = fullTitle;
  els.nowRemaining.textContent = formatRemaining(airing.remaining);
  els.nowProgressFill.style.width = `${(airing.progress * 100).toFixed(1)}%`;

  els.osdTitle.textContent = fullTitle;
  els.osdMeta.textContent = `${kindLabel} · ${formatRemaining(airing.remaining)}`;
  els.osdProgressFill.style.width = `${(airing.progress * 100).toFixed(1)}%`;

  const upcoming = schedule.upcoming(now, 2);
  const frag = document.createDocumentFragment();
  for (const up of upcoming) {
    const li = document.createElement("li");
    const timeSpan = document.createElement("span");
    timeSpan.className = "up-time";
    timeSpan.textContent = formatClock(up.startMs);
    li.append(timeSpan, document.createTextNode(up.title));
    frag.append(li);
  }
  els.upcomingList.replaceChildren(frag);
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

function renderGuideList(): void {
  const list = visibleChannels();
  const frag = document.createDocumentFragment();
  const now = Date.now();

  if (!list.length) {
    els.guideStatus.hidden = false;
    els.guideStatus.textContent =
      activeCategory === "favs"
        ? "No favorite channels yet — tap ★ on any channel to pin it here."
        : "No channels in this category.";
    els.guideList.replaceChildren();
    return;
  }

  els.guideStatus.hidden = true;

  for (const ch of list) {
    const li = document.createElement("li");
    li.className = "guide-row" + (currentChannel?.id === ch.id ? " is-active" : "");
    li.dataset.id = ch.id;

    const sched = schedules.get(ch.id);
    const airing = sched ? sched.airing(now) : null;
    const up = sched ? sched.upcoming(now, 1)[0] : null;

    // Channel cell
    const chCell = document.createElement("div");
    chCell.className = "row-ch";
    const dial = document.createElement("span");
    dial.className = "row-dial";
    dial.style.setProperty("--ch-color", ch.color || "#455a64");
    dial.textContent = dialText(ch);
    const chMeta = document.createElement("div");
    chMeta.className = "row-ch-meta";
    const chName = document.createElement("span");
    chName.className = "row-ch-name";
    chName.textContent = ch.name;
    const chCat = document.createElement("span");
    chCat.className = "row-ch-cat";
    chCat.textContent = channelCategory(ch.family);
    chMeta.append(chName, chCat);
    chCell.append(dial, chMeta);

    // On Now + inline Up Next cell
    const nowCell = document.createElement("div");
    nowCell.className = "row-now";
    const nowTitle = document.createElement("span");
    nowTitle.className = "row-prog-title";
    nowTitle.textContent = airing ? airing.title : "Loading schedule…";
    const nowSub = document.createElement("div");
    nowSub.className = "row-prog-sub";
    if (airing) {
      const bar = document.createElement("div");
      bar.className = "row-bar";
      const fill = document.createElement("div");
      fill.className = "row-bar-fill";
      fill.style.width = `${(airing.progress * 100).toFixed(0)}%`;
      bar.append(fill);
      const rem = document.createElement("span");
      rem.className = "row-rem";
      rem.textContent = formatRemaining(airing.remaining);
      nowSub.append(bar, rem);
    }
    if (up) {
      const nextInline = document.createElement("span");
      nextInline.className = "row-next-inline";
      const nextTime = document.createElement("span");
      nextTime.className = "row-next-time";
      nextTime.textContent = `· ${formatClock(up.startMs)}`;
      nextInline.append(nextTime, document.createTextNode(up.title));
      nowSub.append(nextInline);
    }
    nowCell.append(nowTitle, nowSub);

    // Favorite button cell
    const favCell = document.createElement("div");
    favCell.className = "row-fav-cell";
    const favBtn = document.createElement("button");
    const isFav = favorites.has(ch.id);
    favBtn.className = "fav-star" + (isFav ? " is-fav" : "");
    favBtn.textContent = isFav ? "★" : "☆";
    favBtn.setAttribute("aria-label", `Favorite ${ch.name}`);
    favBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(ch.id);
    });
    favCell.append(favBtn);

    li.append(chCell, nowCell, favCell);
    li.addEventListener("click", () => {
      if (currentChannel?.id === ch.id) {
        setViewMode("watch");
      } else {
        void tuneChannel(ch);
      }
    });

    frag.append(li);
  }

  els.guideList.replaceChildren(frag);
}

function toggleFavorite(channelId: string): void {
  if (favorites.has(channelId)) favorites.delete(channelId);
  else favorites.add(channelId);
  saveFavorites();
  syncControlButtons();
  renderGuideList();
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
  renderGuideList();

  try {
    const schedule = await client.loadSchedule(ch);
    if (gen !== tuneGeneration) return;
    schedules.set(ch.id, schedule);
    currentSchedule = schedule;
    renderGuideList();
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
  const clockStr = formatClock(now);
  els.liveClock.textContent = clockStr;
  els.osdClock.textContent = clockStr;

  if (currentChannel && currentSchedule) {
    const airing = currentSchedule.airing(now);
    updateNowPlayingUi(currentChannel, currentSchedule);
    updateBumpOverlay(airing, currentChannel);

    // Seamlessly transition when a bump/upNext card finishes or a new airing begins
    if (activeAiringId && airing.id !== activeAiringId) {
      void playCurrentAiring(currentChannel, currentSchedule, tuneGeneration);
    } else if ((airing.kind === "bump" || airing.kind === "upNext") && airing.audio) {
      void bumpAudio.play(airing.audio.id, airing.audio.url, airing.audio.offset, airing.audio.volume);
    }
  }
}, 1000);

// Refresh guide progress bars every 20 seconds while in Guide Mode
setInterval(() => {
  if (viewMode === "guide" && channels.length) renderGuideList();
}, 20_000);

// --- Global User-Gesture Audio Unlock ---
// Browsers block Web Audio on initial page load until a tap/click/keypress.
// Unlock our shared AudioContext synchronously on the very first interaction anywhere.
const unlockOnGesture = () => {
  player.unlockAudio();
  bumpAudio.unlock();
  syncSoundUnlockBadge();
};
window.addEventListener("pointerdown", unlockOnGesture, { capture: true, passive: true });
window.addEventListener("keydown", unlockOnGesture, { capture: true, passive: true });

// --- Event Wiring ---
els.soundUnlockPill.addEventListener("click", (e) => {
  e.stopPropagation();
  player.setMuted(false);
  bumpAudio.setMuted(false);
  player.unlockAudio();
  bumpAudio.unlock();
  syncControlButtons();
});

els.categoryTabs.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".cat-btn");
  if (!btn) return;
  activeCategory = btn.dataset.cat || "all";
  for (const el of els.categoryTabs.querySelectorAll(".cat-btn")) {
    el.classList.toggle("active", el === btn);
  }
  renderGuideList();
});

els.tvShell.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button")) return;
  if (viewMode === "guide") {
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

els.previewExpandHint.addEventListener("click", () => setViewMode("watch"));
els.btnWatchFull.addEventListener("click", () => setViewMode("watch"));
els.osdGuide.addEventListener("click", () => setViewMode("guide"));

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

// Keyboard shortcuts (handy for desktop testing & steering/bluetooth remotes)
window.addEventListener("keydown", (e) => {
  if (!els.settingsSheet.hidden) return;
  if (e.key === "ArrowUp" || e.key === "PageUp") {
    e.preventDefault();
    surfChannel(-1);
  } else if (e.key === "ArrowDown" || e.key === "PageDown") {
    e.preventDefault();
    surfChannel(1);
  } else if (e.key === "m" || e.key === "M") {
    toggleMute();
  } else if (e.key === "g" || e.key === "G" || e.key === "Escape") {
    setViewMode(viewMode === "watch" ? "guide" : "watch");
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
  els.liveClock.textContent = formatClock();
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
