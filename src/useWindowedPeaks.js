import { useEffect, useRef, useState } from 'react';
import { fetchAndDecode, downsampleToPeaks } from './audioSlice.js';

// Carrega a janela [windowIndex * windowSeconds, (windowIndex+1) * windowSeconds)
// sob demanda. Trocar windowIndex dispara um novo Range request + decode.
export function useWindowedPeaks({ src, duration, byteLength, windowSeconds, peaksPerWindow, windowIndex }) {
  const [state, setState] = useState({ peaks: null, loading: true, error: null });
  const cacheRef = useRef(new Map());

  useEffect(() => {
    const cache = cacheRef.current;
    const cached = cache.get(windowIndex);
    if (cached) {
      setState({ peaks: cached, loading: false, error: null });
      return;
    }

    let cancelled = false;
    setState((s) => ({ peaks: s.peaks, loading: true, error: null }));

    const startTime = windowIndex * windowSeconds;
    const endTime = Math.min(startTime + windowSeconds, duration);

    fetchAndDecode({ src, startTime, endTime, duration, byteLength })
      .then((audioBuffer) => {
        if (cancelled) return;
        const peaks = downsampleToPeaks(audioBuffer, peaksPerWindow);
        cache.set(windowIndex, peaks);
        setState({ peaks, loading: false, error: null });
      })
      .catch((error) => {
        if (cancelled) return;
        setState({ peaks: null, loading: false, error });
      });

    return () => {
      cancelled = true;
    };
  }, [src, duration, byteLength, windowSeconds, peaksPerWindow, windowIndex]);

  return state;
}
