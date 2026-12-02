// Faithful TypeScript port of the Spelunkr.tv Engine 5 synchronized broadcast schedule.
// Schedules come from spelunkr.tv/broadcast; video streams from the Internet Archive.

export type SchedulePointer = {
  v: number;
  manifest: string;
  details?: string;
  epochMs: number;
  effectiveAtMs: number;
  startIndex?: number;
};

export type SpelunkrChannel = {
  id: string;
  name: string;
  description: string;
  color: string;
  emoji?: string;
  family?: string;
  dial?: number;
  comingSoon?: boolean;
  debugOnly?: boolean;
  audioOverlay?: boolean;
  versions: SchedulePointer[];
};

export type Program = {
  id: string;
  title: string;
  duration: number;
  year?: string;
  mp4?: string;
  file?: string;
  moov?: number;
  inS?: number;
  outS?: number;
  offAir?: boolean;
  mature?: boolean;
};

export type BumpSlide = {
  text: string;
  track?: string;
  trackAt?: number;
};

export type Bump = {
  id: string;
  slides: BumpSlide[];
  active?: boolean;
  date_range?: [string, string];
};

export type AudioTrack = {
  id?: string;
  file?: string;
  filename?: string;
  title?: string;
  artist?: string;
  license?: string;
  duration?: number;
};

export type Sting = {
  lengthMs: number;
  startMs?: number;
  track?: string;
  title?: string;
  artist?: string;
  license?: string;
};

export type BroadcastBlock = {
  lengthMs: number;
  cardMs: number;
  stings?: Sting[];
};

export type Advertisement = {
  id: string;
  tape: string;
  file: string;
  inMs?: number;
  lengthMs: number;
  year?: string;
  anywhere?: boolean;
  gainDb?: number;
};

export type AdvertisementPool = {
  slices: Advertisement[];
  start?: number;
  gapMs?: number;
  decades?: number;
};

export type ChannelManifest = {
  engine: number;
  channel: string;
  version?: number;
  items: Program[];
  bumps?: Bump[];
  platform?: string;
  block?: BroadcastBlock;
  ads?: AdvertisementPool;
  audio?: AudioTrack[];
  audioPools?: Record<string, AudioTrack[]>;
  audioOverlay?: boolean;
};

export type PlatformManifest = {
  bumps: Bump[];
  audio?: AudioTrack[];
};

export type LineupPayload = {
  engine: number;
  generatedAt?: string;
  audioBase?: string;
  channels: SpelunkrChannel[];
};

export type AudioPlayback = {
  id: string;
  url: string;
  offset: number;
  volume: number;
  title: string;
  artist: string;
  license?: string;
};

export type AiringKind = "video" | "bump" | "upNext" | "advertisement";

export type Airing = {
  id: string;
  kind: AiringKind;
  program?: Program;
  advertisement?: Advertisement;
  title: string;
  startMs: number;
  endMs: number;
  offset: number;
  mediaOffset: number;
  slides: string[];
  mediaIdentifier?: string;
  mediaFile?: string;
  moovHint?: number;
  advertisementGainDb?: number;
  audio?: AudioPlayback;
  currentSlide?: string;
  remaining: number;
  progress: number;
};

export function channelCategory(family?: string): string {
  switch (family) {
    case "rewind":
      return "Rewind";
    case "tv-series":
      return "TV Series";
    case "film":
      return "Movies";
    case "educational":
      return "Educational";
    case "archive":
      return "The Archive";
    default:
      return "Other";
  }
}

