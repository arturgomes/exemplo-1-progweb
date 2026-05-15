import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchAndDecode, downsampleToPeaks, type AudioMime } from './audioSlice';

export type UseWindowedWavesurferPeaksOptions = {
  src: string;
  duration: number;
  byteLength: number;
  windowSeconds: number;
  peaksPerWindow: number;
  firstRequestedWindow: number;
  lastRequestedWindow: number;
  mime?: AudioMime;
};

export type WindowedWavesurferPeaksState = {
  combinedPeaks: Float32Array;
  totalWindowCount: number;
  loadedVersion: number;
  errors: ReadonlyMap<number, Error>;
};

// Module-level cache survives unmount and StrictMode double-invocation.
// Key shape mirrors the previous useWindowedPeaks hook.
const peaksByCacheKey = new Map<string, Float32Array>();

function buildCacheKey(
  src: string,
  windowIndex: number,
  windowSeconds: number,
  peaksPerWindow: number,
  mime: string,
): string {
  return `${src}|${mime}|${windowSeconds}|${peaksPerWindow}|${windowIndex}`;
}

function buildAllocKey(src: string, totalWindowCount: number, peaksPerWindow: number, mime: string): string {
  return `${src}|${mime}|${totalWindowCount}|${peaksPerWindow}`;
}

// Maintains one Float32Array covering the whole timeline. Each window of
// `peaksPerWindow` peaks is filled in on demand as the consumer asks for it.
// Wavesurfer reads from the same array instance every render — mutation is
// fine because we bump `loadedVersion` to drive its `setOptions({peaks})` call.
export function useWindowedWavesurferPeaks({
  src,
  duration,
  byteLength,
  windowSeconds,
  peaksPerWindow,
  firstRequestedWindow,
  lastRequestedWindow,
  mime,
}: UseWindowedWavesurferPeaksOptions): WindowedWavesurferPeaksState {
  const totalWindowCount = Math.max(1, Math.ceil(duration / windowSeconds));
  const allocKey = buildAllocKey(src, totalWindowCount, peaksPerWindow, mime ?? '');

  const combinedPeaksRef = useRef<{ key: string; array: Float32Array } | null>(null);
  if (!combinedPeaksRef.current || combinedPeaksRef.current.key !== allocKey) {
    const array = new Float32Array(totalWindowCount * peaksPerWindow);
    // Pre-fill from cache where possible (e.g. after StrictMode remount).
    for (let windowIndex = 0; windowIndex < totalWindowCount; windowIndex++) {
      const cached = peaksByCacheKey.get(buildCacheKey(src, windowIndex, windowSeconds, peaksPerWindow, mime ?? ''));
      if (cached) array.set(cached, windowIndex * peaksPerWindow);
    }
    combinedPeaksRef.current = { key: allocKey, array };
  }
  const combinedPeaks = combinedPeaksRef.current.array;

  const [loadedVersion, setLoadedVersion] = useState(0);
  const [errors, setErrors] = useState<ReadonlyMap<number, Error>>(() => new Map());

  // Memoize the (first, last) window pair so a parent passing fresh objects
  // each render doesn't thrash the effect.
  const clampedFirst = useMemo(
    () => Math.max(0, Math.min(totalWindowCount - 1, firstRequestedWindow)),
    [firstRequestedWindow, totalWindowCount],
  );
  const clampedLast = useMemo(
    () => Math.max(clampedFirst, Math.min(totalWindowCount - 1, lastRequestedWindow)),
    [clampedFirst, lastRequestedWindow, totalWindowCount],
  );

  useEffect(() => {
    let isCancelled = false;
    const windowIndices: number[] = [];
    for (let windowIndex = clampedFirst; windowIndex <= clampedLast; windowIndex++) {
      const cacheKey = buildCacheKey(src, windowIndex, windowSeconds, peaksPerWindow, mime ?? '');
      const cached = peaksByCacheKey.get(cacheKey);
      if (cached) {
        // Already present in combinedPeaks (filled on allocation); skip fetch.
        continue;
      }
      windowIndices.push(windowIndex);
    }
    if (windowIndices.length === 0) return;

    windowIndices.forEach((windowIndex) => {
      const cacheKey = buildCacheKey(src, windowIndex, windowSeconds, peaksPerWindow, mime ?? '');
      // Double-check after the synchronous scan to avoid duplicate in-flight
      // fetches in StrictMode double-effect.
      if (peaksByCacheKey.has(cacheKey)) return;
      const windowStartSeconds = windowIndex * windowSeconds;
      const windowEndSeconds = Math.min(windowStartSeconds + windowSeconds, duration);

      fetchAndDecode({
        src,
        startTime: windowStartSeconds,
        endTime: windowEndSeconds,
        duration,
        byteLength,
        mime,
      })
        .then((audioBuffer) => {
          if (isCancelled) return;
          const peaks = downsampleToPeaks(audioBuffer, peaksPerWindow);
          peaksByCacheKey.set(cacheKey, peaks);
          combinedPeaks.set(peaks, windowIndex * peaksPerWindow);
          setLoadedVersion((previous) => previous + 1);
        })
        .catch((error: Error) => {
          if (isCancelled) return;
          setErrors((previous) => {
            const next = new Map(previous);
            next.set(windowIndex, error);
            return next;
          });
        });
    });

    return () => {
      isCancelled = true;
    };
  }, [src, duration, byteLength, windowSeconds, peaksPerWindow, mime, clampedFirst, clampedLast, combinedPeaks]);

  return { combinedPeaks, totalWindowCount, loadedVersion, errors };
}
