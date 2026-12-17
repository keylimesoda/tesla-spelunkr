// WASM H.264 (-O3 -msimd128) + Zero-Copy WebGL2 YUV Renderer + WebCodecs AAC
// + Phase 2 Closed-Loop 3-Zone PLL for seekable progressive Internet Archive MP4s.
// Zero <video> elements — immune to Tesla's in-motion video suppression.

import {
  avccToAnnexB,
  findAudioSampleAtOrAfter,
  findKeyframeAtOrBefore,
  loadMp4Index,
  RangeChunkReader,
  type Mp4AudioTrack,
  type ParsedMp4Index,
} from "./mp4-demux";

declare global {
  interface Window {
    LibAV?: {
      base?: string;
      LibAV?: (opts?: Record<string, unknown>) => Promise<any>;
    };
  }
}

export type AspectMode = "fit" | "4:3" | "fill";

export type PlayerTelemetry = {
  message: string;
  phase?: "loading" | "seeking" | "playing" | "ended" | "error";
  backend?: "GL2" | "GL1";
  width?: number;
  height?: number;
  displayFps?: number;
  sourceFps?: number;
  decodeFps?: number;
  renderMs?: number;
  droppedFrames?: number;
  heldFrames?: number;
  avDriftMs?: number;
  avDriftEma?: number;
  audioAheadMs?: number;
  audioDiscardedMs?: number;
  cachedBlocks?: number;
  mediaSeconds?: number;
};

let libavLoader: Promise<void> | null = null;

