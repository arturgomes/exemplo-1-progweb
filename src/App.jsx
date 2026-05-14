import React, { useEffect, useRef, useState } from 'react';
import Waveform from './Waveform.jsx';

const AUDIO_URL = '/audio';

export default function App() {
  const audioRef = useRef(null);
  const [byteLength, setByteLength] = useState(null);
  const [duration, setDuration] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetch(AUDIO_URL, { method: 'HEAD' }).then((res) => {
      if (cancelled) return;
      if (res.headers.get('Accept-Ranges') !== 'bytes') {
        console.warn('servidor não anuncia Accept-Ranges: bytes');
      }
      const len = parseInt(res.headers.get('Content-Length'), 10);
      if (Number.isFinite(len)) setByteLength(len);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const onLoadedMetadata = () => {
    setDuration(audioRef.current.duration);
  };

  const ready = byteLength != null && duration != null;

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', maxWidth: 1200, margin: '0 auto' }}>
      <h1>Waveform por janelas</h1>
      {ready ? (
        <Waveform audioRef={audioRef} src={AUDIO_URL} duration={duration} byteLength={byteLength} />
      ) : (
        <div style={{ color: '#888' }}>carregando metadados…</div>
      )}
      <audio
        ref={audioRef}
        controls
        preload="metadata"
        src={AUDIO_URL}
        onLoadedMetadata={onLoadedMetadata}
        style={{ width: '100%', marginTop: '1rem' }}
      />
    </div>
  );
}