export function encodeArchiveComponent(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

// --- Deterministic Mulberry32 PRNG matching Spelunkr.tv ---
class BroadcastRandom {
  private state: number;

  constructor(seed: string) {
    this.state = BroadcastRandom.hash(seed);
  }

  static hash(value: string): number {
    let h = 0;
    for (let i = 0; i < value.length; i++) {
      h = (Math.imul(h, 31) + value.charCodeAt(i)) >>> 0;
    }
    return h;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  index(count: number): number {
    return Math.floor(this.next() * count);
  }
}

// --- Station Break Bump Deck ---
class BumpDeck {
  order: Bump[] = [];
  position = 0;
  seasonalKey: string | null = null;
  recent: Bump[] = [];
  rounds = 0;

  clone(): BumpDeck {
    const copy = new BumpDeck();
    copy.order = [...this.order];
    copy.position = this.position;
    copy.seasonalKey = this.seasonalKey;
    copy.recent = [...this.recent];
    copy.rounds = this.rounds;
    return copy;
  }

  take(bumps: Bump[], channel: string, seed: string, timeMs: number): Bump | null {
    const eligible = BumpDeck.eligible(bumps, timeMs);
    if (!eligible.length) return null;
    const key = bumps
      .filter((b) => b.active !== false && b.date_range && BumpDeck.inSeason(b, timeMs))
      .map((b) => b.id)
      .join("|");
    if (key !== this.seasonalKey || this.position >= this.order.length) {
      this.order = this.shuffled(eligible, `${channel}-deck-${seed}-${this.rounds}`);
      this.rounds++;
      this.position = 0;
      this.seasonalKey = key;
    }
    const bump = this.order[this.position++];
    this.recent.push(bump);
    if (this.recent.length > this.order.length) this.recent.shift();
    return bump;
  }

  private shuffled(input: Bump[], seed: string): Bump[] {
    const random = new BroadcastRandom(seed);
    const result = [...input];
    for (let i = result.length - 1; i >= 1; i--) {
      const j = random.index(i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    const half = Math.floor(result.length / 2);
    const recentCount = Math.min(half, this.recent.length);
    if (recentCount <= 0) return result;

    const earliest = new Map<string, number>();
    for (let d = recentCount; d >= 1; d--) {
      earliest.set(this.recent[this.recent.length - d].id, half + 1 - d);
    }
    for (let d = 1; d <= recentCount; d++) {
      const bump = this.recent[this.recent.length - d];
      const idx = result.findIndex((b) => b.id === bump.id);
      const minPos = earliest.get(bump.id) ?? 0;
      if (idx < 0 || idx >= minPos) continue;
      const candidates: number[] = [];
      for (let c = minPos; c < result.length; c++) {
        if ((earliest.get(result[c].id) ?? 0) <= idx) candidates.push(c);
      }
      if (candidates.length) {
        const swapWith = candidates[random.index(candidates.length)];
        [result[idx], result[swapWith]] = [result[swapWith], result[idx]];
      }
    }
    return result;
  }

  static pick(bumps: Bump[], breakIndex: number, channel: string, seed: string, timeMs: number): Bump | null {
    const eligible = BumpDeck.eligible(bumps, timeMs);
    if (!eligible.length) return null;
    const random = new BroadcastRandom(`${channel}-break-${breakIndex}-${seed}`);
    return eligible[random.index(eligible.length)];
  }

  static eligible(bumps: Bump[], timeMs: number): Bump[] {
    return bumps.filter((b) => b.active !== false && (!b.date_range || BumpDeck.inSeason(b, timeMs)));
  }

  static inSeason(bump: Bump, timeMs: number): boolean {
    const range = bump.date_range;
    if (!range || range.length !== 2) return true;
    const [from, to] = range;
    if (from.length > 5) {
      const start = Date.parse(`${from}T00:00:00Z`);
      const end = Date.parse(`${to}T23:59:59Z`) + 999;
      if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
      return timeMs >= start && timeMs <= end;
    }
    const start = Number(from.replace("-", "")) || 0;
    const end = Number(to.replace("-", "")) || 0;
    const date = new Date(timeMs);
    const val = (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
    return start <= end ? val >= start && val <= end : val >= start || val <= end;
  }

  static slideDuration(text: string): number {
    return Math.max(2500, 1500 + text.length * 55);
  }

  static duration(bump: Bump): number {
    return bump.slides.reduce((sum, s) => sum + BumpDeck.slideDuration(s.text), 0);
  }
}

// --- Era-matched Archive Commercial Planner ---
class AdvertisementPlan {
  private static readonly FORTNIGHT = 14 * 86_400_000;
  private static readonly DAY = 86_400_000;
  private static readonly SCALE = 1_000_000;

  readonly pool: AdvertisementPool;
  private readonly phases: number[];
  private readonly start: number;
  private readonly cycleMs: number;
  private readonly byYear: Map<number, number>;
  private readonly unknownYearCount: number;

  constructor(pool: AdvertisementPool, channel: string, items: Program[], block?: BroadcastBlock) {
    this.pool = pool;
    const n = pool.slices.length;
    const order = pool.slices.map((_, i) => i);
    const rng = new BroadcastRandom(`ads-order-${channel}`);
    for (let i = n - 1; i >= 1; i--) {
      const j = rng.index(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.phases = new Array<number>(n).fill(0);
    for (let rank = 0; rank < n; rank++) {
      this.phases[order[rank]] = Math.floor((rank * AdvertisementPlan.SCALE) / n);
    }
    this.start = (pool.start ?? (BroadcastRandom.hash(`ads-${channel}`) % 1000)) * 1000;

    const average = pool.slices.reduce((sum, s) => sum + s.lengthMs, 0) / n;
    let cycle = 0;
    let sinceAd = 0;
    let inBlock = 0;
    const years = new Map<number, number>();
    let unknown = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const dur = item.duration * 1000;
      cycle += dur;
      sinceAd += dur;
      inBlock += dur;
      if (block && i < items.length - 1 && inBlock < block.lengthMs) {
        cycle += block.cardMs;
        sinceAd += block.cardMs;
        inBlock += block.cardMs;
        continue;
      }
      inBlock = 0;
      const next = items[(i + 1) % items.length];
      if (item.offAir !== true && next.offAir !== true && sinceAd >= (pool.gapMs ?? 1_200_000)) {
        const y = AdvertisementPlan.year(item.year);
        if (y !== null) years.set(y, (years.get(y) ?? 0) + 1);
        else unknown++;
        cycle += 20_000 + average;
        sinceAd = 10_000;
      } else {
        cycle += 20_000;
        sinceAd += 20_000;
      }
    }
    this.cycleMs = cycle;
    this.byYear = years;
    this.unknownYearCount = unknown;
  }

  static year(text?: string): number | null {
    if (!text) return null;
    const m = text.trim().match(/^-?\d+/);
    return m ? Number(m[0]) : null;
  }

  private tiers(year: number | null): Array<{ indices: number[]; places: number[]; roundMs: number; healthy: boolean }> {
    const tolerances: Array<number | null> =
      year === null ? [null] : [3, 6, ...(this.pool.decades !== undefined ? [-this.pool.decades] : []), null];

    const built = tolerances.map((tol) => {
      const matches = (cand: number | null): boolean => {
        if (tol === null) return true;
        if (year === null || cand === null) return false;
        return tol < 0
          ? Math.abs(Math.trunc(cand / 10) - Math.trunc(year / 10)) <= -tol
          : Math.abs(cand - year) <= tol;
      };
      const eligible: number[] = [];
      for (let i = 0; i < this.pool.slices.length; i++) {
        const s = this.pool.slices[i];
        if (s.anywhere === true || matches(AdvertisementPlan.year(s.year))) {
          eligible.push(i);
        }
      }
      eligible.sort((a, b) =>
        this.phases[a] === this.phases[b]
          ? this.pool.slices[a].id.localeCompare(this.pool.slices[b].id)
          : this.phases[a] - this.phases[b],
      );

      let occurrences = matches(null) ? this.unknownYearCount : 0;
      for (const [k, v] of this.byYear) {
        if (matches(k)) occurrences += v;
      }
      const required = this.cycleMs > 0 ? (occurrences * AdvertisementPlan.FORTNIGHT) / this.cycleMs : 0;
      const healthy = eligible.length > 0 && eligible.length >= required;
      const roundMs =
        healthy || eligible.length === 0
          ? AdvertisementPlan.FORTNIGHT
          : Math.max(3_600_000, Math.floor((eligible.length * this.cycleMs) / Math.max(1, occurrences)));
      return {
        indices: eligible,
        places: eligible.map((i) => this.phases[i]),
        roundMs,
        healthy,
      };
    });

    const firstHealthy = built.findIndex((t) => t.healthy);
    return built.slice(firstHealthy >= 0 ? firstHealthy : Math.max(0, built.length - 1));
  }

  pick(used: Set<number>, year: number | null, now: number, since: number): number {
    if (used.size >= this.phases.length) used.clear();
    const tiers = this.tiers(year).filter((t) => t.indices.length > 0);
    const origins: number[] = [];

    for (const tier of tiers) {
      const beginning = this.phase(since, tier.roundMs);
      const ending = this.phase(now, tier.roundMs);
      const span =
        now <= since
          ? 0
          : now - since >= tier.roundMs
            ? AdvertisementPlan.SCALE
            : this.modulo(ending - beginning, AdvertisementPlan.SCALE);
      const lookback = Math.floor((Math.min(AdvertisementPlan.DAY, tier.roundMs) * AdvertisementPlan.SCALE) / tier.roundMs);
      const originIdx = tier.places.findIndex((p) => p >= beginning + 1);
      const origin = originIdx >= 0 ? originIdx : tier.places.length;
      origins.push(origin);

      for (let step = 0; step < tier.indices.length; step++) {
        const idx = (origin + step) % tier.indices.length;
        const dist = this.modulo(tier.places[idx] - beginning, AdvertisementPlan.SCALE);
        if ((dist === 0 ? AdvertisementPlan.SCALE : dist) > span) break;
        if (!used.has(tier.indices[idx])) {
          used.add(tier.indices[idx]);
          return tier.indices[idx];
        }
      }
      for (let step = 1; step <= tier.indices.length; step++) {
        const idx = (origin - step + tier.indices.length * 2) % tier.indices.length;
        if (this.modulo(beginning - tier.places[idx], AdvertisementPlan.SCALE) >= lookback) break;
        if (!used.has(tier.indices[idx])) {
          used.add(tier.indices[idx]);
          return tier.indices[idx];
        }
      }
    }

    for (let ti = 0; ti < tiers.length; ti++) {
      const tier = tiers[ti];
      for (let step = 1; step <= tier.indices.length; step++) {
        const idx = (origins[ti] - step + tier.indices.length * 2) % tier.indices.length;
        if (!used.has(tier.indices[idx])) {
          used.add(tier.indices[idx]);
          return tier.indices[idx];
        }
      }
    }
    return 0;
  }

  private phase(time: number, period: number): number {
    return (Math.floor((this.modulo(time, period) * AdvertisementPlan.SCALE) / period) + this.start) % AdvertisementPlan.SCALE;
  }

  private modulo(value: number, mod: number): number {
    return ((value % mod) + mod) % mod;
  }
}

type SlideCue = { text: string; startMs: number; endMs: number };
type AudioCue = { track: AudioTrack; startMs: number; endMs: number; mediaStart: number; volume: number; fade: number };

function buildAudioOverlay(
  program: Program,
  pools: Record<string, AudioTrack[]>,
  videoIndex: number,
  channel: string,
  seed: string,
): AudioCue[] {
  const y = AdvertisementPlan.year(program.year);
  const decade = y !== null ? `${Math.trunc(y / 10) * 10}s` : null;
  let pool = (decade && pools[decade]) || [];
  if (!pool.length) pool = pools["default"] || [];
  if (!pool.length) return [];

  const copy = [...pool];
  const random = new BroadcastRandom(`${channel}-audio-${videoIndex}-${seed}`);
  for (let i = copy.length - 1; i >= 1; i--) {
    const j = random.index(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  let elapsed = 0;
  const out: AudioCue[] = [];
  const limitMs = program.duration * 1000;
  for (let i = 0; i < copy.length * 3 && elapsed < limitMs; i++) {
    const track = copy[i % copy.length];
    if (!track.duration || !Number.isFinite(track.duration) || track.duration <= 0) continue;
    const end = elapsed + Math.round(track.duration * 1000);
    out.push({ track, startMs: elapsed, endMs: end, mediaStart: 0, volume: 1, fade: 0 });
    elapsed = end;
  }
  return out;
}

function buildBumpPresentation(
  channelBump: Bump | null,
  platformBump: Bump | null,
  channelPool: AudioTrack[],
  platformPool: AudioTrack[],
  breakIndex: number,
  seed: string,
): { slides: SlideCue[]; audio: AudioCue[] } {
  const slides: SlideCue[] = [];
  const audio: AudioCue[] = [];
  let cursor = channelBump === null ? 0 : 3500;

  const pickTrack = (bump: Bump, pool: AudioTrack[]): [AudioTrack, number] | null => {
    if (!pool.length) return null;
    const slideWithTrack = bump.slides.find((s) => s.track);
    if (slideWithTrack?.track) {
      const found = pool.find((t) => t.filename === slideWithTrack.track);
      if (found) {
        const off = slideWithTrack.trackAt ?? 0;
        return [found, off > 0 && off < 10 ? off : 0];
      }
    }
    const rng = new BroadcastRandom(`${bump.id}-audio-${breakIndex}-${seed}`);
    return [pool[rng.index(pool.length)], Math.floor(rng.next() * 60)];
  };

  for (const [bump, pool] of [
    [channelBump, channelPool],
    [platformBump, platformPool],
  ] as Array<[Bump | null, AudioTrack[]]>) {
    if (!bump) continue;
    const start = cursor;
    for (let i = 0; i < bump.slides.length; i++) {
      const end = cursor + BumpDeck.slideDuration(bump.slides[i].text) + (i === 0 ? 1000 : 0);
      slides.push({ text: bump.slides[i].text, startMs: cursor, endMs: end });
      cursor = end;
    }
    cursor += 1000;
    const chosen = pickTrack(bump, pool);
    if (chosen) {
      audio.push({ track: chosen[0], startMs: start, endMs: cursor, mediaStart: chosen[1], volume: 0.3, fade: 2 });
    }
    if (bump.id === channelBump?.id && platformBump !== null) cursor += 300;
  }

  return { slides, audio };
}

type ScheduleEntry = {
  kind: AiringKind;
  program?: Program;
  advertisement?: Advertisement;
  slides: string[];
  slideCues: SlideCue[];
  audioCues: AudioCue[];
  offsetMs: number;
  durationMs: number;
};

type BroadcastCycle = {
  startMs: number;
  lengthMs: number;
  entries: ScheduleEntry[];
};

type ScheduleVersion = {
  pointer: SchedulePointer;
  manifest: ChannelManifest;
  platform: PlatformManifest | null;
};

class VersionState {
  readonly version: ScheduleVersion;
  private readonly adPlan: AdvertisementPlan | null;
  private forward: BroadcastCycle[] = [];
  private backward: BroadcastCycle[] = [];
  private deckCarry = new BumpDeck();
  private adCarry: { fromMs: number | null; recent: Array<{ index: number; time: number }> } = {
    fromMs: null,
    recent: [],
  };

  constructor(version: ScheduleVersion) {
    this.version = version;
    const ads = version.manifest.ads;
    this.adPlan =
      ads && ads.slices.length > 0
        ? new AdvertisementPlan(ads, version.manifest.channel, version.manifest.items, version.manifest.block)
        : null;
  }

  airing(timeMs: number, boundaryMs: number | null, resolveAudioUrl: (t: AudioTrack) => string | null): Airing {
    let cycle: BroadcastCycle;
    let cycleIndex: number;

    if (timeMs >= this.version.pointer.epochMs) {
      if (!this.forward.length) {
        this.forward.push(this.buildCycle(0, this.version.pointer.epochMs));
      }
      while (this.forward[this.forward.length - 1].startMs + this.forward[this.forward.length - 1].lengthMs <= timeMs) {
        const last = this.forward[this.forward.length - 1];
        this.forward.push(this.buildCycle(this.forward.length, last.startMs + last.lengthMs));
      }
      cycleIndex = this.forward.findIndex((c) => c.startMs + c.lengthMs > timeMs);
      if (cycleIndex < 0) cycleIndex = this.forward.length - 1;
      cycle = this.forward[cycleIndex];
    } else {
      while (!this.backward.length || this.backward[this.backward.length - 1].startMs > timeMs) {
        const end = this.backward.length
          ? this.backward[this.backward.length - 1].startMs
          : this.version.pointer.epochMs;
        const built = this.buildCycle(-(this.backward.length + 1), 0);
        this.backward.push({
          startMs: end - built.lengthMs,
          lengthMs: built.lengthMs,
          entries: built.entries,
        });
      }
      const idx = this.backward.findIndex((c) => c.startMs <= timeMs);
      cycleIndex = -(idx + 1);
      cycle = this.backward[idx];
    }

    const elapsed = timeMs - cycle.startMs;
    let entryIdx = 0;
    for (let i = cycle.entries.length - 1; i >= 0; i--) {
      if (cycle.entries[i].offsetMs <= elapsed) {
        entryIdx = i;
        break;
      }
    }
    const entry = cycle.entries[entryIdx];
    const startMs = cycle.startMs + entry.offsetMs;
    const endMs = boundaryMs !== null ? Math.min(startMs + entry.durationMs, boundaryMs) : startMs + entry.durationMs;
    const offset = Math.max(0, (timeMs - startMs) / 1000);
    const totalSec = Math.max(0.001, (endMs - startMs) / 1000);

    let title = "On Air";
    if (entry.kind === "video") title = entry.program?.title ?? "On Air";
    else if (entry.kind === "bump") title = "Station Break";
    else if (entry.kind === "upNext") title = "Up Next";
    else if (entry.kind === "advertisement") title = "From the Archives";

    const airingId = `${this.version.manifest.channel}:${this.version.pointer.v}:${cycleIndex}:${entryIdx}`;

    let audio: AudioPlayback | undefined;
    for (let i = 0; i < entry.audioCues.length; i++) {
      const cue = entry.audioCues[i];
      const cueElapsed = offset - cue.startMs / 1000;
      const cueRem = cue.endMs / 1000 - offset;
      if (cueElapsed >= 0 && cueRem > 0) {
        const url = resolveAudioUrl(cue.track);
        if (url) {
          const env = cue.fade > 0 ? Math.min(1, cueElapsed / cue.fade, cueRem / cue.fade) : 1;
          audio = {
            id: `${airingId}:audio:${i}`,
            url,
            offset: cue.mediaStart + cueElapsed,
            volume: cue.volume * Math.max(0, env),
            title: cue.track.title ?? "",
            artist: cue.track.artist ?? "",
            license: cue.track.license,
          };
          break;
        }
      }
    }

    const offsetMs = offset * 1000;
    const currentSlide = entry.slideCues.find((s) => s.startMs <= offsetMs && s.endMs > offsetMs)?.text;

    const mediaIdentifier = entry.program ? entry.program.id : entry.advertisement?.tape;
    const mediaFile = entry.program ? entry.program.file ?? entry.program.mp4 : entry.advertisement?.file;
    const mediaOffset = offset + (entry.program?.inS ?? 0) + (entry.advertisement?.inMs ?? 0) / 1000;

    return {
      id: airingId,
      kind: entry.kind,
      program: entry.program,
      advertisement: entry.advertisement,
      title,
      startMs,
      endMs,
      offset,
      mediaOffset,
      slides: entry.slides,
      mediaIdentifier,
      mediaFile,
      moovHint: entry.program?.moov,
      advertisementGainDb: entry.advertisement?.gainDb,
      audio,
      currentSlide,
      remaining: Math.max(0, totalSec - offset),
      progress: Math.min(1, Math.max(0, offset / totalSec)),
    };
  }

  private buildCycle(cycleIndex: number, startMs: number): BroadcastCycle {
    const manifest = this.version.manifest;
    const firstIndex = cycleIndex === 0 ? (this.version.pointer.startIndex ?? 0) : 0;
    const items = manifest.items.slice(firstIndex);
    const seed = `${this.version.pointer.v}.${cycleIndex}`;
    const channelBumps = manifest.bumps ?? [];
    const platformBumps = this.version.platform?.bumps ?? [];
    const hasBumps = channelBumps.length > 0 && platformBumps.length > 0;

    const channelAudio = manifest.audioOverlay
      ? Object.keys(manifest.audioPools ?? {})
          .sort()
          .flatMap((k) => manifest.audioPools?.[k] ?? [])
      : manifest.audio ?? [];
    const platformAudio = this.version.platform?.audio ?? [];

    const entries: ScheduleEntry[] = [];
    let elapsed = 0;
    let blockElapsed = 0;
    let adElapsed = 0;

    const deck = cycleIndex >= 1 ? this.deckCarry.clone() : new BumpDeck();
    deck.rounds = 0;
    const carry =
      cycleIndex >= 1
        ? { fromMs: this.adCarry.fromMs, recent: [...this.adCarry.recent] }
        : { fromMs: null as number | null, recent: [] as Array<{ index: number; time: number }> };
    const used = new Set(carry.recent.map((r) => r.index));
    let lastAdFrom = carry.fromMs;
    const recent: Array<{ index: number; time: number }> = [];

    const append = (
      kind: AiringKind,
      durationMs: number,
      opts: {
        program?: Program;
        advertisement?: Advertisement;
        slides?: string[];
        slideCues?: SlideCue[];
        audioCues?: AudioCue[];
      } = {},
    ) => {
      entries.push({
        kind,
        program: opts.program,
        advertisement: opts.advertisement,
        slides: opts.slides ?? [],
        slideCues: opts.slideCues ?? [],
        audioCues: opts.audioCues ?? [],
        offsetMs: elapsed,
        durationMs,
      });
      elapsed += durationMs;
    };

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const breakIndex = firstIndex + idx;
      const durationMs = item.duration * 1000;
      const overlay = manifest.audioOverlay
        ? buildAudioOverlay(item, manifest.audioPools ?? {}, breakIndex, manifest.channel, seed)
        : [];
      append("video", durationMs, { program: item, audioCues: overlay });
      blockElapsed += durationMs;
      adElapsed += durationMs;

      if (!hasBumps) continue;

      if (manifest.block && idx < items.length - 1 && blockElapsed < manifest.block.lengthMs) {
        const rng = new BroadcastRandom(`${manifest.channel}-card-${breakIndex}-${seed}`);
        const stings = manifest.block.stings ?? [];
        const sting = stings.length ? stings[rng.index(stings.length)] : null;
        const cardDuration = sting?.lengthMs ?? manifest.block.cardMs;
        const sound: AudioCue[] = [];
        if (sting?.track) {
          sound.push({
            track: {
              filename: sting.track,
              title: sting.title,
              artist: sting.artist,
              license: sting.license,
            },
            startMs: 0,
            endMs: cardDuration,
            mediaStart: (sting.startMs ?? 0) / 1000,
            volume: 0.3,
            fade: 0,
          });
        }
        const nextTitle = items[idx + 1].title;
        append("upNext", cardDuration, {
          slides: ["Up next", nextTitle],
          slideCues: [{ text: nextTitle, startMs: 0, endMs: cardDuration }],
          audioCues: sound,
        });
        blockElapsed += cardDuration;
        adElapsed += cardDuration;
        continue;
      }

      blockElapsed = 0;
      const time = cycleIndex < 0 ? this.version.pointer.epochMs : startMs + elapsed;
      const channelBump =
        manifest.engine >= 5
          ? deck.take(channelBumps, manifest.channel, seed, time)
          : BumpDeck.pick(channelBumps, breakIndex, manifest.channel, seed, time);
      const platformBump = BumpDeck.pick(platformBumps, breakIndex, "spelunkr", seed, time);
      if (!channelBump || !platformBump) continue;

      const next = idx < items.length - 1 ? items[idx + 1] : manifest.items[0];
      if (
        this.adPlan &&
        item.offAir !== true &&
        next.offAir !== true &&
        adElapsed >= (this.adPlan.pool.gapMs ?? 1_200_000)
      ) {
        const selected = this.adPlan.pick(
          used,
          AdvertisementPlan.year(item.year),
          startMs + elapsed,
          lastAdFrom ?? startMs + elapsed - adElapsed,
        );
        const advertisement = this.adPlan.pool.slices[selected];
        lastAdFrom = null;
        recent.push({ index: selected, time: startMs + elapsed });

        const opening = buildBumpPresentation(channelBump, null, channelAudio, [], breakIndex, seed);
        append("bump", 5500 + BumpDeck.duration(channelBump), {
          slides: channelBump.slides.map((s) => s.text),
          slideCues: opening.slides,
          audioCues: opening.audio,
        });
        append("advertisement", advertisement.lengthMs, { advertisement });
        const closeDuration = 2000 + BumpDeck.duration(platformBump);
        const closing = buildBumpPresentation(null, platformBump, [], platformAudio, breakIndex, seed);
        append("bump", closeDuration, {
          slides: platformBump.slides.map((s) => s.text),
          slideCues: closing.slides,
          audioCues: closing.audio,
        });
        adElapsed = closeDuration;
        carry.fromMs = startMs + elapsed;
      } else {
        const breakDuration = 7800 + BumpDeck.duration(channelBump) + BumpDeck.duration(platformBump);
        const pres = buildBumpPresentation(channelBump, platformBump, channelAudio, platformAudio, breakIndex, seed);
        append("bump", breakDuration, {
          slides: [...channelBump.slides.map((s) => s.text), ...platformBump.slides.map((s) => s.text)],
          slideCues: pres.slides,
          audioCues: pres.audio,
        });
        adElapsed += breakDuration;
      }
    }

    if (cycleIndex >= 0) {
      this.deckCarry = deck;
      if (!recent.length) carry.fromMs = lastAdFrom ?? startMs;
      carry.recent = [...carry.recent, ...recent].filter((r) => r.time >= startMs + elapsed - 86_400_000);
      this.adCarry = carry;
    }

    return { startMs, lengthMs: elapsed, entries };
  }
}

export class ChannelSchedule {
  readonly channelId: string;
  private readonly versions: VersionState[];
  private readonly resolveAudioUrl: (t: AudioTrack) => string | null;

  constructor(channelId: string, versions: ScheduleVersion[], resolveAudioUrl: (t: AudioTrack) => string | null) {
    this.channelId = channelId;
    this.versions = [...versions]
      .sort((a, b) => a.pointer.v - b.pointer.v)
      .map((v) => new VersionState(v));
    this.resolveAudioUrl = resolveAudioUrl;
  }

  airing(nowMs = Date.now()): Airing {
    let idx = -1;
    for (let i = this.versions.length - 1; i >= 0; i--) {
      if (this.versions[i].version.pointer.effectiveAtMs <= nowMs) {
        idx = i;
        break;
      }
    }
    if (idx < 0) {
      idx = 0;
      for (let i = 1; i < this.versions.length; i++) {
        if (this.versions[i].version.pointer.effectiveAtMs < this.versions[idx].version.pointer.effectiveAtMs) {
          idx = i;
        }
      }
    }

    const currentV = this.versions[idx].version.pointer.v;
    let boundary: number | null = null;
    for (const v of this.versions) {
      const eff = v.version.pointer.effectiveAtMs;
      if (v.version.pointer.v > currentV && eff > nowMs) {
        boundary = boundary === null ? eff : Math.min(boundary, eff);
      }
    }
    return this.versions[idx].airing(nowMs, boundary, this.resolveAudioUrl);
  }

  upcoming(nowMs = Date.now(), count = 3): Airing[] {
    if (count <= 0) return [];
    const current = this.airing(nowMs);
    let cursor = current.endMs;
    const out: Airing[] = [];
    for (let guard = 0; guard < count * 10 + 16 && out.length < count; guard++) {
      const next = this.airing(cursor);
      if (next.kind === "video") out.push(next);
      if (next.endMs <= cursor) break;
      cursor = next.endMs;
    }
    return out;
  }

  /** Return all video programs overlapping [startMs, endMs) for a cable-style EPG timeline grid. */
  window(startMs: number, endMs: number): Airing[] {
    if (endMs <= startMs) return [];
    const out: Airing[] = [];
    let cursor = startMs;
    for (let guard = 0; guard < 160 && cursor < endMs; guard++) {
      const item = this.airing(cursor);
      if (item.kind === "video") {
        if (!out.length || out[out.length - 1].id !== item.id) {
          out.push(item);
        }
      }
      if (item.endMs <= cursor) break;
      cursor = item.endMs;
    }
    return out;
  }
}

export class SpelunkrClient {
  private proxyBase: string;
  private jsonCache = new Map<string, unknown>();
  private scheduleCache = new Map<string, Promise<ChannelSchedule>>();

  constructor(proxyBase = "") {
    this.proxyBase = proxyBase.replace(/\/+$/, "");
  }

  setProxyBase(proxyBase: string): void {
    const normalized = proxyBase.replace(/\/+$/, "");
    if (normalized !== this.proxyBase) {
      this.proxyBase = normalized;
      this.jsonCache.clear();
      this.scheduleCache.clear();
    }
  }

  getProxyBase(): string {
    return this.proxyBase;
  }

  broadcastUrl(path: string): string {
    const clean = path.replace(/^\/+/, "");
    return this.proxyBase ? `${this.proxyBase}/broadcast/${clean}` : `${import.meta.env.BASE_URL}api/broadcast/${clean}`;
  }

  mediaUrl(identifier: string, file: string): string {
    const encoded = `${encodeArchiveComponent(identifier)}/${encodeArchiveComponent(file)}`;
    return this.proxyBase ? `${this.proxyBase}/media/${encoded}` : `${import.meta.env.BASE_URL}api/media/${encoded}`;
  }

  audioUrl(track: AudioTrack): string | null {
    if (track.filename) {
      if (track.filename.startsWith("https://archive.org/download/")) {
        const tail = track.filename.slice("https://archive.org/download/".length);
        return this.proxyBase ? `${this.proxyBase}/media/${tail}` : `${import.meta.env.BASE_URL}api/media/${tail}`;
      }
      const clean = encodeArchiveComponent(track.filename);
      return this.proxyBase ? `${this.proxyBase}/audio/${clean}` : `${import.meta.env.BASE_URL}api/audio/${clean}`;
    }
    if (track.id && track.file) {
      return this.mediaUrl(track.id, track.file);
    }
    return null;
  }

  private async fetchJson<T>(path: string, useCache = true): Promise<T> {
    if (useCache && this.jsonCache.has(path)) {
      return this.jsonCache.get(path) as T;
    }
    const url = this.broadcastUrl(path);
    const resp = await fetch(url, { cache: useCache ? "default" : "no-store" });
    if (!resp.ok) {
      throw new Error(`Spelunkr API HTTP ${resp.status} (${path})`);
    }
    const contentType = resp.headers.get("content-type") || "";
    if (!contentType.includes("json")) {
      throw new Error(
        `Proxy unavailable (${path} returned ${contentType || "non-JSON"}). Configure a Cloudflare Pages / Worker proxy in Settings.`,
      );
    }
    const data = (await resp.json()) as T;
    if (useCache) this.jsonCache.set(path, data);
    return data;
  }

  async loadCatalog(): Promise<{ channels: SpelunkrChannel[]; generatedAt?: string }> {
    const payload = await this.fetchJson<LineupPayload>("lineup.json", false);
    const channels = payload.channels
      .filter((ch) => ch.debugOnly !== true && ch.comingSoon !== true && ch.versions?.length > 0)
      .sort((a, b) => (a.dial ?? 9999) - (b.dial ?? 9999));
    return { channels, generatedAt: payload.generatedAt };
  }

  loadSchedule(channel: SpelunkrChannel): Promise<ChannelSchedule> {
    const cached = this.scheduleCache.get(channel.id);
    if (cached) return cached;

    const promise = (async () => {
      // Load the currently active version + any newer scheduled version (avoids fetching 40 obsolete historic versions).
      const now = Date.now();
      const sorted = [...channel.versions].sort((a, b) => a.v - b.v);
      let activeIdx = sorted.length - 1;
      for (let i = sorted.length - 1; i >= 0; i--) {
        if (sorted[i].effectiveAtMs <= now) {
          activeIdx = i;
          break;
        }
      }
      const relevant = sorted.slice(activeIdx);

      const versions: ScheduleVersion[] = await Promise.all(
        relevant.map(async (pointer) => {
          const manifest = await this.fetchJson<ChannelManifest>(pointer.manifest, true);
          const platform = manifest.platform
            ? await this.fetchJson<PlatformManifest>(manifest.platform, true)
            : null;
          return { pointer, manifest, platform };
        }),
      );
      return new ChannelSchedule(channel.id, versions, (track) => this.audioUrl(track));
    })().catch((err) => {
      this.scheduleCache.delete(channel.id);
      throw err;
    });

    this.scheduleCache.set(channel.id, promise);
    return promise;
  }
}
