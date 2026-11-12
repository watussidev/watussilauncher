import { describe, it, expect } from 'vitest';
import { validateNick, offlineUuid } from '../src/main/auth/offline';
import { clampRam } from '../src/main/system';

describe('offline auth', () => {
  it('uuid offline estándar', () => {
    expect(offlineUuid('Notch')).toBe('b50ad385-829d-3141-a216-7e7d7539ba7f');
  });
  it('valida nick', () => {
    expect(validateNick('Pepe_12')).toBeNull();
    expect(validateNick('ab')).not.toBeNull();
    expect(validateNick('a-b')).not.toBeNull();
    expect(validateNick('x'.repeat(17))).not.toBeNull();
    expect(validateNick('')).not.toBeNull();
  });
});

describe('clampRam', () => {
  it('recorta a total - 2GB', () => {
    expect(clampRam(16000, 8192)).toEqual({ mb: 6144, clamped: true });
    expect(clampRam(1000, 8192)).toEqual({ mb: 2048, clamped: true });
    expect(clampRam(4096, 16384)).toEqual({ mb: 4096, clamped: false });
  });
});