function loadLibAV(): Promise<void> {
  if (window.LibAV?.LibAV) return Promise.resolve();
  if (libavLoader) return libavLoader;

  const base = `${location.origin}${new URL("./libav-h264", location.href).pathname}`;
  window.LibAV = { base };
  libavLoader = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${base}/libav-6.10.9.0-h264-mp4.js`;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load libav.js H.264 WASM runtime"));
    document.head.append(script);
  });
  return libavLoader;
}

function timestamp64(libav: any, frame: any, lowKey: string, highKey: string): number | null {
  const low = frame[lowKey];
  if (!Number.isFinite(low)) return null;
  const high = frame[highKey];
  const value =
    Number.isFinite(high) && typeof libav.i64tof64 === "function"
      ? libav.i64tof64(low, high)
      : low;
  if (!Number.isFinite(value)) return null;
  if (typeof libav.AV_NOPTS_VALUE === "number" && value === libav.AV_NOPTS_VALUE) return null;
  return value;
}

function frameTimestamp(libav: any, frame: any): number | null {
  return (
    timestamp64(libav, frame, "best_effort_timestamp", "best_effort_timestamphi") ??
    timestamp64(libav, frame, "pts", "ptshi")
  );
}

// --- Native WebCodecs AAC + Web Audio with Speaker Output Clock & Multi-Epoch Tracking ---
class NativeAacAudio {
  private context: AudioContext | null = null;
  private gain: GainNode | null = null;
  private decoder: any = null;
  private decoderCtor: any = null;
  private encodedChunkCtor: any = null;
  private configured = false;

  private baseMediaSeconds: number | null = null;
  private baseContextTime = 0;
  private clockEpochs: Array<{ baseMediaSeconds: number; baseContextTime: number }> = [];
  private smoothSpeakerCtx: number | null = null;
  private smoothSpeakerWallMs = 0;
  private scheduledUntil = 0;
  private discardedAudioSeconds = 0;
  private scheduledAudioBatches = 0;
  private discardedAudioBatches = 0;

  private pendingAudio: {
    sampleRate: number;
    channels: number;
    startMediaSeconds: number;
    frames: number;
  } | null = null;
  private stagingPlanes: Float32Array[] = [];
  private stagingCapacity = 0;
  private readonly audioBatchFrames = 4096;

  private _status = "audio probe";
  private _muted = false;
  private gainLinear = 1;
  private ownsContext = true;
  private activeSources = new Set<AudioBufferSourceNode>();

  constructor(muted: boolean, gainDb = 0, sharedContext?: AudioContext | null) {
    this._muted = muted;
    this.gainLinear = Math.min(2.0, Math.max(0.1, Math.pow(10, gainDb / 20)));

    const globalAny = globalThis as any;
    const ContextCtor = globalAny.AudioContext || globalAny.webkitAudioContext;
    this.decoderCtor = globalAny.AudioDecoder;
    this.encodedChunkCtor = globalAny.EncodedAudioChunk;

    if (!ContextCtor && !sharedContext) {
      this._status = "Web Audio unavailable";
      return;
    }
    if (!this.decoderCtor || !this.encodedChunkCtor) {
      this._status = "WebCodecs AudioDecoder unavailable";
      return;
    }

    try {
      const context = sharedContext ?? (new ContextCtor({ latencyHint: "interactive" }) as AudioContext);
      this.ownsContext = !sharedContext;
      const gain = context.createGain();
      gain.gain.value = muted ? 0 : this.gainLinear;
      gain.connect(context.destination);
      this.context = context;
      this.gain = gain;
      void context.resume().catch(() => {});
      this._status = "AAC ready";
    } catch (err) {
      this._status = `Web Audio failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  get status(): string {
    return this._status;
  }

  get hasMasterClock(): boolean {
    return this.baseMediaSeconds !== null;
  }

  get isClockRunning(): boolean {
    return !this.context || !this.configured || this.context.state === "running";
  }

  get isSuspended(): boolean {
    return !!this.context && this.context.state === "suspended";
  }

  get bufferedAheadSeconds(): number {
    return this.context && this.baseMediaSeconds !== null
      ? Math.max(0, this.scheduledUntil - this.context.currentTime)
      : 0;
  }

  get decoderQueueSize(): number {
    return Number(this.decoder?.decodeQueueSize || 0);
  }

  get audioStats(): { aheadMs: number; discardedMs: number; batches: number; missed: number; decoderQueue: number } {
    return {
      aheadMs: Math.round(this.bufferedAheadSeconds * 1000),
      discardedMs: Math.round(this.discardedAudioSeconds * 1000),
      batches: this.scheduledAudioBatches,
      missed: this.discardedAudioBatches,
      decoderQueue: this.decoderQueueSize,
    };
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    if (this.gain && this.context) {
      this.gain.gain.setValueAtTime(muted ? 0 : this.gainLinear, this.context.currentTime);
    }
  }

  resume(): void {
    this.smoothSpeakerCtx = null;
    if (this.context && this.context.state !== "running") {
      void this.context.resume().catch(() => {});
    }
  }

  suspend(): void {
    this.smoothSpeakerCtx = null;
    if (this.context && this.context.state === "running") {
      void this.context.suspend().catch(() => {});
    }
  }

  clearScheduledSources(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Best effort.
      }
    }
    this.activeSources.clear();
    this.pendingAudio = null;
    this.baseMediaSeconds = null;
    this.clockEpochs = [];
    this.smoothSpeakerCtx = null;
    this.scheduledUntil = this.context?.currentTime ?? 0;
  }

  disable(reason: string): void {
    this._status = reason;
    this.configured = false;
    this.pendingAudio = null;
    if (this.decoder) {
      try {
        this.decoder.close();
      } catch {
        // Best effort.
      }
      this.decoder = null;
    }
  }

  async configureFromTrack(track: Mp4AudioTrack): Promise<boolean> {
    if (!this.context || !this.decoderCtor || !this.encodedChunkCtor) return false;
    const config: Record<string, unknown> = {
      codec: track.codec,
      sampleRate: track.sampleRate,
      numberOfChannels: track.channels,
      description: track.audioSpecificConfig,
    };

    try {
      if (typeof this.decoderCtor.isConfigSupported === "function") {
        const support = await this.decoderCtor.isConfigSupported(config);
        if (!support?.supported) {
          this.disable(`AAC unsupported (${track.codec})`);
          return false;
        }
      }
      this.decoder = new this.decoderCtor({
        output: (audioData: any) => this.handleOutput(audioData),
        error: (err: unknown) => {
          this._status = `AAC error: ${err instanceof Error ? err.message : String(err)}`;
        },
      });
      this.decoder.configure(config);
      this.configured = true;
      this._status = `AAC ${track.sampleRate / 1000}kHz`;
      return true;
    } catch (err) {
      this.disable(`AAC setup failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  decodeSample(data: Uint8Array, ptsSec: number, durationSec?: number): void {
    if (!this.configured || !this.decoder || !data.byteLength) return;
    const init: Record<string, unknown> = {
      type: "key",
      timestamp: Math.round(ptsSec * 1_000_000),
      data,
    };
    if (durationSec && durationSec > 0) {
      init.duration = Math.round(durationSec * 1_000_000);
    }
    this.decoder.decode(new this.encodedChunkCtor(init));
  }

  readyForVideo(mediaSeconds: number, aheadSeconds: number): boolean {
    if (!this.context || !this.configured || !this.decoder) {
      return (
        !this.context ||
        this._status.includes("failed") ||
        this._status.includes("unsupported") ||
        this._status.includes("unavailable") ||
        this._status.includes("no audio")
      );
    }
    const pending = this.pendingAudio;
    if (!pending || !pending.frames || !Number.isFinite(mediaSeconds)) return false;
    const first = pending.startMediaSeconds;
    const end = first + pending.frames / pending.sampleRate;
    return first <= mediaSeconds + 0.25 && end >= mediaSeconds + aheadSeconds;
  }

  private getSpeakerClock(): { contextTime: number; wallMs: number } | null {
    const context = this.context;
    if (!context) return null;

    const now = performance.now();
    if (typeof context.getOutputTimestamp === "function") {
      try {
        const ts = context.getOutputTimestamp();
        if (
          typeof ts.contextTime === "number" &&
          typeof ts.performanceTime === "number" &&
          Number.isFinite(ts.contextTime) &&
          Number.isFinite(ts.performanceTime) &&
          ts.contextTime > 0 &&
          ts.performanceTime > 0 &&
          Math.abs(now - ts.performanceTime) < 1000
        ) {
          const speakerContextNow = ts.contextTime + (now - ts.performanceTime) / 1000;
          const impliedLatency = context.currentTime - speakerContextNow;
          if (impliedLatency >= -0.05 && impliedLatency <= 1.0) {
            return { contextTime: ts.contextTime, wallMs: ts.performanceTime };
          }
        }
      } catch {
        // Fall back to baseLatency + outputLatency.
      }
    }

    const baseLat =
      typeof context.baseLatency === "number" && Number.isFinite(context.baseLatency) ? context.baseLatency : 0;
    const outLat =
      typeof (context as any).outputLatency === "number" && Number.isFinite((context as any).outputLatency)
        ? (context as any).outputLatency
        : 0;
    const latency = Math.max(0, Math.min(0.5, baseLat + outLat));
    return { contextTime: context.currentTime - latency, wallMs: now };
  }

  recommendedLeadMs(): number {
    const context = this.context;
    const clock = this.getSpeakerClock();
    if (!context || !clock) return 260;
    const speakerContextNow = clock.contextTime + (performance.now() - clock.wallMs) / 1000;
    const latencySec = Math.max(0, Math.min(0.5, context.currentTime - speakerContextNow));
    return Math.max(240, Math.min(600, Math.round(latencySec * 1000 + 150)));
  }

  private getSmoothedSpeakerContextTime(nowMs: number): number | null {
    const clock = this.getSpeakerClock();
    if (!clock) return null;
    const rawSpeakerCtx = clock.contextTime + (nowMs - clock.wallMs) / 1000;
    if (this.smoothSpeakerCtx === null) {
      this.smoothSpeakerCtx = rawSpeakerCtx;
      this.smoothSpeakerWallMs = nowMs;
      return rawSpeakerCtx;
    }
    const dtSec = Math.max(0, Math.min(0.25, (nowMs - this.smoothSpeakerWallMs) / 1000));
    const predicted = this.smoothSpeakerCtx + dtSec;
    const err = rawSpeakerCtx - predicted;
    // Smooth out getOutputTimestamp() quantum jitter while snapping immediately on real clock jumps (>= 45ms)
    this.smoothSpeakerCtx = Math.abs(err) >= 0.045 ? rawSpeakerCtx : predicted + err * 0.12;
    this.smoothSpeakerWallMs = nowMs;
    return this.smoothSpeakerCtx;
  }

  setMasterClock(mediaSeconds: number, wallMs: number): void {
    const context = this.context;
    if (!context || !Number.isFinite(mediaSeconds) || !Number.isFinite(wallMs)) return;

    const clock = this.getSpeakerClock();
    const anchorContextTime = clock
      ? clock.contextTime + (wallMs - clock.wallMs) / 1000
      : context.currentTime + (wallMs - performance.now()) / 1000;

    this.baseMediaSeconds = mediaSeconds;
    this.baseContextTime = anchorContextTime;
    this.clockEpochs = [{ baseMediaSeconds: mediaSeconds, baseContextTime: anchorContextTime }];
    this.smoothSpeakerCtx = null;
    this.scheduledUntil = Math.max(this.scheduledUntil, anchorContextTime);

    if (this.pendingAudio?.frames) this.flushAudioBatch();
  }

  private ensureStagingCapacity(channels: number, requiredFrames: number, existingFrames: number): void {
    if (this.stagingPlanes.length !== channels) {
      const capacity = Math.max(this.audioBatchFrames + 2048, requiredFrames);
      this.stagingPlanes = Array.from({ length: channels }, () => new Float32Array(capacity));
      this.stagingCapacity = capacity;
      return;
    }
    if (requiredFrames <= this.stagingCapacity) return;
    const nextCapacity = Math.max(requiredFrames, this.stagingCapacity * 2);
    for (let ch = 0; ch < channels; ch++) {
      const next = new Float32Array(nextCapacity);
      if (existingFrames > 0) next.set(this.stagingPlanes[ch].subarray(0, existingFrames));
      this.stagingPlanes[ch] = next;
    }
    this.stagingCapacity = nextCapacity;
  }

  private handleOutput(audioData: any): void {
    const context = this.context;
    if (!context || !this.gain) {
      audioData.close?.();
      return;
    }
    try {
      const channels = audioData.numberOfChannels;
      const frames = audioData.numberOfFrames;
      const sampleRate = audioData.sampleRate;
      const mediaSeconds = audioData.timestamp / 1_000_000;

      const expectedNext = this.pendingAudio
        ? this.pendingAudio.startMediaSeconds + this.pendingAudio.frames / this.pendingAudio.sampleRate
        : mediaSeconds;

      if (
        this.pendingAudio &&
        (this.pendingAudio.sampleRate !== sampleRate ||
          this.pendingAudio.channels !== channels ||
          Math.abs(mediaSeconds - expectedNext) > 0.05)
      ) {
        if (this.baseMediaSeconds === null && Math.abs(mediaSeconds - expectedNext) > 0.5) {
          this.pendingAudio = null;
        } else {
          this.flushAudioBatch();
        }
      }

      if (!this.pendingAudio) {
        this.pendingAudio = { sampleRate, channels, startMediaSeconds: mediaSeconds, frames: 0 };
      }

      const existing = this.pendingAudio.frames;
      this.ensureStagingCapacity(channels, existing + frames, existing);

      for (let ch = 0; ch < channels; ch++) {
        audioData.copyTo(this.stagingPlanes[ch].subarray(existing, existing + frames), {
          planeIndex: ch,
          format: "f32-planar",
        });
      }
      this.pendingAudio.frames = existing + frames;

      if (this.pendingAudio.frames >= this.audioBatchFrames) {
        this.flushAudioBatch();
      }
    } catch (err) {
      this._status = `AAC output failed: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      audioData.close?.();
    }
  }

  private flushAudioBatch(): void {
    const pending = this.pendingAudio;
    const context = this.context;
    const gain = this.gain;
    if (!pending || !context || !gain || !pending.frames) return;
    this.pendingAudio = null;

    if (this.baseMediaSeconds === null) {
      this.pendingAudio = pending;
      return;
    }

    try {
      const buffer = context.createBuffer(pending.channels, pending.frames, pending.sampleRate);
      for (let ch = 0; ch < pending.channels; ch++) {
        buffer.getChannelData(ch).set(this.stagingPlanes[ch].subarray(0, pending.frames));
      }

      const mediaSeconds = pending.startMediaSeconds;
      let startAt = this.baseContextTime + (mediaSeconds - this.baseMediaSeconds);
      const nowContext = context.currentTime;
      const earliest = nowContext + 0.005;
      const expectedContinuous = Math.max(this.scheduledUntil, earliest);
      let offsetSeconds = 0;

      if (Math.abs(startAt - expectedContinuous) > 4.0) {
        const anchorContextTime = Math.max(this.scheduledUntil, nowContext + 0.02);
        this.baseMediaSeconds = mediaSeconds;
        this.baseContextTime = anchorContextTime;
        this.clockEpochs.push({ baseMediaSeconds: mediaSeconds, baseContextTime: anchorContextTime });
        if (this.clockEpochs.length > 4) this.clockEpochs.shift();
        this.smoothSpeakerCtx = null;
        startAt = anchorContextTime;
      } else if (this.scheduledUntil > earliest && Math.abs(startAt - this.scheduledUntil) < 0.012) {
        // Snap sub-12ms rounding gaps to sample-accurate continuity without accumulating drift
        startAt = this.scheduledUntil;
      }

      if (startAt < earliest) {
        offsetSeconds = earliest - startAt;
        this.discardedAudioSeconds += Math.min(offsetSeconds, buffer.duration);
        this.discardedAudioBatches++;
        if (offsetSeconds >= buffer.duration) return;
        startAt = earliest;
      }

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      this.activeSources.add(source);
      source.onended = () => {
        this.activeSources.delete(source);
        source.disconnect();
      };
      source.start(startAt, offsetSeconds);
      this.scheduledAudioBatches++;
      this.scheduledUntil = Math.max(this.scheduledUntil, startAt + buffer.duration - offsetSeconds);
    } catch (err) {
      this._status = `AAC schedule failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Returns the exact media timestamp (in seconds) currently reaching the speakers. */
  currentMediaSeconds(nowMs = performance.now()): number | null {
    const context = this.context;
    if (!context || !this.clockEpochs.length || context.state !== "running") {
      return null;
    }
    const speakerCtx = this.getSmoothedSpeakerContextTime(nowMs);
    if (speakerCtx === null) return null;

    let activeEpoch = this.clockEpochs[0];
    for (let i = this.clockEpochs.length - 1; i >= 0; i--) {
      if (speakerCtx >= this.clockEpochs[i].baseContextTime - 0.5) {
        activeEpoch = this.clockEpochs[i];
        break;
      }
    }
    return activeEpoch.baseMediaSeconds + (speakerCtx - activeEpoch.baseContextTime);
  }

  targetWallMs(mediaSeconds: number): number | null {
    const context = this.context;
    if (!context || !this.clockEpochs.length || context.state !== "running" || !Number.isFinite(mediaSeconds)) {
      return null;
    }
    const now = performance.now();
    const curMedia = this.currentMediaSeconds(now);
    if (curMedia === null) return null;
    const deltaSec = mediaSeconds - curMedia;
    if (Math.abs(deltaSec) <= 10.0) {
      return now + deltaSec * 1000;
    }
    return null;
  }

  stop(): void {
    this.clearScheduledSources();
    if (this.decoder) {
      try {
        this.decoder.close();
      } catch {
        // Best effort.
      }
      this.decoder = null;
    }
    if (this.gain) {
      try {
        this.gain.disconnect();
      } catch {
        // Best effort.
      }
      this.gain = null;
    }
    if (this.context) {
      if (this.ownsContext) {
        void this.context.close().catch(() => {});
      }
      this.context = null;
    }
    this.pendingAudio = null;
    this.stagingPlanes = [];
    this.stagingCapacity = 0;
    this.baseMediaSeconds = null;
    this.baseContextTime = 0;
    this.clockEpochs = [];
    this.scheduledUntil = 0;
    this.discardedAudioSeconds = 0;
    this.scheduledAudioBatches = 0;
    this.discardedAudioBatches = 0;
    this.configured = false;
  }
}

// --- Zero-Copy WebGL2 YUV420P Renderer with Aspect Mode & Optional GPU CRT Scanlines ---
class YuvRenderer {
  private gl: WebGLRenderingContext | WebGL2RenderingContext;
  private gl2: WebGL2RenderingContext | null;
  private textures: WebGLTexture[];
  private textureSizes: Array<[number, number] | null> = [null, null, null];
  private scratchPlanes: Array<Uint8Array | null> = [null, null, null];
  private isHdUniform: WebGLUniformLocation | null;
  private crtUniform: WebGLUniformLocation | null;
  private heightUniform: WebGLUniformLocation | null;
  private lastIsHd: boolean | null = null;
  private viewportKey = "";
  private cssWidth = 0;
  private cssHeight = 0;
  private aspectMode: AspectMode = "fit";
  private verticalAlign: "center" | "top" = "center";
  private crtEnabled = true;
  private resizeObserver: ResizeObserver | null = null;
  readonly backend: "GL2" | "GL1";

  constructor(private canvas: HTMLCanvasElement) {
    const attrs: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    };
    const gl2 = canvas.getContext("webgl2", attrs);
    const gl = gl2 ?? canvas.getContext("webgl", attrs);
    if (!gl) throw new Error("WebGL unavailable");
    this.gl = gl;
    this.gl2 = gl2;
    this.backend = gl2 ? "GL2" : "GL1";

    this.cssWidth = canvas.clientWidth;
    this.cssHeight = canvas.clientHeight;
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        this.cssWidth = entry.contentRect.width;
        this.cssHeight = entry.contentRect.height;
        this.viewportKey = "";
      });
      this.resizeObserver.observe(canvas);
    }

    const vertex = `
      attribute vec2 aPos;
      varying vec2 vUV;
      void main() {
        vUV = (aPos + 1.0) * 0.5;
        vUV.y = 1.0 - vUV.y;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;
    const fragment = `
      precision mediump float;
      varying vec2 vUV;
      uniform sampler2D yTex;
      uniform sampler2D uTex;
      uniform sampler2D vTex;
      uniform float uIsHd;
      uniform float uCrt;
      uniform float uOutHeight;
      void main() {
        float y = (texture2D(yTex, vUV).r - 0.062745) * 1.164384;
        float u = (texture2D(uTex, vUV).r - 0.501961) * 1.138393;
        float v = (texture2D(vTex, vUV).r - 0.501961) * 1.138393;
        vec3 rgb601 = vec3(
          y + 1.402 * v,
          y - 0.344136 * u - 0.714136 * v,
          y + 1.772 * u
        );
        vec3 rgb709 = vec3(
          y + 1.5748 * v,
          y - 0.187324 * u - 0.468124 * v,
          y + 1.8556 * u
        );
        vec3 rgb = mix(rgb601, rgb709, uIsHd);
        if (uCrt > 0.5) {
          float line = sin(vUV.y * min(uOutHeight, 480.0) * 3.14159265);
          float scan = 1.0 - 0.09 * (0.5 - 0.5 * line);
          vec2 edge = vUV * (1.0 - vUV);
          float vig = clamp(pow(edge.x * edge.y * 18.0, 0.14), 0.78, 1.0);
          rgb *= scan * vig;
        }
        gl_FragColor = vec4(rgb, 1.0);
      }
    `;

    const compileShader = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("Could not create WebGL shader");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader) || "WebGL shader compile failed");
      }
      return shader;
    };

    const program = gl.createProgram();
    if (!program) throw new Error("Could not create WebGL program");
    gl.attachShader(program, compileShader(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "WebGL program link failed");
    }
    gl.useProgram(program);
    this.isHdUniform = gl.getUniformLocation(program, "uIsHd");
    this.crtUniform = gl.getUniformLocation(program, "uCrt");
    this.heightUniform = gl.getUniformLocation(program, "uOutHeight");
    if (this.crtUniform) gl.uniform1f(this.crtUniform, this.crtEnabled ? 1.0 : 0.0);

    const buffer = gl.createBuffer();
    if (!buffer) throw new Error("Could not create WebGL buffer");
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const makeTexture = (unit: number, uniform: string): WebGLTexture => {
      const texture = gl.createTexture();
      if (!texture) throw new Error("Could not create WebGL texture");
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(program, uniform), unit);
      return texture;
    };

    this.textures = [makeTexture(0, "yTex"), makeTexture(1, "uTex"), makeTexture(2, "vTex")];
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  setAspectMode(mode: AspectMode): void {
    this.aspectMode = mode;
    this.viewportKey = "";
  }

  setVerticalAlign(align: "center" | "top"): void {
    if (this.verticalAlign !== align) {
      this.verticalAlign = align;
      this.viewportKey = "";
    }
  }

  setCrtEnabled(enabled: boolean): void {
    this.crtEnabled = enabled;
    if (this.crtUniform) this.gl.uniform1f(this.crtUniform, enabled ? 1.0 : 0.0);
  }

  private packPlaneWebGL1(frame: any, index: number, width: number, height: number, layout: any): Uint8Array {
    if (layout.stride === width) {
      return frame.data.subarray(layout.offset, layout.offset + width * height);
    }
    const needed = width * height;
    let out = this.scratchPlanes[index];
    if (!out || out.byteLength !== needed) {
      out = new Uint8Array(needed);
      this.scratchPlanes[index] = out;
    }
    const src: Uint8Array = frame.data;
    const baseOffset: number = layout.offset;
    const stride: number = layout.stride;
    for (let y = 0; y < height; y++) {
      const rowStart = baseOffset + y * stride;
      out.set(src.subarray(rowStart, rowStart + width), y * width);
    }
    return out;
  }

  private uploadPlane(frame: any, unit: number, width: number, height: number): void {
    const layout = frame.layout?.[unit];
    if (!layout) throw new Error(`Decoded frame missing YUV plane ${unit}`);

    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[unit]);

    const oldSize = this.textureSizes[unit];
    const resized = !oldSize || oldSize[0] !== width || oldSize[1] !== height;

    if (this.gl2) {
      const gl2 = this.gl2;
      const requiredBytes = height > 0 ? (height - 1) * layout.stride + width : 0;
      const endOffset = Math.min(
        frame.data.byteLength,
        layout.offset + Math.max(requiredBytes, layout.stride * height),
      );
      const data = frame.data.subarray(layout.offset, endOffset);
      gl2.pixelStorei(gl2.UNPACK_ROW_LENGTH, layout.stride === width ? 0 : layout.stride);
      if (resized) {
        gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.R8, width, height, 0, gl2.RED, gl2.UNSIGNED_BYTE, data);
        this.textureSizes[unit] = [width, height];
      } else {
        gl2.texSubImage2D(gl2.TEXTURE_2D, 0, 0, 0, width, height, gl2.RED, gl2.UNSIGNED_BYTE, data);
      }
      return;
    }

    const data = this.packPlaneWebGL1(frame, unit, width, height, layout);
    if (resized) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, width, height, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
      this.textureSizes[unit] = [width, height];
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
    }
  }

  render(frame: any): void {
    if (frame.format !== 0 && frame.format !== 12) {
      throw new Error(`Unsupported pixel format ${frame.format} (expected YUV420P/YUVJ420P)`);
    }

    const width = frame.width as number;
    const height = frame.height as number;
    const chromaWidth = width >> 1;
    const chromaHeight = height >> 1;

    this.uploadPlane(frame, 0, width, height);
    this.uploadPlane(frame, 1, chromaWidth, chromaHeight);
    this.uploadPlane(frame, 2, chromaWidth, chromaHeight);

    const isHd = height >= 720;
    if (isHd !== this.lastIsHd && this.isHdUniform) {
      this.gl.uniform1f(this.isHdUniform, isHd ? 1.0 : 0.0);
      this.lastIsHd = isHd;
    }

    if (this.cssWidth <= 0 || this.cssHeight <= 0) {
      this.cssWidth = this.canvas.clientWidth;
      this.cssHeight = this.canvas.clientHeight;
    }
    const pixelWidth = Math.max(1, Math.round(this.cssWidth));
    const pixelHeight = Math.max(1, Math.round(this.cssHeight));
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
      this.viewportKey = "";
    }

    const effectiveAspect = this.aspectMode === "4:3" ? 4 / 3 : width / height;
    const canvasAspect = pixelWidth / pixelHeight;
    let outputWidth: number;
    let outputHeight: number;
    if (this.aspectMode === "fill") {
      if (canvasAspect > effectiveAspect) {
        outputWidth = pixelWidth;
        outputHeight = Math.round(pixelWidth / effectiveAspect);
      } else {
        outputHeight = pixelHeight;
        outputWidth = Math.round(pixelHeight * effectiveAspect);
      }
    } else {
      if (canvasAspect > effectiveAspect) {
        outputHeight = pixelHeight;
        outputWidth = Math.round(pixelHeight * effectiveAspect);
      } else {
        outputWidth = pixelWidth;
        outputHeight = Math.round(pixelWidth / effectiveAspect);
      }
    }

    const x = Math.floor((pixelWidth - outputWidth) / 2);
    const y =
      this.verticalAlign === "top" && outputHeight <= pixelHeight
        ? pixelHeight - outputHeight
        : Math.floor((pixelHeight - outputHeight) / 2);
    const viewportKey = `${x},${y},${outputWidth},${outputHeight},${pixelWidth},${pixelHeight}`;

    const gl = this.gl;
    if (viewportKey !== this.viewportKey) {
      gl.viewport(0, 0, pixelWidth, pixelHeight);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.viewport(x, y, outputWidth, outputHeight);
      if (this.heightUniform) gl.uniform1f(this.heightUniform, outputHeight);
      this.viewportKey = viewportKey;
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  clear(): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.viewportKey = "";
  }
}

