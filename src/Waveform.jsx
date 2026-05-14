import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useWindowedPeaks } from './useWindowedPeaks.js';

const WINDOW_SECONDS = 120;
const PEAKS_PER_WINDOW = 1200;
const CANVAS_W = 1200;
const CANVAS_H = 140;

export default function Waveform({ audioRef, src, duration, byteLength }) {
  const canvasRef = useRef(null);
  const [windowIndex, setWindowIndex] = useState(0);
  const [playhead, setPlayhead] = useState(0);

  const { peaks, loading, error } = useWindowedPeaks({
    src,
    duration,
    byteLength,
    windowSeconds: WINDOW_SECONDS,
    peaksPerWindow: PEAKS_PER_WINDOW,
    windowIndex,
  });

  // Cada vez que o currentTime cruza o limite da janela, troca de janela.
  // Isso é o gatilho de re-render: setWindowIndex -> useWindowedPeaks
  // dispara novo Range request + decode -> peaks novos -> canvas redesenha.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const sync = () => {
      const t = audio.currentTime;
      setPlayhead(t);
      const idx = Math.floor(t / WINDOW_SECONDS);
      setWindowIndex((cur) => (idx !== cur ? idx : cur));
    };
    audio.addEventListener('seeked', sync);
    audio.addEventListener('timeupdate', sync);
    return () => {
      audio.removeEventListener('seeked', sync);
      audio.removeEventListener('timeupdate', sync);
    };
  }, [audioRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    if (peaks) {
      ctx.fillStyle = loading ? '#365e3f' : '#4ade80';
      const bw = CANVAS_W / peaks.length;
      const mid = CANVAS_H / 2;
      for (let i = 0; i < peaks.length; i++) {
        const bh = peaks[i] * CANVAS_H * 0.95;
        ctx.fillRect(i * bw, mid - bh / 2, Math.max(1, bw - 0.5), bh);
      }
    }

    const winStart = windowIndex * WINDOW_SECONDS;
    const tInWin = playhead - winStart;
    if (tInWin >= 0 && tInWin <= WINDOW_SECONDS) {
      const x = (tInWin / WINDOW_SECONDS) * CANVAS_W;
      ctx.fillStyle = '#f87171';
      ctx.fillRect(x, 0, 2, CANVAS_H);
    }
  }, [peaks, loading, windowIndex, playhead]);

  const onClick = useCallback(
    (e) => {
      const audio = audioRef.current;
      if (!audio) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      audio.currentTime = windowIndex * WINDOW_SECONDS + x * WINDOW_SECONDS;
    },
    [audioRef, windowIndex],
  );

  const status = error
    ? `erro: ${error.message}`
    : loading
      ? `carregando janela ${windowIndex} (${windowIndex * WINDOW_SECONDS}s–${(windowIndex + 1) * WINDOW_SECONDS}s)…`
      : `janela ${windowIndex} (${windowIndex * WINDOW_SECONDS}s–${(windowIndex + 1) * WINDOW_SECONDS}s)`;

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={CANVAS_W}
        height={CANVAS_H}
        onClick={onClick}
        style={{ width: '100%', height: CANVAS_H, display: 'block', cursor: 'pointer', background: '#111' }}
      />
      <div style={{ marginTop: 8, color: '#888', fontSize: 13 }}>{status}</div>
    </div>
  );
}
