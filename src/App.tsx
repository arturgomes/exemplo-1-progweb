import { useEffect, useState } from 'react';
import Waveform from './Waveform';

const AUDIO_URL = '/audio';

export default function App() {
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const [byteLength, setByteLength] = useState<number | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [mime, setMime] = useState<string | undefined>(undefined);

  useEffect(() => {
    let isCancelled = false;
    fetch(AUDIO_URL, { method: 'HEAD' }).then((response) => {
      if (isCancelled) return;
      if (response.headers.get('Accept-Ranges') !== 'bytes') {
        console.warn('server does not advertise Accept-Ranges: bytes');
      }
      const contentLengthHeader = response.headers.get('Content-Length');
      const contentLength = contentLengthHeader ? parseInt(contentLengthHeader, 10) : NaN;
      if (Number.isFinite(contentLength)) setByteLength(contentLength);
      const contentTypeHeader = response.headers.get('Content-Type');
      if (contentTypeHeader) setMime(contentTypeHeader.split(';')[0].trim());
    });
    return () => {
      isCancelled = true;
    };
  }, []);

  const handleLoadedMetadata = (event: React.SyntheticEvent<HTMLAudioElement>) => {
    const value = event.currentTarget.duration;
    if (Number.isFinite(value)) setDuration(value);
  };

  const ready = audioElement !== null && byteLength !== null && duration !== null;

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', maxWidth: 1200, margin: '0 auto' }}>
      <h1>Windowed waveform (wavesurfer)</h1>
      {/* Single shared audio element. Visible native controls = the player UI.
          Wavesurfer attaches to this same element as its media source — one
          set of Range requests, one seek target, no DOM reparenting fights. */}
      <audio
        ref={setAudioElement}
        src={AUDIO_URL}
        preload="metadata"
        controls
        onLoadedMetadata={handleLoadedMetadata}
        style={{ width: '100%', marginBottom: 8 }}
      />
      {ready ? (
        <Waveform
          src={AUDIO_URL}
          audioElement={audioElement}
          duration={duration}
          byteLength={byteLength}
          mime={mime}
        />
      ) : (
        <div style={{ color: '#888' }}>
          loading metadata… (byteLength: {byteLength ?? 'pending'}, duration:{' '}
          {duration ?? 'pending'})
        </div>
      )}
    </div>
  );
}
