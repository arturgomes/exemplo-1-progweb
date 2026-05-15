const HTTP_OK = 200;
const HTTP_PARTIAL_CONTENT = 206;
const WAV_HEADER_SIZE_BYTES = 44;
const FMT_CHUNK_PAYLOAD_SIZE = 16;
const RIFF_HEADER_OVERHEAD = 36;
const WAV_PROBE_SIZE_BYTES = 262144;
const WAV_FORMAT_PCM = 1;
const WAV_FORMAT_IEEE_FLOAT = 3;
const MP3_SYNC_FIRST_BYTE = 0xff;
const MP3_SYNC_SECOND_BYTE_MASK = 0xe0;

// Maps time <-> byte assuming constant bitrate.
// For VBR without Xing/LAME TOC this is approximate; visually it passes.
// When precision is required, serve a (time -> byte) index from the backend.
export function timeToByte(timeSeconds: number, totalDurationSeconds: number, totalBytes: number): number {
  const clampedSeconds = Math.max(0, Math.min(totalDurationSeconds, timeSeconds));
  const approxByte = Math.floor((clampedSeconds / totalDurationSeconds) * totalBytes);
  return Math.max(0, Math.min(totalBytes - 1, approxByte));
}

// First MP3 frame sync word (11 bits = 1).
// decodeAudioData only decodes aligned streams; trimming garbage before the
// first frame avoids "Unable to decode audio data" mid-file.
export function findMp3FrameStart(bytes: Uint8Array): number {
  for (let index = 0; index < bytes.length - 1; index++) {
    if (bytes[index] === MP3_SYNC_FIRST_BYTE && (bytes[index + 1] & MP3_SYNC_SECOND_BYTE_MASK) === MP3_SYNC_SECOND_BYTE_MASK) {
      return index;
    }
  }
  return -1;
}

let audioContextSingleton: AudioContext | undefined;
function getAudioContext(): AudioContext {
  if (audioContextSingleton) return audioContextSingleton;
  const browserWindow = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  const AudioContextCtor = window.AudioContext || browserWindow.webkitAudioContext;
  if (!AudioContextCtor) throw new Error('AudioContext not supported');
  audioContextSingleton = new AudioContextCtor();
  return audioContextSingleton;
}

function assertPartialContent(response: Response): void {
  if (response.status !== HTTP_PARTIAL_CONTENT) {
    throw new Error(`expected ${HTTP_PARTIAL_CONTENT} partial content, got ${response.status}`);
  }
}

export type AudioMime = string;

export function isWavMime(mime: AudioMime | undefined): boolean {
  if (!mime) return false;
  const normalized = mime.toLowerCase();
  return (
    normalized === 'audio/wav' ||
    normalized === 'audio/wave' ||
    normalized === 'audio/x-wav' ||
    normalized.startsWith('audio/wav')
  );
}

export function isMp3Mime(mime: AudioMime | undefined): boolean {
  if (!mime) return false;
  const normalized = mime.toLowerCase();
  return normalized === 'audio/mpeg' || normalized === 'audio/mp3' || normalized.includes('mpeg');
}

export type FetchAndDecodeOptions = {
  src: string;
  startTime: number;
  endTime: number;
  duration: number;
  byteLength: number;
  mime?: AudioMime;
};

export async function fetchAndDecode(options: FetchAndDecodeOptions): Promise<AudioBuffer> {
  if (isWavMime(options.mime)) return fetchAndDecodeWav(options);
  return fetchAndDecodeMp3(options);
}

async function fetchAndDecodeMp3({
  src,
  startTime,
  endTime,
  duration,
  byteLength,
}: FetchAndDecodeOptions): Promise<AudioBuffer> {
  const startByte = timeToByte(startTime, duration, byteLength);
  const endByte = timeToByte(endTime, duration, byteLength);
  const response = await fetch(src, { headers: { Range: `bytes=${startByte}-${endByte}` } });
  assertPartialContent(response);
  let arrayBuffer = await response.arrayBuffer();
  const responseBytes = new Uint8Array(arrayBuffer);
  const firstFrameOffset = findMp3FrameStart(responseBytes);
  if (firstFrameOffset === -1) throw new Error('no MP3 frame found in window');
  if (firstFrameOffset > 0) arrayBuffer = arrayBuffer.slice(firstFrameOffset);
  return getAudioContext().decodeAudioData(arrayBuffer);
}

