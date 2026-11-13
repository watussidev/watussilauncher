import { describe, it, expect } from 'vitest';
import { validateModpack } from '../src/main/modpack/manifest';
import { clampRam } from '../src/main/system';

const base = (files: any[]) => ({ modpack: 'W', version: '1.0.0', minecraft: '1.20.1', forge: '47.4.18', files });
const f = (path: string, asset = 'a.jar') => ({ path, asset, sha256: 'a'.repeat(64), size: 1 });

describe('review fixes', () => {
  for (const bad of ['mods/CON', 'mods/nul.jar', 'config/aux', 'mods/COM1.txt', 'mods/foo.jar.', 'mods/x.jar ']) {
    it(`rechaza nombre reservado/alias de Windows: "${bad}"`, () => expect(() => validateModpack(base([f(bad)]))).toThrow());
  }
  it('rechaza assets duplicados', () => {
    expect(() => validateModpack(base([f('mods/a.jar', 'same.jar'), f('mods/b.jar', 'same.jar')]))).toThrow();
  });
  it('clampRam con NaN o texto usa un valor válido', () => {
    expect(Number.isFinite(clampRam(NaN, 16384).mb)).toBe(true);
    expect(Number.isFinite(clampRam('abc' as any, 16384).mb)).toBe(true);
  });
});
