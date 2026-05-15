import { useEffect, useMemo, useRef, useState } from 'react';
import WavesurferPlayer from '@wavesurfer/react';
import Zoom from 'wavesurfer.js/dist/plugins/zoom.esm.js';
import type WaveSurfer from 'wavesurfer.js';
import { useWindowedWavesurferPeaks } from './useWindowedWavesurferPeaks';

const HEIGHT_PX = 140;
const MIN_PX_PER_SEC = 20;
const WAVE_COLOR = '#7dd3fc';
const PROGRESS_COLOR = '#f87171';
const CURSOR_COLOR = '#f87171';
const BACKGROUND = '#2a2a2a';
const WINDOW_SECONDS = 60;
const PEAKS_PER_WINDOW = 1200;
const PRELOAD_RADIUS_WINDOWS = 1;

export type WaveformProps = {
  src: string;
  duration: number;
  byteLength: number;
  audioElement: HTMLAudioElement;
  mime?: string;
};

function formatTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export default function Waveform({ src, duration, byteLength, audioElement, mime }: WaveformProps) {
  const [currentTime, setCurrentTime] = useState(0);
  const [visibleRange, setVisibleRange] = useState<{ first: number; last: number }>({
    first: 0,
    last: 0,
  });
  const wavesurferRef = useRef<WaveSurfer | null>(null);

  const firstRequestedWindow = Math.max(0, visibleRange.first - PRELOAD_RADIUS_WINDOWS);
  const lastRequestedWindow = visibleRange.last + PRELOAD_RADIUS_WINDOWS;

  const { combinedPeaks, totalWindowCount, loadedVersion } = useWindowedWavesurferPeaks({
    src,
    duration,
    byteLength,
    windowSeconds: WINDOW_SECONDS,
    peaksPerWindow: PEAKS_PER_WINDOW,
    firstRequestedWindow,
    lastRequestedWindow,
    mime,
  });

  const peaksProp = useMemo(() => [combinedPeaks], [combinedPeaks]);

  const plugins = useMemo(
    () => [Zoom.create({ scale: 0.5, maxZoom: 200, deltaThreshold: 5 })],
    [],
  );

  // Repaint in place each time a window finishes loading.
  useEffect(() => {
    const wavesurfer = wavesurferRef.current;
    if (!wavesurfer || loadedVersion === 0) return;
    wavesurfer.setOptions({ peaks: [combinedPeaks], duration });
  }, [loadedVersion, combinedPeaks, duration]);

  // Drive window requests from audio seek events too — `autoCenter` only
  // scrolls during playback, so paused-seeks would otherwise never reach the
  // hook. On every seek: jump the waveform viewport to currentTime and
  // request the window covering it. Hook starts fetching immediately.
  useEffect(() => {
    const onSeek = () => {
      const time = audioElement.currentTime;
      if (!Number.isFinite(time)) return;
      const windowIndex = Math.max(0, Math.floor(time / WINDOW_SECONDS));
      setVisibleRange((previous) =>
        previous.first === windowIndex && previous.last === windowIndex
          ? previous
          : { first: windowIndex, last: windowIndex },
      );
      const wavesurfer = wavesurferRef.current;
      if (wavesurfer) wavesurfer.setScrollTime(time);
    };
    audioElement.addEventListener('seeking', onSeek);
    audioElement.addEventListener('seeked', onSeek);
    return () => {
      audioElement.removeEventListener('seeking', onSeek);
      audioElement.removeEventListener('seeked', onSeek);
    };
  }, [audioElement]);

  return (
    <div style={{ background: BACKGROUND, padding: 8, borderRadius: 4 }}>
      <WavesurferPlayer
        key={src}
        height={HEIGHT_PX}
        waveColor={WAVE_COLOR}
        progressColor={PROGRESS_COLOR}
        cursorColor={CURSOR_COLOR}
        media={audioElement}
        peaks={peaksProp}
        duration={duration}
        minPxPerSec={MIN_PX_PER_SEC}
        autoCenter
        autoScroll
        dragToSeek
        plugins={plugins}
        onReady={(ws: WaveSurfer) => {
          wavesurferRef.current = ws;
        }}
        onTimeupdate={(_ws: WaveSurfer, time: number) => setCurrentTime(time)}
        onScroll={(_ws: WaveSurfer, startTime: number, endTime: number) => {
          const first = Math.max(0, Math.floor(startTime / WINDOW_SECONDS));
          const last = Math.max(first, Math.floor(endTime / WINDOW_SECONDS));
          setVisibleRange((previous) =>
            previous.first === first && previous.last === last ? previous : { first, last },
          );
        }}
      />
      <div style={{ marginTop: 8, color: '#888', fontSize: 13 }}>
        {formatTime(currentTime)} / {formatTime(duration)}{' '}
        <span style={{ color: '#666', fontSize: 12 }}>
          · windows {visibleRange.first}–{visibleRange.last} of {totalWindowCount} · ctrl + wheel to zoom
        </span>
      </div>
    </div>
  );
}
