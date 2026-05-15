import { describe, it, expect } from 'vitest';
import { timeToByte, findMp3FrameStart, isWavMime, isMp3Mime } from './audioSlice';

describe('timeToByte', () => {
  it('maps time to proportional byte position', () => {
    expect(timeToByte(0, 100, 1000)).toBe(0);
    expect(timeToByte(50, 100, 1000)).toBe(500);
    expect(timeToByte(100, 100, 1000)).toBe(999);
  });

  it('clamps negative time to zero', () => {
    expect(timeToByte(-10, 100, 1000)).toBe(0);
  });

  it('clamps time beyond duration to last byte', () => {
    expect(timeToByte(200, 100, 1000)).toBe(999);
  });

  it('floors the byte index (never returns a fractional position)', () => {
    expect(timeToByte(1, 3, 10)).toBe(3);
  });

  it('never returns a byte index >= totalBytes', () => {
    expect(timeToByte(100, 100, 1000)).toBeLessThan(1000);
  });
});

describe('findMp3FrameStart', () => {
  it('returns 0 when sync word is at the start', () => {
    const bytes = new Uint8Array([0xff, 0xfb, 0x00, 0x00]);
    expect(findMp3FrameStart(bytes)).toBe(0);
  });

  it('finds sync word after garbage prefix (e.g., ID3 tag)', () => {
    const bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0xff, 0xe0, 0x00]);
    expect(findMp3FrameStart(bytes)).toBe(4);
  });

  it('returns -1 when no frame sync is present', () => {
    const bytes = new Uint8Array([0x00, 0x11, 0x22, 0xff, 0x0f, 0x33]);
    expect(findMp3FrameStart(bytes)).toBe(-1);
  });

  it('accepts any top-3-bits-set second byte (mask 0xe0)', () => {
    const bytes = new Uint8Array([0xff, 0xfa]);
    expect(findMp3FrameStart(bytes)).toBe(0);
  });

  it('returns -1 for empty input', () => {
    expect(findMp3FrameStart(new Uint8Array(0))).toBe(-1);
  });
});

describe('isWavMime', () => {
  it.each(['audio/wav', 'audio/wave', 'audio/x-wav', 'AUDIO/WAV', 'audio/wav; codecs=1'])(
    'recognises %s as WAV',
    (mime) => {
      expect(isWavMime(mime)).toBe(true);
    },
  );

  it('rejects unrelated MIMEs', () => {
    expect(isWavMime('audio/mpeg')).toBe(false);
    expect(isWavMime('video/mp4')).toBe(false);
    expect(isWavMime(undefined)).toBe(false);
    expect(isWavMime('')).toBe(false);
  });
});

describe('isMp3Mime', () => {
  it.each(['audio/mpeg', 'audio/mp3', 'AUDIO/MPEG'])('recognises %s as MP3', (mime) => {
    expect(isMp3Mime(mime)).toBe(true);
  });

  it('rejects WAV and undefined', () => {
    expect(isMp3Mime('audio/wav')).toBe(false);
    expect(isMp3Mime(undefined)).toBe(false);
  });
});