// --- Web Audio Bump Music / Overlay Player ---
export class BumpAudioPlayer {
  private context: AudioContext | null = null;
  private ownsContext = true;
  private gain: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private currentId: string | null = null;
  private abort: AbortController | null = null;
  private muted = false;
  private volume = 0.3;

  constructor(private readonly getSharedContext?: () => AudioContext | null) {}

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gain && this.context) {
      this.gain.gain.setValueAtTime(muted ? 0 : this.volume, this.context.currentTime);
    }
  }

  async play(id: string, url: string, offsetSec: number, volume: number): Promise<void> {
    if (this.currentId === id) return;
    this.stop();
    this.currentId = id;
    this.volume = volume;
    const ctrl = new AbortController();
    this.abort = ctrl;

    try {
      const shared = this.getSharedContext?.() ?? null;
      const ContextCtor = (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
      if (!shared && !ContextCtor) return;
      const ctx = shared ?? (new ContextCtor() as AudioContext);
      this.ownsContext = !shared;
      const gain = ctx.createGain();
      gain.gain.value = this.muted ? 0 : volume;
      gain.connect(ctx.destination);
      this.context = ctx;
      this.gain = gain;
      void ctx.resume().catch(() => {});

      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok || ctrl.signal.aborted) return;
      const buf = await ctx.decodeAudioData(await resp.arrayBuffer());
      if (ctrl.signal.aborted || this.currentId !== id) return;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(gain);
      const startOff = buf.duration > 0 ? offsetSec % buf.duration : 0;
      src.start(0, Math.max(0, startOff));
      this.source = src;
    } catch {
      // Bump music is optional; never break playback if an audio cue fails.
    }
  }

  stop(): void {
    this.currentId = null;
    this.abort?.abort();
    this.abort = null;
    if (this.source) {
      try {
        this.source.stop();
        this.source.disconnect();
      } catch {
        // Best effort.
      }
      this.source = null;
    }
    if (this.gain) {
      try {
        this.gain.disconnect();
      } catch {
        // Best effort.
      }
      this.gain = null;
    }
    if (this.context) {
      if (this.ownsContext) {
        void this.context.close().catch(() => {});
      }
      this.context = null;
    }
  }

  unlock(): void {
    if (this.context && this.context.state !== "running") {
      void this.context.resume().catch(() => {});
    }
  }
}

