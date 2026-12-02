// Pure-TypeScript ISO BMFF (MP4) moov sample-table parser, AVCC-to-Annex-B converter,
// and sliding-window HTTP Range reader for instant mid-file seeking into Internet Archive MP4s.

export type Mp4SampleTable = {
  count: number;
  timescale: number;
  durationSec: number;
  offsets: Float64Array;
  sizes: Uint32Array;
  dtsSec: Float64Array;
  ptsSec: Float64Array;
  keyIndices: Uint32Array; // 0-based sample indices of sync frames
};

export type Mp4VideoTrack = Mp4SampleTable & {
  width: number;
  height: number;
  codec: string;
  avcC: Uint8Array;
  naluLengthSize: number;
  spsPpsAnnexB: Uint8Array;
};

export type Mp4AudioTrack = Mp4SampleTable & {
  channels: number;
  sampleRate: number;
  audioObjectType: number;
  codec: string;
  audioSpecificConfig: Uint8Array;
};

export type ParsedMp4Index = {
  fileSize: number;
  durationSec: number;
  video: Mp4VideoTrack;
  audio: Mp4AudioTrack | null;
};

function readU16(buf: Uint8Array, pos: number): number {
  return ((buf[pos] << 8) | buf[pos + 1]) >>> 0;
}

function readU32(buf: Uint8Array, pos: number): number {
  return (((buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3]) >>> 0);
}

function readI32(buf: Uint8Array, pos: number): number {
  return (buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3];
}

function readU64(buf: Uint8Array, pos: number): number {
  return readU32(buf, pos) * 4294967296 + readU32(buf, pos + 4);
}

function readI64(buf: Uint8Array, pos: number): number {
  const hi = readI32(buf, pos);
  const lo = readU32(buf, pos + 4);
  return hi * 4294967296 + lo;
}

function readFourCC(buf: Uint8Array, pos: number): string {
  return String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]);
}

type Box = {
  type: string;
  start: number;
  dataStart: number;
  end: number;
};

function iterBoxes(buf: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = readU32(buf, pos);
    const type = readFourCC(buf, pos + 4);
    let dataStart = pos + 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = readU64(buf, pos + 8);
      dataStart = pos + 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < dataStart - pos) break;
    const boxEnd = Math.min(end, pos + size);
    out.push({ type, start: pos, dataStart, end: boxEnd });
    if (boxEnd <= pos) break;
    pos = boxEnd;
  }
  return out;
}

function findBox(buf: Uint8Array, start: number, end: number, type: string): Box | null {
  for (const box of iterBoxes(buf, start, end)) {
    if (box.type === type) return box;
  }
  return null;
}

function parseAvcC(avcC: Uint8Array): { naluLengthSize: number; spsPpsAnnexB: Uint8Array } {
  if (avcC.byteLength < 7) {
    throw new Error("Invalid avcC box (too short)");
  }
  const naluLengthSize = (avcC[4] & 0x03) + 1;
  const numSps = avcC[5] & 0x1f;
  let pos = 6;
  const nalus: Uint8Array[] = [];

  for (let i = 0; i < numSps && pos + 2 <= avcC.byteLength; i++) {
    const len = readU16(avcC, pos);
    pos += 2;
    if (pos + len > avcC.byteLength) break;
    nalus.push(avcC.subarray(pos, pos + len));
    pos += len;
  }
  if (pos < avcC.byteLength) {
    const numPps = avcC[pos++];
    for (let i = 0; i < numPps && pos + 2 <= avcC.byteLength; i++) {
      const len = readU16(avcC, pos);
      pos += 2;
      if (pos + len > avcC.byteLength) break;
      nalus.push(avcC.subarray(pos, pos + len));
      pos += len;
    }
  }

  let total = 0;
  for (const n of nalus) total += 4 + n.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const n of nalus) {
    out[off] = 0;
    out[off + 1] = 0;
    out[off + 2] = 0;
    out[off + 3] = 1;
    out.set(n, off + 4);
    off += 4 + n.byteLength;
  }
  return { naluLengthSize, spsPpsAnnexB: out };
}

