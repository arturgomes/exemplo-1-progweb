// Mapeia tempo <-> byte assumindo bitrate constante.
// Em VBR sem Xing/LAME TOC isso fica aproximado; visualmente passa.
// Quando precisar de precisão, sirva um índice (time -> byte) no backend.
export function timeToByte(t, totalDuration, totalBytes) {
  const clamped = Math.max(0, Math.min(totalDuration, t));
  return Math.max(0, Math.min(totalBytes - 1, Math.floor((clamped / totalDuration) * totalBytes)));
}

// Primeira sync word de frame MP3 (11 bits = 1).
// decodeAudioData só decodifica streams alinhados; cortar o lixo antes do
// primeiro frame evita "Unable to decode audio data" no meio do arquivo.
export function findMp3FrameStart(u8) {
  for (let i = 0; i < u8.length - 1; i++) {
    if (u8[i] === 0xff && (u8[i + 1] & 0xe0) === 0xe0) return i;
  }
  return -1;
}

let _ac;
function ctx() {
  if (!_ac) _ac = new (window.AudioContext || window.webkitAudioContext)();
  return _ac;
}

export async function fetchAndDecode({ src, startTime, endTime, duration, byteLength, mime = 'audio/mpeg' }) {
  const start = timeToByte(startTime, duration, byteLength);
  const end = timeToByte(endTime, duration, byteLength);
  const res = await fetch(src, { headers: { Range: `bytes=${start}-${end}` } });
  if (res.status !== 206) throw new Error(`esperado 206 partial content, recebido ${res.status}`);
  let buf = await res.arrayBuffer();

  if (mime === 'audio/mpeg') {
    const u8 = new Uint8Array(buf);
    const off = findMp3FrameStart(u8);
    if (off === -1) throw new Error('nenhum frame MP3 encontrado na janela');
    if (off > 0) buf = buf.slice(off);
  }

  return ctx().decodeAudioData(buf);
}

export function downsampleToPeaks(audioBuffer, count) {
  const channel = audioBuffer.getChannelData(0);
  const bucket = Math.max(1, Math.floor(channel.length / count));
  const peaks = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let max = 0;
    const base = i * bucket;
    const limit = Math.min(base + bucket, channel.length);
    for (let j = base; j < limit; j++) {
      const v = Math.abs(channel[j]);
      if (v > max) max = v;
    }
    peaks[i] = max;
  }
  return peaks;
}