export type LoadMp4Options = {
  startOffsetSec?: number;
  moovHint?: number;
  gainDb?: number;
  /** Separate AAC/M4A audio file (YouTube DASH): audio samples are Range-streamed
   *  from this URL instead of the video file's own audio track. */
  audioUrl?: string;
  onStatus?: (telemetry: PlayerTelemetry) => void;
  onEnded?: () => void;
};

// --- Seekable Progressive MP4 WASM + WebGL2 + PLL Player ---
export class WasmMp4Player {
  private renderer: YuvRenderer | null = null;
  private libav: any = null;
  private sharedAudioContext: AudioContext | null = null;
  private audio: NativeAacAudio | null = null;
  private generation = 0;
  private isPaused = false;
  private isMuted = false;
  private aspectMode: AspectMode = "fit";
  private verticalAlign: "center" | "top" = "center";
  private crtEnabled = true;
  private abortController: AbortController | null = null;
  private wakeDecode: (() => void) | null = null;
  private wakeAudio: (() => void) | null = null;
  private onAudioStateChangeCb: ((suspended: boolean) => void) | null = null;
  private onAudioUnlockActive: (() => void) | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  onAudioStateChange(cb: (suspended: boolean) => void): void {
    this.onAudioStateChangeCb = cb;
  }

