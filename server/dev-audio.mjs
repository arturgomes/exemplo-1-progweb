import { createServer } from 'node:http';
import { createReadStream, statSync, readdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HTTP_OK = 200;
const HTTP_PARTIAL_CONTENT = 206;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_RANGE_NOT_SATISFIABLE = 416;
const HTTP_INTERNAL_ERROR = 500;

const __dirname = dirname(fileURLToPath(import.meta.url));
const MEDIA_DIR = join(__dirname, 'media');
const PORT = Number(process.env.PORT) || 8080;

const MIME_BY_EXTENSION = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
};

// Picks the file to serve at /audio. Priority:
// 1. AUDIO_FILE env var (explicit override)
// 2. Any audio.<ext> in MEDIA_DIR (convention)
// 3. First recognised audio file in MEDIA_DIR (fallback)
function resolveAudioFile() {
  if (process.env.AUDIO_FILE) {
    const envFilePath = join(MEDIA_DIR, process.env.AUDIO_FILE);
    try {
      statSync(envFilePath);
      return envFilePath;
    } catch {}
  }
  const audioFilenames = readdirSync(MEDIA_DIR).filter(
    (filename) => MIME_BY_EXTENSION[extname(filename).toLowerCase()],
  );
  if (audioFilenames.length === 0) return null;
  const prefixedFilename = audioFilenames.find((filename) => filename.startsWith('audio.'));
  return join(MEDIA_DIR, prefixedFilename || audioFilenames[0]);
}

// Parses a single "bytes=N-M" Range header. Returns null on malformed input
// or a 2-tuple {startByte, endByte} on success. Caller validates bounds.
function parseRangeHeader(rangeHeader, fileSizeBytes) {
  if (!rangeHeader) return null;
  const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  if (!rangeMatch) return 'malformed';
  const suffixLength = rangeMatch[2] === '' ? null : Number(rangeMatch[2]);
  const prefixStart = rangeMatch[1] === '' ? null : Number(rangeMatch[1]);
  let startByte;
  let endByte;
  if (prefixStart === null && suffixLength !== null) {
    startByte = fileSizeBytes - suffixLength;
    endByte = fileSizeBytes - 1;
  } else if (prefixStart !== null) {
    startByte = prefixStart;
    endByte = suffixLength === null ? fileSizeBytes - 1 : suffixLength;
  } else {
    return 'malformed';
  }
  if (Number.isNaN(startByte) || Number.isNaN(endByte) || startByte > endByte || endByte >= fileSizeBytes) {
    return 'unsatisfiable';
  }
  return { startByte, endByte };
}

function sendAudio(request, response, filePath) {
  const fileStat = statSync(filePath);
  const fileSizeBytes = fileStat.size;
  const contentType = MIME_BY_EXTENSION[extname(filePath).toLowerCase()] || 'application/octet-stream';
  const commonHeaders = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  };

  const rangeHeader = request.headers.range;
  if (!rangeHeader) {
    response.writeHead(HTTP_OK, { ...commonHeaders, 'Content-Length': fileSizeBytes });
    if (request.method === 'HEAD') return response.end();
    return createReadStream(filePath).pipe(response);
  }

  const parsedRange = parseRangeHeader(rangeHeader, fileSizeBytes);
  if (parsedRange === 'malformed' || parsedRange === 'unsatisfiable' || parsedRange === null) {
    response.writeHead(HTTP_RANGE_NOT_SATISFIABLE, {
      ...commonHeaders,
      'Content-Range': `bytes */${fileSizeBytes}`,
    });
    return response.end();
  }

  const { startByte, endByte } = parsedRange;
  const chunkLength = endByte - startByte + 1;
  response.writeHead(HTTP_PARTIAL_CONTENT, {
    ...commonHeaders,
    'Content-Range': `bytes ${startByte}-${endByte}/${fileSizeBytes}`,
    'Content-Length': chunkLength,
  });
  if (request.method === 'HEAD') return response.end();
  createReadStream(filePath, { start: startByte, end: endByte }).pipe(response);
}

const server = createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(HTTP_METHOD_NOT_ALLOWED, { Allow: 'GET, HEAD' });
    return response.end();
  }
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname !== '/audio') {
    response.writeHead(HTTP_NOT_FOUND);
    return response.end('not found');
  }
  const audioFilePath = resolveAudioFile();
  if (!audioFilePath) {
    response.writeHead(HTTP_NOT_FOUND, { 'Content-Type': 'text/plain' });
    return response.end(
      `no audio file in ${MEDIA_DIR}. drop an .mp3/.wav there (rename to audio.<ext> or any name).`,
    );
  }
  try {
    sendAudio(request, response, audioFilePath);
  } catch (err) {
    response.writeHead(HTTP_INTERNAL_ERROR, { 'Content-Type': 'text/plain' });
    response.end(`server error: ${err.message}`);
  }
});

server.listen(PORT, () => {
  console.log(`dev audio server: http://localhost:${PORT}/audio`);
  const resolvedFilePath = resolveAudioFile();
  console.log(resolvedFilePath ? `serving: ${resolvedFilePath}` : `no audio file yet. drop one into ${MEDIA_DIR}/`);
});