// --- WAV ----------------------------------------------------------------

type WavInfo = {
  dataOffsetBytes: number;
  dataSizeBytes: number;
  formatCode: number;
  channelCount: number;
  sampleRate: number;
  byteRate: number;
  blockAlignBytes: number;
  bitsPerSample: number;
};

const wavInfoCache = new Map<string, Promise<WavInfo>>();

function readAsciiChars(bytes: Uint8Array, offset: number, length: number): string {
  let result = '';
  for (let i = 0; i < length; i++) result += String.fromCharCode(bytes[offset + i]);
  return result;
}

function writeAsciiChars(bytes: Uint8Array, offset: number, value: string): void {
  for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i);
}

// Parses RIFF/WAVE 'fmt ' and 'data' chunks. Skips any LIST/JUNK/etc.
// Probe buffer must include the entire header up to (and including) the
// 'data' chunk's 8-byte preamble; data payload itself need not be present.
function parseWavHeader(headerBytes: Uint8Array): WavInfo {
  const dataView = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  if (headerBytes.length < 12) throw new Error('WAV header too short');
  if (readAsciiChars(headerBytes, 0, 4) !== 'RIFF' || readAsciiChars(headerBytes, 8, 4) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  let chunkOffset = 12;
  let formatFields: Omit<WavInfo, 'dataOffsetBytes' | 'dataSizeBytes'> | null = null;

  while (chunkOffset + 8 <= headerBytes.length) {
    const chunkId = readAsciiChars(headerBytes, chunkOffset, 4);
    const chunkSize = dataView.getUint32(chunkOffset + 4, true);

    if (chunkId === 'fmt ') {
      if (chunkOffset + 8 + FMT_CHUNK_PAYLOAD_SIZE > headerBytes.length) throw new Error('fmt chunk truncated');
      formatFields = {
        formatCode: dataView.getUint16(chunkOffset + 8, true),
        channelCount: dataView.getUint16(chunkOffset + 10, true),
        sampleRate: dataView.getUint32(chunkOffset + 12, true),
        byteRate: dataView.getUint32(chunkOffset + 16, true),
        blockAlignBytes: dataView.getUint16(chunkOffset + 20, true),
        bitsPerSample: dataView.getUint16(chunkOffset + 22, true),
      };
    } else if (chunkId === 'data') {
      if (!formatFields) throw new Error('data chunk before fmt chunk');
      return { ...formatFields, dataOffsetBytes: chunkOffset + 8, dataSizeBytes: chunkSize };
    }
    chunkOffset += 8 + chunkSize + (chunkSize % 2);
  }
  throw new Error('data chunk not found in probe (increase probe size)');
}

function buildWavHeader(wavInfo: WavInfo, audioByteCount: number): Uint8Array {
  const header = new Uint8Array(WAV_HEADER_SIZE_BYTES);
  const view = new DataView(header.buffer);
  writeAsciiChars(header, 0, 'RIFF');
  view.setUint32(4, RIFF_HEADER_OVERHEAD + audioByteCount, true);
  writeAsciiChars(header, 8, 'WAVE');
  writeAsciiChars(header, 12, 'fmt ');
  view.setUint32(16, FMT_CHUNK_PAYLOAD_SIZE, true);
  view.setUint16(20, wavInfo.formatCode, true);
  view.setUint16(22, wavInfo.channelCount, true);
  view.setUint32(24, wavInfo.sampleRate, true);
  view.setUint32(28, wavInfo.byteRate, true);
  view.setUint16(32, wavInfo.blockAlignBytes, true);
  view.setUint16(34, wavInfo.bitsPerSample, true);
  writeAsciiChars(header, 36, 'data');
  view.setUint32(40, audioByteCount, true);
  return header;
}

async function probeWav(src: string): Promise<WavInfo> {
  const response = await fetch(src, { headers: { Range: `bytes=0-${WAV_PROBE_SIZE_BYTES - 1}` } });
  if (response.status !== HTTP_PARTIAL_CONTENT && response.status !== HTTP_OK) {
    throw new Error(`WAV probe failed: expected ${HTTP_PARTIAL_CONTENT}/${HTTP_OK}, got ${response.status}`);
  }
  const headerBytes = new Uint8Array(await response.arrayBuffer());
  const wavInfo = parseWavHeader(headerBytes);
  if (wavInfo.formatCode !== WAV_FORMAT_PCM && wavInfo.formatCode !== WAV_FORMAT_IEEE_FLOAT) {
    throw new Error(`unsupported WAV format code ${wavInfo.formatCode} (only PCM and IEEE float)`);
  }
  return wavInfo;
}

function getWavInfo(src: string): Promise<WavInfo> {
  let pending = wavInfoCache.get(src);
  if (pending) return pending;
  pending = probeWav(src).catch((err) => {
    wavInfoCache.delete(src);
    throw err;
  });
  wavInfoCache.set(src, pending);
  return pending;
}

async function fetchAndDecodeWav({
  src,
  startTime,
  endTime,
  byteLength,
}: FetchAndDecodeOptions): Promise<AudioBuffer> {
  const wavInfo = await getWavInfo(src);
  const fileEndByte = byteLength > 0 ? byteLength - 1 : wavInfo.dataOffsetBytes + wavInfo.dataSizeBytes - 1;
  const dataEndByte = Math.min(wavInfo.dataOffsetBytes + wavInfo.dataSizeBytes - 1, fileEndByte);

  const blockAlignBytes = Math.max(1, wavInfo.blockAlignBytes);
  let startByte = wavInfo.dataOffsetBytes + Math.floor(startTime * wavInfo.byteRate);
  startByte -= (startByte - wavInfo.dataOffsetBytes) % blockAlignBytes;
  let endByte = wavInfo.dataOffsetBytes + Math.ceil(endTime * wavInfo.byteRate) - 1;
  endByte -= (endByte - wavInfo.dataOffsetBytes + 1) % blockAlignBytes;
  if (startByte < wavInfo.dataOffsetBytes) startByte = wavInfo.dataOffsetBytes;
  if (endByte > dataEndByte) endByte = dataEndByte;
  if (endByte < startByte) throw new Error('empty WAV window');

  const response = await fetch(src, { headers: { Range: `bytes=${startByte}-${endByte}` } });
  assertPartialContent(response);
  const audioBytes = new Uint8Array(await response.arrayBuffer());
  // Trim trailing remainder so audio payload is block-aligned.
  const alignedByteCount = audioBytes.length - (audioBytes.length % blockAlignBytes);
  const wavHeader = buildWavHeader(wavInfo, alignedByteCount);
  const selfContainedWav = new Uint8Array(wavHeader.length + alignedByteCount);
  selfContainedWav.set(wavHeader, 0);
  selfContainedWav.set(audioBytes.subarray(0, alignedByteCount), wavHeader.length);
  return getAudioContext().decodeAudioData(selfContainedWav.buffer);
}

// ------------------------------------------------------------------------

export function downsampleToPeaks(audioBuffer: AudioBuffer, peakCount: number): Float32Array {
  const samples = audioBuffer.getChannelData(0);
  const samplesPerPeak = Math.max(1, Math.floor(samples.length / peakCount));
  const peaks = new Float32Array(peakCount);
  for (let peakIndex = 0; peakIndex < peakCount; peakIndex++) {
    const bucketStart = peakIndex * samplesPerPeak;
    const bucketEnd = Math.min(bucketStart + samplesPerPeak, samples.length);
    let peakMagnitude = 0;
    for (let sampleIndex = bucketStart; sampleIndex < bucketEnd; sampleIndex++) {
      const sampleAbs = Math.abs(samples[sampleIndex]);
      if (sampleAbs > peakMagnitude) peakMagnitude = sampleAbs;
    }
    peaks[peakIndex] = peakMagnitude;
  }
  return peaks;
}