  getAudioContext(): AudioContext | null {
    return this.ensureAudioContext();
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.sharedAudioContext && this.sharedAudioContext.state !== "closed") {
      return this.sharedAudioContext;
    }
    const ContextCtor = (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
    if (!ContextCtor) return null;
    try {
      const ctx = new ContextCtor({ latencyHint: "interactive" }) as AudioContext;
      ctx.addEventListener("statechange", () => {
        const suspended = ctx.state === "suspended";
        this.onAudioStateChangeCb?.(suspended);
        if (ctx.state === "running") {
          this.onAudioUnlockActive?.();
        }
      });
      this.sharedAudioContext = ctx;
      return ctx;
    } catch {
      return null;
    }
  }

  /** Call synchronously inside any user click/tap/keydown gesture to permanently unlock Web Audio. */
  unlockAudio(): void {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    if (ctx.state !== "running") {
      void ctx
        .resume()
        .then(() => {
          this.onAudioStateChangeCb?.(ctx.state === "suspended");
          if (ctx.state === "running") {
            this.onAudioUnlockActive?.();
          }
        })
        .catch(() => {});
    } else {
      this.onAudioStateChangeCb?.(false);
    }
  }

  get isAudioSuspended(): boolean {
    return !!this.sharedAudioContext && this.sharedAudioContext.state === "suspended";
  }