function readDescriptorLength(buf: Uint8Array, pos: number, end: number): { length: number; nextPos: number } {
  let length = 0;
  let cur = pos;
  for (let i = 0; i < 4 && cur < end; i++) {
    const b = buf[cur++];
    length = (length << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return { length, nextPos: cur };
}

function parseEsds(buf: Uint8Array, start: number, end: number): Uint8Array | null {
  // FullBox: 4 bytes version+flags
  let pos = start + 4;
  while (pos + 2 < end) {
    const tag = buf[pos++];
    const { length, nextPos } = readDescriptorLength(buf, pos, end);
    pos = nextPos;
    const descEnd = Math.min(end, pos + length);
    if (tag === 0x03) {
      // ES_Descriptor: 2 bytes ES_ID + 1 byte flags
      if (pos + 3 > descEnd) return null;
      const flags = buf[pos + 2];
      pos += 3;
      if (flags & 0x80) pos += 2; // streamDependenceFlag
      if (flags & 0x40) {
        if (pos >= descEnd) return null;
        pos += 1 + buf[pos]; // URL
      }
      if (flags & 0x20) pos += 2; // OCRstreamFlag
      // Continue parsing nested descriptors inside ES_Descriptor
      continue;
    }
    if (tag === 0x04) {
      // DecoderConfigDescriptor: 13 bytes fixed header, then DecoderSpecificInfo
      if (pos + 13 > descEnd) return null;
      pos += 13;
      continue;
    }
    if (tag === 0x05) {
      // DecoderSpecificInfo = AudioSpecificConfig
      return buf.slice(pos, descEnd);
    }
    pos = descEnd;
  }
  return null;
}

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000,
  22050, 16000, 12000, 11025, 8000, 7350,
];

function parseAudioSpecificConfig(asc: Uint8Array): { objectType: number; sampleRate: number; channels: number } {
  if (asc.byteLength < 2) {
    return { objectType: 2, sampleRate: 48000, channels: 2 };
  }
  const objectType = (asc[0] >> 3) & 0x1f;
  const freqIdx = ((asc[0] & 0x07) << 1) | ((asc[1] >> 7) & 0x01);
  const sampleRate = AAC_SAMPLE_RATES[freqIdx] || 48000;
  const channels = (asc[1] >> 3) & 0x0f;
  return { objectType: objectType || 2, sampleRate, channels: channels || 2 };
}

function buildSampleTable(
  buf: Uint8Array,
  stbl: Box,
  timescale: number,
  editOffsetSec: number,
  isVideo: boolean,
): Mp4SampleTable | null {
  const stsz = findBox(buf, stbl.dataStart, stbl.end, "stsz");
  const stts = findBox(buf, stbl.dataStart, stbl.end, "stts");
  const stsc = findBox(buf, stbl.dataStart, stbl.end, "stsc");
  const stco = findBox(buf, stbl.dataStart, stbl.end, "stco");
  const co64 = findBox(buf, stbl.dataStart, stbl.end, "co64");
  const ctts = findBox(buf, stbl.dataStart, stbl.end, "ctts");
  const stss = findBox(buf, stbl.dataStart, stbl.end, "stss");

  if (!stsz || !stts || !stsc || (!stco && !co64)) return null;

  // 1. Sample sizes (stsz)
  const uniformSize = readU32(buf, stsz.dataStart + 4);
  const count = readU32(buf, stsz.dataStart + 8);
  if (count === 0) return null;
  const sizes = new Uint32Array(count);
  if (uniformSize > 0) {
    sizes.fill(uniformSize);
  } else {
    let p = stsz.dataStart + 12;
    for (let i = 0; i < count && p + 4 <= stsz.end; i++, p += 4) {
      sizes[i] = readU32(buf, p);
    }
  }

  // 2. Chunk offsets (stco or co64)
  const chunkOffsets: number[] = [];
  if (stco) {
    const numChunks = readU32(buf, stco.dataStart + 4);
    let p = stco.dataStart + 8;
    for (let i = 0; i < numChunks && p + 4 <= stco.end; i++, p += 4) {
      chunkOffsets.push(readU32(buf, p));
    }
  } else if (co64) {
    const numChunks = readU32(buf, co64.dataStart + 4);
    let p = co64.dataStart + 8;
    for (let i = 0; i < numChunks && p + 8 <= co64.end; i++, p += 8) {
      chunkOffsets.push(readU64(buf, p));
    }
  }

  // 3. Sample byte offsets via stsc + chunkOffsets
  const offsets = new Float64Array(count);
  const stscEntries = readU32(buf, stsc.dataStart + 4);
  let sampleIdx = 0;
  for (let e = 0; e < stscEntries && sampleIdx < count; e++) {
    const entryPos = stsc.dataStart + 8 + e * 12;
    if (entryPos + 12 > stsc.end) break;
    const firstChunk = readU32(buf, entryPos) - 1; // 0-based
    const samplesPerChunk = readU32(buf, entryPos + 4);
    const nextFirstChunk =
      e + 1 < stscEntries && entryPos + 16 <= stsc.end
        ? readU32(buf, entryPos + 12) - 1
        : chunkOffsets.length;

    for (let chunk = firstChunk; chunk < nextFirstChunk && chunk < chunkOffsets.length && sampleIdx < count; chunk++) {
      let byteOff = chunkOffsets[chunk];
      for (let s = 0; s < samplesPerChunk && sampleIdx < count; s++) {
        offsets[sampleIdx] = byteOff;
        byteOff += sizes[sampleIdx];
        sampleIdx++;
      }
    }
  }

  // 4. Decoding timestamps (stts)
  const dtsSec = new Float64Array(count);
  const ptsSec = new Float64Array(count);
  const sttsEntries = readU32(buf, stts.dataStart + 4);
  let dtsTicks = 0;
  let si = 0;
  for (let e = 0; e < sttsEntries && si < count; e++) {
    const p = stts.dataStart + 8 + e * 8;
    if (p + 8 > stts.end) break;
    const sc = readU32(buf, p);
    const sd = readU32(buf, p + 4);
    for (let k = 0; k < sc && si < count; k++, si++) {
      dtsSec[si] = dtsTicks / timescale + editOffsetSec;
      ptsSec[si] = dtsSec[si];
      dtsTicks += sd;
    }
  }
  const durationSec = dtsTicks / timescale;

  // 5. Composition time offsets (ctts, optional)
  if (ctts) {
    const version = buf[ctts.dataStart];
    const cttsEntries = readU32(buf, ctts.dataStart + 4);
    let ci = 0;
    for (let e = 0; e < cttsEntries && ci < count; e++) {
      const p = ctts.dataStart + 8 + e * 8;
      if (p + 8 > ctts.end) break;
      const sc = readU32(buf, p);
      const offsetTicks = version === 1 ? readI32(buf, p + 4) : readU32(buf, p + 4);
      const offsetSec = offsetTicks / timescale;
      for (let k = 0; k < sc && ci < count; k++, ci++) {
        ptsSec[ci] = dtsSec[ci] + offsetSec;
      }
    }
  }

  // 6. Sync / keyframe indices (stss)
  let keyIndices: Uint32Array;
  if (stss) {
    const stssCount = readU32(buf, stss.dataStart + 4);
    keyIndices = new Uint32Array(stssCount);
    let p = stss.dataStart + 8;
    let valid = 0;
    for (let i = 0; i < stssCount && p + 4 <= stss.end; i++, p += 4) {
      const idx = readU32(buf, p) - 1;
      if (idx >= 0 && idx < count) keyIndices[valid++] = idx;
    }
    if (valid !== stssCount) keyIndices = keyIndices.subarray(0, valid);
  } else if (isVideo) {
    keyIndices = new Uint32Array(count);
    for (let i = 0; i < count; i++) keyIndices[i] = i;
  } else {
    keyIndices = new Uint32Array(0);
  }

  return {
    count,
    timescale,
    durationSec,
    offsets,
    sizes,
    dtsSec,
    ptsSec,
    keyIndices,
  };
}

export function parseMoovBuffer(buf: Uint8Array, fileSize: number): ParsedMp4Index {
  const topBoxes = iterBoxes(buf, 0, buf.byteLength);
  const moov = topBoxes.find((b) => b.type === "moov");
  if (!moov) throw new Error("MP4 moov box not found");

  const mvhd = findBox(buf, moov.dataStart, moov.end, "mvhd");
  let movieTimescale = 1000;
  let movieDurationSec = 0;
  if (mvhd) {
    const v = buf[mvhd.dataStart];
    if (v === 1) {
      movieTimescale = readU32(buf, mvhd.dataStart + 20) || 1000;
      movieDurationSec = readU64(buf, mvhd.dataStart + 24) / movieTimescale;
    } else {
      movieTimescale = readU32(buf, mvhd.dataStart + 12) || 1000;
      movieDurationSec = readU32(buf, mvhd.dataStart + 16) / movieTimescale;
    }
  }

  let video: Mp4VideoTrack | null = null;
  let audio: Mp4AudioTrack | null = null;

  for (const trak of iterBoxes(buf, moov.dataStart, moov.end)) {
    if (trak.type !== "trak") continue;

    const mdia = findBox(buf, trak.dataStart, trak.end, "mdia");
    if (!mdia) continue;

    const hdlr = findBox(buf, mdia.dataStart, mdia.end, "hdlr");
    const mdhd = findBox(buf, mdia.dataStart, mdia.end, "mdhd");
    const minf = findBox(buf, mdia.dataStart, mdia.end, "minf");
    if (!hdlr || !mdhd || !minf) continue;

    const handlerType = readFourCC(buf, hdlr.dataStart + 8);
    if (handlerType !== "vide" && handlerType !== "soun") continue;

    const mdhdVer = buf[mdhd.dataStart];
    const timescale =
      mdhdVer === 1
        ? readU32(buf, mdhd.dataStart + 20) || 90000
        : readU32(buf, mdhd.dataStart + 12) || 90000;

    // Optional edit list (elst) for start media_time shift
    let editOffsetSec = 0;
    const edts = findBox(buf, trak.dataStart, trak.end, "edts");
    if (edts) {
      const elst = findBox(buf, edts.dataStart, edts.end, "elst");
      if (elst && elst.dataStart + 8 <= elst.end) {
        const ver = buf[elst.dataStart];
        const entryCount = readU32(buf, elst.dataStart + 4);
        let p = elst.dataStart + 8;
        for (let i = 0; i < entryCount; i++) {
          const segDur = ver === 1 ? readU64(buf, p) : readU32(buf, p);
          const mediaTime = ver === 1 ? readI64(buf, p + 8) : readI32(buf, p + 4);
          p += ver === 1 ? 20 : 12;
          if (mediaTime === -1) {
            // Empty edit: shifts presentation forward
            editOffsetSec += segDur / movieTimescale;
          } else {
            // Media time shift: trims start
            editOffsetSec -= mediaTime / timescale;
            break;
          }
        }
      }
    }

    const stbl = findBox(buf, minf.dataStart, minf.end, "stbl");
    if (!stbl) continue;
    const stsd = findBox(buf, stbl.dataStart, stbl.end, "stsd");
    if (!stsd || stsd.dataStart + 16 > stsd.end) continue;

    const sampleEntries = iterBoxes(buf, stsd.dataStart + 8, stsd.end);

    if (handlerType === "vide" && !video) {
      const avcEntry = sampleEntries.find((e) => e.type === "avc1" || e.type === "avc3");
      if (!avcEntry || avcEntry.dataStart + 78 > avcEntry.end) continue;

      const width = readU16(buf, avcEntry.dataStart + 24);
      const height = readU16(buf, avcEntry.dataStart + 26);
      // VisualSampleEntry has 78 bytes of fixed fields before child boxes
      const avcCBox = findBox(buf, avcEntry.dataStart + 78, avcEntry.end, "avcC");
      if (!avcCBox) continue;

      const avcC = buf.slice(avcCBox.dataStart, avcCBox.end);
      const { naluLengthSize, spsPpsAnnexB } = parseAvcC(avcC);
      const table = buildSampleTable(buf, stbl, timescale, editOffsetSec, true);
      if (!table) continue;

      video = {
        ...table,
        width,
        height,
        codec: avcEntry.type,
        avcC,
        naluLengthSize,
        spsPpsAnnexB,
      };
    } else if (handlerType === "soun" && !audio) {
      const mp4aEntry = sampleEntries.find((e) => e.type === "mp4a");
      if (!mp4aEntry || mp4aEntry.dataStart + 28 > mp4aEntry.end) continue;

      const qtVersion = readU16(buf, mp4aEntry.dataStart + 8);
      const entryChannels = readU16(buf, mp4aEntry.dataStart + 16) || 2;
      const entrySampleRate = readU16(buf, mp4aEntry.dataStart + 24) || 48000;
      let childStart = mp4aEntry.dataStart + 28;
      if (qtVersion === 1) childStart += 16;
      else if (qtVersion === 2) childStart += 36;

      let esdsBox = findBox(buf, childStart, mp4aEntry.end, "esds");
      if (!esdsBox) {
        const waveBox = findBox(buf, childStart, mp4aEntry.end, "wave");
        if (waveBox) {
          esdsBox = findBox(buf, waveBox.dataStart, waveBox.end, "esds");
        }
      }
      if (!esdsBox) continue;

      const asc = parseEsds(buf, esdsBox.dataStart, esdsBox.end);
      if (!asc || !asc.byteLength) continue;

      const parsedAsc = parseAudioSpecificConfig(asc);
      const table = buildSampleTable(buf, stbl, timescale, editOffsetSec, false);
      if (!table) continue;

      const objectType = parsedAsc.objectType;
      const codec = objectType === 5 ? "mp4a.40.5" : objectType === 29 ? "mp4a.40.29" : `mp4a.40.${objectType}`;

      audio = {
        ...table,
        channels: parsedAsc.channels || entryChannels,
        sampleRate: parsedAsc.sampleRate || entrySampleRate,
        audioObjectType: objectType,
        codec,
        audioSpecificConfig: asc,
      };
    }
  }

  if (!video) {
    throw new Error("MP4 contains no H.264 (avc1/avc3) video track");
  }

  return {
    fileSize,
    durationSec: movieDurationSec || video.durationSec,
    video,
    audio,
  };
}

/**
 * Convert an AVCC length-prefixed H.264 sample to Annex B (00 00 00 01 start codes).
 * Optionally prepends SPS/PPS Annex B bytes (required on keyframes / after seek).
 */
export function avccToAnnexB(
  sample: Uint8Array,
  naluLengthSize: number,
  spsPpsPrefix?: Uint8Array,
): Uint8Array {
  const prefixLen = spsPpsPrefix?.byteLength ?? 0;

  // Pass 1: compute exact output size
  let pos = 0;
  let outSize = prefixLen;
  while (pos + naluLengthSize <= sample.byteLength) {
    let naluLen = 0;
    for (let i = 0; i < naluLengthSize; i++) {
      naluLen = (naluLen << 8) | sample[pos + i];
    }
    pos += naluLengthSize;
    if (naluLen <= 0 || pos + naluLen > sample.byteLength) break;
    outSize += 4 + naluLen;
    pos += naluLen;
  }

  const out = new Uint8Array(outSize);
  let dst = 0;
  if (spsPpsPrefix && prefixLen > 0) {
    out.set(spsPpsPrefix, 0);
    dst = prefixLen;
  }

  // Pass 2: copy NALUs with 4-byte Annex B start codes
  pos = 0;
  while (pos + naluLengthSize <= sample.byteLength) {
    let naluLen = 0;
    for (let i = 0; i < naluLengthSize; i++) {
      naluLen = (naluLen << 8) | sample[pos + i];
    }
    pos += naluLengthSize;
    if (naluLen <= 0 || pos + naluLen > sample.byteLength) break;
    out[dst] = 0;
    out[dst + 1] = 0;
    out[dst + 2] = 0;
    out[dst + 3] = 1;
    out.set(sample.subarray(pos, pos + naluLen), dst + 4);
    dst += 4 + naluLen;
    pos += naluLen;
  }

  return out;
}

export function findKeyframeAtOrBefore(video: Mp4VideoTrack, targetSec: number): number {
  const keys = video.keyIndices;
  if (!keys.length) return 0;
  let lo = 0;
  let hi = keys.length - 1;
  let best = keys[0];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const sampleIdx = keys[mid];
    if (video.ptsSec[sampleIdx] <= targetSec) {
      best = sampleIdx;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function findAudioSampleAtOrAfter(audio: Mp4AudioTrack, targetSec: number): number {
  let lo = 0;
  let hi = audio.count - 1;
  let best = audio.count;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (audio.ptsSec[mid] >= targetSec) {
      best = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return Math.min(best, Math.max(0, audio.count - 1));
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const m = header.match(/\/(\d+)$/);
  return m ? Number(m[1]) : null;
}

async function fetchRange(
  url: string,
  start: number,
  endInclusive: number,
  signal?: AbortSignal,
): Promise<{ data: Uint8Array; totalSize: number | null; status: number }> {
  const resp = await fetch(url, {
    headers: { Range: `bytes=${start}-${endInclusive}` },
    signal,
  });
  if (!resp.ok && resp.status !== 206) {
    throw new Error(`MP4 Range HTTP ${resp.status} (${start}-${endInclusive})`);
  }

  const wantedBytes = Math.max(1, endInclusive - start + 1);
  const contentLengthHeader = resp.headers.get("Content-Length");
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : null;

  // Guard against any server/proxy returning a full-file HTTP 200 instead of 206 Partial Content.
  if (resp.status === 200 && contentLength && contentLength > wantedBytes + 1024 * 1024) {
    if (start === 0 && resp.body) {
      const reader = resp.body.getReader();
      const out = new Uint8Array(wantedBytes);
      let received = 0;
      try {
        while (received < wantedBytes) {
          const { value, done } = await reader.read();
          if (done || !value) break;
          const take = Math.min(value.byteLength, wantedBytes - received);
          out.set(value.subarray(0, take), received);
          received += take;
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
      return { data: out.subarray(0, received), totalSize: contentLength, status: 200 };
    }
    void resp.body?.cancel().catch(() => {});
    throw new Error(`Server ignored Range header (HTTP 200, ${Math.round(contentLength / 1048576)} MiB)`);
  }

  const data = new Uint8Array(await resp.arrayBuffer());
  const totalSize =
    parseContentRangeTotal(resp.headers.get("Content-Range")) ??
    (resp.status === 200 ? data.byteLength : null);
  return { data, totalSize, status: resp.status };
}

/**
 * Fetch and parse the MP4 `moov` header using HTTP Range requests.
 * Uses `moovHint` (provided by Spelunkr manifests) to fetch faststart moov in 1 RTT,
 * and handles both faststart and moov-at-end MP4 files cleanly.
 */
export async function loadMp4Index(
  url: string,
  moovHint?: number,
  signal?: AbortSignal,
): Promise<ParsedMp4Index> {
  // Fast path: Spelunkr manifests tell us the exact end byte of faststart moov.
  const initialEnd =
    moovHint && moovHint > 1024 && moovHint <= 48 * 1024 * 1024
      ? moovHint + 65535
      : 262143;

  const first = await fetchRange(url, 0, initialEnd, signal);
  const fileSize = first.totalSize ?? first.data.byteLength;

  // Scan top-level box headers inside the initial buffer.
  let pos = 0;
  while (pos + 8 <= first.data.byteLength) {
    let size = readU32(first.data, pos);
    const type = readFourCC(first.data, pos + 4);
    let headerLen = 8;
    if (size === 1) {
      if (pos + 16 > first.data.byteLength) break;
      size = readU64(first.data, pos + 8);
      headerLen = 16;
    } else if (size === 0) {
      size = fileSize - pos;
    }
    if (size < headerLen) break;

    if (type === "moov") {
      const moovEnd = pos + size;
      if (moovEnd <= first.data.byteLength) {
        return parseMoovBuffer(first.data, fileSize);
      }
      if (size > 64 * 1024 * 1024) {
        throw new Error(`MP4 moov box too large (${(size / 1024 / 1024).toFixed(1)} MiB)`);
      }
      const rest = await fetchRange(url, first.data.byteLength, moovEnd - 1, signal);
      const combined = new Uint8Array(first.data.byteLength + rest.data.byteLength);
      combined.set(first.data, 0);
      combined.set(rest.data, first.data.byteLength);
      return parseMoovBuffer(combined, fileSize);
    }

    const nextPos = pos + size;
    if (nextPos >= first.data.byteLength) {
      // Non-faststart MP4 (mdat before moov): jump straight to after mdat!
      if (nextPos < fileSize) {
        const tailLen = fileSize - nextPos;
        if (tailLen <= 48 * 1024 * 1024) {
          const tail = await fetchRange(url, nextPos, fileSize - 1, signal);
          return parseMoovBuffer(tail.data, fileSize);
        }
        // Probe tail box header first
        const probe = await fetchRange(url, nextPos, Math.min(fileSize - 1, nextPos + 262143), signal);
        const probeBoxes = iterBoxes(probe.data, 0, probe.data.byteLength);
        const tailMoov = probeBoxes.find((b) => b.type === "moov");
        if (tailMoov) {
          return parseMoovBuffer(probe.data, fileSize);
        }
      }
      break;
    }
    pos = nextPos;
  }

  // Fallback: fetch last 2 MiB in case moov sits at the end after unmapped atoms.
  const fallbackStart = Math.max(0, fileSize - 2 * 1024 * 1024);
  const tail = await fetchRange(url, fallbackStart, fileSize - 1, signal);
  return parseMoovBuffer(tail.data, fileSize);
}

/**
 * Sliding-window HTTP Range block reader with 2 MiB aligned chunks and
 * 1-block background prefetch. Keeps memory tiny (<= 8 MiB) while avoiding
 * HTTP stalls during playback.
 */
export class RangeChunkReader {
  private readonly blockSize = 512 * 1024;
  private readonly maxCachedBlocks = 8;
  private cache = new Map<number, Uint8Array>();
  private inflight = new Map<number, Promise<Uint8Array>>();

  constructor(
    private readonly url: string,
    private readonly fileSize: number,
    private readonly signal?: AbortSignal,
  ) {}

  get cachedBlockCount(): number {
    return this.cache.size;
  }

  private blockIndex(offset: number): number {
    return Math.floor(offset / this.blockSize);
  }

  private getBlock(index: number): Promise<Uint8Array> {
    const cached = this.cache.get(index);
    if (cached) {
      // Refresh LRU order
      this.cache.delete(index);
      this.cache.set(index, cached);
      return Promise.resolve(cached);
    }

    const pending = this.inflight.get(index);
    if (pending) return pending;

    const start = index * this.blockSize;
    const end = Math.min(this.fileSize - 1, start + this.blockSize - 1);
    if (start >= this.fileSize) return Promise.resolve(new Uint8Array(0));

    const promise = (async () => {
      let attempt = 0;
      let delayMs = 350;
      while (true) {
        try {
          const { data, status } = await fetchRange(this.url, start, end, this.signal);
          // Handle servers that ignore Range and return 200 OK from byte 0
          const slice =
            status === 200 && start > 0
              ? data.subarray(start, Math.min(data.byteLength, end + 1))
              : data;
          this.cache.set(index, slice);
          while (this.cache.size > this.maxCachedBlocks) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey !== undefined) this.cache.delete(oldestKey);
            else break;
          }
          return slice;
        } catch (err) {
          if (this.signal?.aborted) throw err;
          attempt++;
          if (attempt >= 3) throw err;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, delayMs);
            this.signal?.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          });
          if (this.signal?.aborted) throw err;
          delayMs *= 2;
        }
      }
    })().finally(() => {
      this.inflight.delete(index);
    });

    this.inflight.set(index, promise);
    return promise;
  }

  prefetch(offset: number): void {
    if (this.signal?.aborted || offset >= this.fileSize) return;
    const idx = this.blockIndex(offset);
    if (this.cache.has(idx) || this.inflight.has(idx)) return;
    void this.getBlock(idx).catch(() => {});
  }

  async read(offset: number, size: number): Promise<Uint8Array> {
    if (size <= 0 || offset >= this.fileSize) return new Uint8Array(0);
    const clampedEnd = Math.min(this.fileSize, offset + size);
    const actualSize = clampedEnd - offset;

    const firstBlock = this.blockIndex(offset);
    const lastBlock = this.blockIndex(clampedEnd - 1);

    // Proactively prefetch the next 2 blocks so slow Internet Archive nodes don't stall playback
    const offsetInBlock = offset - firstBlock * this.blockSize;
    if (offsetInBlock > this.blockSize * 0.2) {
      this.prefetch((lastBlock + 1) * this.blockSize);
      this.prefetch((lastBlock + 2) * this.blockSize);
    }

    if (firstBlock === lastBlock) {
      const block = await this.getBlock(firstBlock);
      const localStart = offset - firstBlock * this.blockSize;
      return block.subarray(localStart, Math.min(block.byteLength, localStart + actualSize));
    }

    const out = new Uint8Array(actualSize);
    let written = 0;
    for (let b = firstBlock; b <= lastBlock; b++) {
      const block = await this.getBlock(b);
      const blockStart = b * this.blockSize;
      const copyStart = Math.max(0, offset - blockStart);
      const copyEnd = Math.min(block.byteLength, clampedEnd - blockStart);
      if (copyEnd > copyStart) {
        out.set(block.subarray(copyStart, copyEnd), written);
        written += copyEnd - copyStart;
      }
    }
    return out;
  }
}
