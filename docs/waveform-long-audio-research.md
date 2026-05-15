# Waveform rendering for long audio (7+ hours) — research notes

Context: rendering a waveform for a 7h+ audio recording. Backend already
serves the audio with `Accept-Ranges: bytes` / `206 Partial Content`. The
windowed on-the-fly decoding approach (see commit `bae069c`) works but
fights the format: `decodeAudioData` wants self-contained streams,
MP3/AAC mid-file slices need frame alignment, and VBR breaks the
time↔byte mapping.

## TL;DR

No off-the-shelf library does "byte-range fetch the audio + decode +
render". Every long-audio waveform tool uses the same pattern:
**pre-compute peaks once, serve a tiny peaks file, render from that**.
Range requests can still be used — on the *peaks file*, not the audio.

Recommended path:

1. Run `audiowaveform` over the MP3 once on the backend, produce a
   `.dat` (binary) or `.json` peaks file.
2. Render the waveform from the peaks file (Peaks.js, wavesurfer.js
   with the `peaks` option, or a custom canvas).
3. Keep the existing `206` streaming for the `<audio>` element — only
   playback needs it.

A 7h recording at 20 px/s, 8-bit, mono is roughly **500 KB**. Usually
small enough to load up front, no chunking required.

## Library options

### 1. Peaks.js (BBC) — canonical for long audio

- Repo: <https://github.com/bbc/peaks.js>
- FAQ: <https://github.com/bbc/peaks.js/blob/master/doc/faq.md>
- API: <https://github.com/bbc/peaks.js/blob/master/doc/API.md>

Purpose-built for long audio. Supports zoom levels, segments
(annotations), overview + zoomed views. Loads peaks via `dataUri`
(`.dat` or `.json`). The FAQ explicitly warns against in-browser
decoding for long files.

```js
Peaks.init({
  zoomview: { container: document.getElementById('zoomview') },
  overview: { container: document.getElementById('overview') },
  mediaElement: document.querySelector('audio'),
  dataUri: {
    arraybuffer: '/peaks/recording.dat',
    json: '/peaks/recording.json',
  },
});
```

### 2. wavesurfer.js with `peaks` option — least migration

- FAQ: <https://wavesurfer.xyz/faq/>
- Long-mp3 thread: <https://github.com/katspaugh/wavesurfer.js/issues/413>
- React + long files: <https://github.com/katspaugh/wavesurfer.js/discussions/3114>

Same idea, but reuses the renderer already wired up. Generate peaks
server-side, pass them to `load()`:

```js
const peaks = await fetch('/peaks/recording.json').then(r => r.json());
wavesurfer.load('/audio', peaks.data);
// or, in v7:
wavesurfer.load('/audio', [peaks.data], peaks.duration);
```

Notes:
- `audiowaveform` produces non-normalized peaks; set `normalize: true`
  in WaveSurfer options, or normalize server-side.
- v7 supports multi-channel arrays — pass one array per channel.

### 3. waveform-data.js (BBC) + custom canvas — most control

- Repo: <https://github.com/bbc/waveform-data.js>

The lower-level data layer underneath Peaks.js. Exposes `WaveformData`
with `.resample({ width })`, `.offset(start, end)`, channel access.
Useful if Peaks.js's UI is too opinionated and you want to draw with
your own canvas / Konva / Pixi / WebGL renderer.

## Generating the peaks file

Tool: `audiowaveform` (C++, BBC). Repo:
<https://github.com/bbc/audiowaveform>. Reads MP3 / WAV / FLAC / Ogg /
Opus.

```sh
# binary, ~500 KB for 7h
audiowaveform -i recording.mp3 -o recording.dat -z 256 -b 8

# JSON, larger but inspectable
audiowaveform -i recording.mp3 -o recording.json -z 256 -b 8 --pixels-per-second 20
```

Knobs:
- `-z` / `--zoom` — samples per pixel. 256 ≈ ~170 px/s at 44.1kHz.
- `-b` — bits per sample (8 or 16). 8 is plenty for visuals.
- `--pixels-per-second` — alternative to `-z`, easier to reason about.
- Multiple zoom levels: generate one `.dat` per zoom and switch on demand.

Data format reference (header + flat min/max pairs, fixed stride per
pixel): <https://github.com/bbc/audiowaveform/blob/master/doc/DataFormat.md>

## If chunked loading is still required

The peaks `.dat` is fixed-stride, so byte-range slicing is trivial:

```
bytesPerPixel = (bits / 8) * 2          // min + max
byteOffset    = headerSize + pixelIdx * bytesPerPixel
```

No library does this out of the box, but it's ~30 lines on top of
`waveform-data.js`. The existing `206` infrastructure on the backend
already covers it — just point Range requests at `recording.dat`
instead of the audio.

## Pitfalls observed in research

- **VBR MP3 without Xing/LAME TOC**: audiowaveform's peak timeline and
  `audio.currentTime` drift apart, so clicks land in the wrong place.
  Issue: <https://github.com/bbc/peaks.js/issues/221>. Fix: re-encode
  CBR, or move to a container with proper seek tables (Opus-in-WebM,
  fragmented MP4/AAC).
- **`decodeAudioData` on mid-file slices**: works only when the slice
  starts at a frame boundary. Safari is strictest. This is the root
  cause of the on-the-fly approach being fragile.
- **Python `http.server`**: doesn't support Range requests; serves 200
  instead of 206, which silently breaks long-form scrubbing. Use
  `rangehttpserver` or a real server. (Backend here already serves
  206, so not an issue — noting it for future devs.)
- **Server must send `Accept-Ranges: bytes` and respond `206` to
  `Range:` headers** for both the audio file *and* the peaks file if
  chunking peaks.

## Migration plan from the current windowed-decode example

The branch currently has a windowed-decode React example
(`src/Waveform.jsx`, `src/useWindowedPeaks.js`, `src/audioSlice.js`).
To switch to the recommended path:

1. Backend: add an `audiowaveform` step to produce `recording.dat`
   (one-time per upload, cache it). Serve it at a new endpoint, e.g.
   `/peaks`. Plain 200 is fine; Range support optional.
2. Frontend:
   - Drop `useWindowedPeaks.js` and `audioSlice.js` — no more on-the-fly
     decoding, no more byte↔time mapping, no more sync-word scanning.
   - Replace `Waveform.jsx` body with either Peaks.js init or a
     wavesurfer `load(audioUrl, peaks)` call.
   - Keep the `<audio>` element pointed at the existing `/audio` route
     (still benefits from 206 for seek-based playback).
3. Re-render on click is no longer a problem: the full waveform is
   already drawn; click handlers just `audio.currentTime = t`.

## Sources

- <https://github.com/bbc/peaks.js/>
- <https://github.com/bbc/peaks.js/blob/master/doc/faq.md>
- <https://github.com/bbc/peaks.js/blob/master/doc/API.md>
- <https://github.com/bbc/peaks.js/issues/221>
- <https://github.com/bbc/audiowaveform>
- <https://github.com/bbc/audiowaveform/blob/master/doc/DataFormat.md>
- <https://github.com/bbc/waveform-data.js/>
- <https://wavesurfer.xyz/faq/>
- <https://github.com/katspaugh/wavesurfer.js/issues/413>
- <https://github.com/katspaugh/wavesurfer.js/discussions/3114>