  /** True only when browser autoplay policy is holding Web Audio suspended (not when user paused or muted). */
  get needsAudioUnlock(): boolean {
    return !this.isPaused && !this.isMuted && this.isAudioSuspended;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  get muted(): boolean {
    return this.isMuted;
  }

  play(): void {
    this.isPaused = false;
    this.unlockAudio();
    this.audio?.resume();
    this.wakeAudio?.();
    this.wakeDecode?.();
  }

  pause(): void {
    this.isPaused = true;
    this.audio?.suspend();
  }

  toggle(): void {
    if (this.isPaused) this.play();
    else this.pause();
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (!muted) this.unlockAudio();
    this.audio?.setMuted(muted);
  }

  setAspectMode(mode: AspectMode): void {
    this.aspectMode = mode;
    this.renderer?.setAspectMode(mode);
  }

  setVerticalAlign(align: "center" | "top"): void {
    this.verticalAlign = align;
    this.renderer?.setVerticalAlign(align);
  }

  setCrtEnabled(enabled: boolean): void {
    this.crtEnabled = enabled;
    this.renderer?.setCrtEnabled(enabled);
  }

  stop(): void {
    this.generation++;
    this.isPaused = false;
    this.abortController?.abort();
    this.abortController = null;
    this.wakeDecode?.();
    this.wakeDecode = null;
    this.wakeAudio?.();
    this.wakeAudio = null;
    this.onAudioUnlockActive = null;
    this.audio?.stop();
    this.audio = null;
    this.renderer?.clear();
    if (this.libav?.terminate) {
      try {
        this.libav.terminate();
      } catch {
        // Best effort.
      }
    }
    this.libav = null;
  }

  async loadMp4(url: string, opts: LoadMp4Options = {}): Promise<void> {
    this.stop();
    const generation = this.generation;
    const abortController = new AbortController();
    this.abortController = abortController;
    const { signal } = abortController;
    const emit = (t: PlayerTelemetry) => {
      if (generation === this.generation) opts.onStatus?.(t);
    };

    // Reuse the shared AudioContext so once unlocked by any tap, all channel switches play sound immediately
    const sharedCtx = this.ensureAudioContext();
    this.audio = new NativeAacAudio(this.isMuted, opts.gainDb ?? 0, sharedCtx);
    this.onAudioStateChangeCb?.(this.isAudioSuspended);
    emit({ phase: "loading", message: "Loading WASM H.264 decoder…" });

    await loadLibAV();
    if (generation !== this.generation || signal.aborted) return;

    const factory = window.LibAV?.LibAV;
    if (!factory) throw new Error("libav.js loaded without LibAV factory");

    if (!this.renderer) {
      this.renderer = new YuvRenderer(this.canvas);
      this.renderer.setAspectMode(this.aspectMode);
      this.renderer.setVerticalAlign(this.verticalAlign);
      this.renderer.setCrtEnabled(this.crtEnabled);
    }

    const [libav, index, audioIndex] = await Promise.all([
      factory(),
      loadMp4Index(url, opts.moovHint, signal).catch((err) => {
        if (generation !== this.generation || signal.aborted) return null as unknown as ParsedMp4Index;
        throw err;
      }),
      opts.audioUrl
        ? loadMp4Index(opts.audioUrl, undefined, signal).catch((err) => {
            if (generation !== this.generation || signal.aborted) return null as unknown as ParsedMp4Index;
            throw err;
          })
        : Promise.resolve(null),
    ]);

    if (generation !== this.generation || signal.aborted || !index) {
      libav?.terminate?.();
      return;
    }
    this.libav = libav;

    const targetStartSec = Math.max(
      0,
      Math.min(opts.startOffsetSec ?? 0, Math.max(0, index.durationSec - 1)),
    );

    // DASH mode (opts.audioUrl): the audio track lives in a separate M4A file.
    const audioTrack = audioIndex?.audio ?? index.audio;
    if (audioTrack && this.audio) {
      await this.audio.configureFromTrack(audioTrack);
    } else if (this.audio) {
      this.audio.disable("no audio track");
    }
    if (generation !== this.generation || signal.aborted) return;

    // 10 kHz timebase (0.1 ms precision) stays positive signed 32-bit for 59+ hours
    const TIMEBASE_DEN = 10_000;
    const [, codecContext, packet, frame] = await libav.ff_init_decoder("h264", {
      time_base: [1, TIMEBASE_DEN],
    });
    if (generation !== this.generation || signal.aborted) return;

    const reader = new RangeChunkReader(url, index.fileSize, signal);
    // Each file gets its own sliding-window Range reader (DASH video and audio differ).
    const audioReader =
      audioIndex && opts.audioUrl
        ? new RangeChunkReader(opts.audioUrl, audioIndex.fileSize, signal)
        : reader;
    const videoTrack = index.video;

    let videoIdx = findKeyframeAtOrBefore(videoTrack, targetStartSec);
    const actualStartSec = videoIdx < videoTrack.count ? videoTrack.ptsSec[videoIdx] : targetStartSec;
    let audioIdx = audioTrack ? findAudioSampleAtOrAfter(audioTrack, Math.max(0, actualStartSec - 0.05)) : 0;

    // Prefetch the initial 3 media blocks (1.5 MiB) immediately for stall-free startup
    if (videoIdx < videoTrack.count) {
      const startByte = videoTrack.offsets[videoIdx];
      reader.prefetch(startByte);
      reader.prefetch(startByte + 512 * 1024);
      reader.prefetch(startByte + 1024 * 1024);
    }

    const keySet = new Set<number>();
    for (let i = 0; i < videoTrack.keyIndices.length; i++) {
      keySet.add(videoTrack.keyIndices[i]);
    }

    const seekLabel =
      actualStartSec > 1
        ? `Tuning ${Math.floor(actualStartSec / 60)}:${String(Math.floor(actualStartSec % 60)).padStart(2, "0")}…`
        : "Tuning stream…";
    emit({ phase: "seeking", backend: this.renderer.backend, message: seekLabel });

    // --- Direct Hardware Audio-Master-Clock Presentation State (Zero Rubber-Banding) ---
    let decodedFrames = 0;
    let presentedFrames = 0;
    let droppedFrames = 0;
    let heldFrames = 0;
    let decodeMs = 0;
    let lastMediaSeconds: number | null = null;
    let lastPresentedMediaSec: number | null = null;
    let audioSyncedOnce = !this.isAudioSuspended;
    let estimatedFrameMs = 1000 / 29.97;
    let vblankMsEma = 1000 / 60;
    let avDriftMs = 0;
    let avDriftEma = 0;
    let hasDriftSample = false;
    let resumeWaitStartedAt: number | null = null;
    let lastStatusAt = 0;
    let lastRafTimestamp: number | null = null;
    let renderMsEma = 0;
    let syncState: "waiting" | "armed" | "running" = "waiting";
    let videoStartWallMs: number | null = null;
    let syncWaitStartedAt: number | null = null;
    let wallBaseMediaSec = actualStartSec;
    let wallBaseWallMs = performance.now();
    let pausedWallAt: number | null = null;
    let pendingKeyframeJumpSec: number | null = null;
    let lastKeyframeJumpAt = 0;
    let streamEof = false;
    let endedNotified = false;

    const VIDEO_QUEUE_TARGET = 24;
    const AUDIO_BUFFER_TARGET_SEC = 2.2;
    const KEYFRAME_SKIP_BEHIND_SEC = 1.4;

    type QueuedVideoFrame = { frame: any; mediaSeconds: number };
    const frameQueue: QueuedVideoFrame[] = [];
    const presentationTimes: number[] = [];

    // If AudioContext unlocks via user tap after video already began playing,
    // clear stale suspended audio buffers and cleanly re-anchor with hardware DSP lead time.
    this.onAudioUnlockActive = () => {
      if (generation !== this.generation || audioSyncedOnce) return;
      audioSyncedOnce = true;
      if (!audioTrack || !this.audio) return;
      if (syncState === "running" || syncState === "armed") {
        const anchorMedia = lastPresentedMediaSec ?? frameQueue[0]?.mediaSeconds ?? actualStartSec;
        const leadMs = this.audio.recommendedLeadMs();
        const anchorWallMs = performance.now() + leadMs;
        this.audio.clearScheduledSources();
        audioIdx = findAudioSampleAtOrAfter(audioTrack, Math.max(0, anchorMedia));
        this.audio.setMasterClock(anchorMedia, anchorWallMs);
        wallBaseMediaSec = anchorMedia;
        wallBaseWallMs = anchorWallMs;
        avDriftMs = 0;
        avDriftEma = 0;
        hasDriftSample = false;
        resumeWaitStartedAt = null;
        this.wakeAudio?.();
        this.wakeDecode?.();
      }
    };

    const waitForWork = (maxMs: number): Promise<void> => {
      if (generation !== this.generation || signal.aborted) return Promise.resolve();
      return new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (this.wakeDecode === done) this.wakeDecode = null;
          resolve();
        };
        const timer = setTimeout(done, maxMs);
        this.wakeDecode = done;
      });
    };

    const waitForAudioWork = (maxMs: number): Promise<void> => {
      if (generation !== this.generation || signal.aborted) return Promise.resolve();
      return new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (this.wakeAudio === done) this.wakeAudio = null;
          resolve();
        };
        const timer = setTimeout(done, maxMs);
        this.wakeAudio = done;
      });
    };

    const present = (timestamp: number): void => {
      if (generation !== this.generation) return;

      if (lastRafTimestamp === null) lastRafTimestamp = timestamp;
      const rafDelta = timestamp - lastRafTimestamp;
      lastRafTimestamp = timestamp;
      if (rafDelta >= 4 && rafDelta <= 50) {
        vblankMsEma = vblankMsEma * 0.9 + rafDelta * 0.1;
      }
      const now = performance.now();

      // Track pause duration cleanly so silent/fallback wall-clock never leaps on resume
      if (this.isPaused) {
        if (pausedWallAt === null) pausedWallAt = now;
        requestAnimationFrame(present);
        return;
      } else if (pausedWallAt !== null) {
        wallBaseWallMs += now - pausedWallAt;
        pausedWallAt = null;
      }

      if (frameQueue.length && syncState === "waiting") {
        if (syncWaitStartedAt === null) syncWaitStartedAt = now;
        const headMediaSeconds = frameQueue[0].mediaSeconds;
        const audioSuspended = !!this.audio?.isSuspended;
        const audioReady =
          !audioTrack ||
          audioSuspended ||
          this.audio?.readyForVideo(headMediaSeconds, 0.35);
        const timedOut = now - syncWaitStartedAt >= 3500;

        if (audioReady || timedOut) {
          const leadMs =
            audioReady && audioTrack && !audioSuspended ? (this.audio?.recommendedLeadMs() ?? 260) : 50;
          videoStartWallMs = now + leadMs;
          wallBaseMediaSec = headMediaSeconds;
          wallBaseWallMs = videoStartWallMs;
          if (!audioSuspended) {
            this.audio?.setMasterClock(headMediaSeconds, videoStartWallMs);
            audioSyncedOnce = true;
          }
          syncState = "armed";
          this.wakeAudio?.();
        }
      }

      if (syncState === "armed" && videoStartWallMs !== null) {
        if (now + vblankMsEma * 0.5 >= videoStartWallMs) {
          syncState = "running";
        }
      }

      const waitingForAudioResume =
        audioSyncedOnce &&
        syncState === "running" &&
        !!audioTrack &&
        !!this.audio &&
        !this.audio.isClockRunning;
      if (waitingForAudioResume) {
        if (resumeWaitStartedAt === null) resumeWaitStartedAt = now;
      } else {
        resumeWaitStartedAt = null;
      }
      const audioResumeBlocked = waitingForAudioResume && now - (resumeWaitStartedAt ?? now) < 1500;

      if (!audioResumeBlocked && syncState === "running") {
        // Compute exact master media clock from hardware speaker output (or monotonic wall clock if silent)
        const audioMasterSec =
          audioTrack && this.audio?.hasMasterClock && this.audio.isClockRunning
            ? this.audio.currentMediaSeconds(now)
            : null;
        let masterMediaSec: number;
        if (audioMasterSec !== null && Number.isFinite(audioMasterSec)) {
          masterMediaSec = audioMasterSec;
          wallBaseMediaSec = audioMasterSec;
          wallBaseWallMs = now;
        } else {
          masterMediaSec = wallBaseMediaSec + (now - wallBaseWallMs) / 1000;
        }

        // Nearest-vblank scanout horizon: present a frame if its PTS falls before midpoint to next refresh
        const targetMediaSec = masterMediaSec + (vblankMsEma * 0.5) / 1000;

        if (frameQueue.length) {
          const newest = frameQueue[frameQueue.length - 1];
          // Severe cellular starvation recovery: if even the newest decoded frame is >1.4s behind audio,
          // jump straight to the next H.264 IDR keyframe instead of decoding stale frames in slow motion.
          if (
            masterMediaSec - newest.mediaSeconds > KEYFRAME_SKIP_BEHIND_SEC &&
            now - lastKeyframeJumpAt > 2500
          ) {
            pendingKeyframeJumpSec = masterMediaSec + 0.25;
            lastKeyframeJumpAt = now;
            this.wakeDecode?.();
          }

          if (frameQueue[0].mediaSeconds <= targetMediaSec) {
            // Immediately discard any frames superseded by the hardware clock — zero drift buildup, zero rubber-banding
            while (frameQueue.length > 1 && frameQueue[1].mediaSeconds <= targetMediaSec) {
              frameQueue.shift();
              droppedFrames++;
            }

            const queued = frameQueue.shift()!;
            this.wakeDecode?.();

            const renderStart = performance.now();
            try {
              this.renderer!.render(queued.frame);
            } catch (err) {
              emit({
                phase: "error",
                message: `Render error: ${err instanceof Error ? err.message : String(err)}`,
              });
              return;
            }
            const renderMs = performance.now() - renderStart;
            renderMsEma = renderMsEma ? renderMsEma * 0.9 + renderMs * 0.1 : renderMs;
            presentedFrames++;
            lastPresentedMediaSec = queued.mediaSeconds;

            const presentedAt = performance.now();
            presentationTimes.push(presentedAt);
            while (presentationTimes.length > 2 && presentationTimes[0] < presentedAt - 5000) {
              presentationTimes.shift();
            }

            const liveAudioNow =
              audioTrack && this.audio?.hasMasterClock && this.audio.isClockRunning
                ? this.audio.currentMediaSeconds(presentedAt)
                : null;
            if (liveAudioNow !== null) {
              avDriftMs = (queued.mediaSeconds - liveAudioNow) * 1000;
              avDriftEma = hasDriftSample ? avDriftEma * 0.8 + avDriftMs * 0.2 : avDriftMs;
              hasDriftSample = true;
            }

            if (presentedFrames === 1 || presentedAt - lastStatusAt >= 1000) {
              lastStatusAt = presentedAt;
              const windowMs =
                presentationTimes.length > 1
                  ? presentationTimes[presentationTimes.length - 1] - presentationTimes[0]
                  : 0;
              const displayFps = windowMs > 0 ? ((presentationTimes.length - 1) * 1000) / windowMs : 0;
              const decodeFps = decodeMs > 0 ? decodedFrames / (decodeMs / 1000) : 0;
              const sourceFps = estimatedFrameMs > 0 ? 1000 / estimatedFrameMs : 0;
              const a = this.audio?.audioStats;

              emit({
                phase: "playing",
                backend: this.renderer?.backend,
                width: queued.frame.width,
                height: queued.frame.height,
                displayFps,
                sourceFps,
                decodeFps,
                renderMs: renderMsEma,
                droppedFrames,
                heldFrames,
                avDriftMs,
                avDriftEma,
                audioAheadMs: a?.aheadMs ?? 0,
                audioDiscardedMs: a?.discardedMs ?? 0,
                cachedBlocks: reader.cachedBlockCount,
                mediaSeconds: queued.mediaSeconds,
                message: `${this.renderer?.backend ?? "GL"} · ${queued.frame.width}×${queued.frame.height} · ${displayFps.toFixed(1)} fps (dec ${decodeFps.toFixed(0)}) · render ${renderMsEma.toFixed(1)}ms · AV ${avDriftEma >= 0 ? "+" : ""}${avDriftEma.toFixed(0)}ms · drop ${droppedFrames} · buf ${reader.cachedBlockCount}×512K · ${this.audio?.status ?? "muted"}`,
              });
            }
          } else if (frameQueue[0].mediaSeconds - masterMediaSec > 0.25) {
            heldFrames++;
          }
        }
      }

      if (streamEof && !frameQueue.length && !endedNotified) {
        endedNotified = true;
        emit({ phase: "ended", message: "Program finished" });
        opts.onEnded?.();
        return;
      }

      requestAnimationFrame(present);
    };
    requestAnimationFrame(present);

    // --- Independent Concurrent Audio Feed Pump (Never Starves Behind Heavy H.264 WASM Decodes) ---
    const audioPump = async (): Promise<void> => {
      if (!audioTrack || !this.audio) return;
      while (generation === this.generation && !signal.aborted && audioIdx < audioTrack.count) {
        if (this.isPaused || this.audio.isSuspended) {
          await waitForAudioWork(120);
          continue;
        }
        const audioAhead = this.audio.bufferedAheadSeconds;
        const needsPreroll =
          syncState === "waiting" &&
          !this.audio.readyForVideo(actualStartSec, 0.5) &&
          this.audio.decoderQueueSize < 32;
        const needsMoreAudio =
          needsPreroll ||
          (syncState !== "waiting" &&
            audioAhead < AUDIO_BUFFER_TARGET_SEC &&
            this.audio.decoderQueueSize < 32);

        if (!needsMoreAudio) {
          await waitForAudioWork(60);
          continue;
        }

        let fed = 0;
        while (fed < 24 && audioIdx < audioTrack.count && generation === this.generation && !signal.aborted) {
          if (this.isPaused || this.audio.isSuspended) break;
          const expectedAudioIdx = audioIdx;
          const off = audioTrack.offsets[expectedAudioIdx];
          const sz = audioTrack.sizes[expectedAudioIdx];
          const pts = audioTrack.ptsSec[expectedAudioIdx];
          const nextPts =
            expectedAudioIdx + 1 < audioTrack.count
              ? audioTrack.ptsSec[expectedAudioIdx + 1]
              : pts + 1024 / audioTrack.sampleRate;
          const raw = await audioReader.read(off, sz);
          if (generation !== this.generation || signal.aborted) break;
          // If audioIdx was re-anchored by unlock while awaiting network, discard stale sample
          if (audioIdx !== expectedAudioIdx) break;
          this.audio.decodeSample(raw, pts, Math.max(0.001, nextPts - pts));
          audioIdx++;
          fed++;
        }
      }
    };
    void audioPump().catch(() => {});

    // --- Main H.264 WASM Video Decode Loop ---
    const enqueueDecoded = (frames: any[]): void => {
      decodedFrames += frames.length;
      for (const decoded of frames) {
        if (generation !== this.generation) return;
        const ptsTicks = frameTimestamp(libav, decoded);
        const tbNum = decoded.time_base_num || 1;
        const tbDen = decoded.time_base_den || TIMEBASE_DEN;
        let mediaSeconds = ptsTicks !== null && tbDen ? (ptsTicks * tbNum) / tbDen : null;

        if (mediaSeconds !== null && Number.isFinite(mediaSeconds)) {
          if (lastMediaSeconds !== null) {
            const deltaMs = (mediaSeconds - lastMediaSeconds) * 1000;
            if (deltaMs >= 4 && deltaMs <= 250) {
              estimatedFrameMs = estimatedFrameMs * 0.85 + deltaMs * 0.15;
            }
          }
          lastMediaSeconds = mediaSeconds;
        } else {
          mediaSeconds = (lastMediaSeconds ?? actualStartSec) + estimatedFrameMs / 1000;
          lastMediaSeconds = mediaSeconds;
        }
        frameQueue.push({ frame: decoded, mediaSeconds });
      }
    };

    let sentFirstVideoPacket = false;
    let flushedDecoder = false;

    while (generation === this.generation && !signal.aborted) {
      while (this.isPaused && generation === this.generation && !signal.aborted) {
        await waitForWork(200);
      }
      if (generation !== this.generation || signal.aborted) break;

      // Handle severe cellular starvation keyframe leap cleanly
      if (pendingKeyframeJumpSec !== null) {
        const jumpSec = pendingKeyframeJumpSec;
        pendingKeyframeJumpSec = null;
        const targetKeyIdx = findKeyframeAtOrBefore(videoTrack, jumpSec);
        if (targetKeyIdx > videoIdx && targetKeyIdx < videoTrack.count) {
          droppedFrames += frameQueue.length;
          frameQueue.length = 0;
          videoIdx = targetKeyIdx;
          sentFirstVideoPacket = false; // Re-inject SPS/PPS cleanly on the IDR keyframe
          lastMediaSeconds = null;
          reader.prefetch(videoTrack.offsets[videoIdx]);
          reader.prefetch(videoTrack.offsets[videoIdx] + 512 * 1024);
        }
      }

      let didWork = false;

      // Decode H.264 video in small 3-packet batches up to 24 frames (~0.8s cushion)
      if (videoIdx < videoTrack.count && frameQueue.length < VIDEO_QUEUE_TARGET) {
        const batch: any[] = [];

        for (let b = 0; b < 3 && videoIdx < videoTrack.count; b++) {
          const off = videoTrack.offsets[videoIdx];
          const sz = videoTrack.sizes[videoIdx];
          const ptsSec = videoTrack.ptsSec[videoIdx];
          const dtsSec = videoTrack.dtsSec[videoIdx];
          const isKey = !sentFirstVideoPacket || keySet.has(videoIdx);
          const raw = await reader.read(off, sz);
          if (generation !== this.generation || signal.aborted) break;

          const annexB = avccToAnnexB(
            raw,
            videoTrack.naluLengthSize,
            isKey ? videoTrack.spsPpsAnnexB : undefined,
          );
          sentFirstVideoPacket = true;
          batch.push({
            data: annexB,
            pts: Math.round(ptsSec * TIMEBASE_DEN),
            ptshi: 0,
            dts: Math.round(dtsSec * TIMEBASE_DEN),
            dtshi: 0,
            time_base_num: 1,
            time_base_den: TIMEBASE_DEN,
            flags: isKey ? 1 : 0,
          });
          videoIdx++;
        }

        if (generation !== this.generation || signal.aborted) break;
        if (batch.length) {
          const decodeStart = performance.now();
          const frames = await libav.ff_decode_multi(codecContext, packet, frame, batch, {
            fin: false,
            ignoreErrors: true,
            copyoutFrame: "video",
          });
          decodeMs += performance.now() - decodeStart;
          if (generation !== this.generation || signal.aborted) break;
          enqueueDecoded(frames);
          didWork = true;
        }
      }

      // Flush decoder at EOF
      if (videoIdx >= videoTrack.count) {
        if (!flushedDecoder) {
          flushedDecoder = true;
          const decodeStart = performance.now();
          const frames = await libav.ff_decode_multi(codecContext, packet, frame, [], {
            fin: true,
            ignoreErrors: true,
            copyoutFrame: "video",
          });
          decodeMs += performance.now() - decodeStart;
          if (generation !== this.generation || signal.aborted) break;
          enqueueDecoded(frames);
          streamEof = true;
        }
        if (!frameQueue.length) break;
      }

      if (!didWork) {
        await waitForWork(25);
      }
    }
  }
}
