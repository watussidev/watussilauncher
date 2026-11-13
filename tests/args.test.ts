import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { buildArgs } from '../src/main/launch/args';

const parent = JSON.parse(fs.readFileSync('tests/fixtures/1.20.1.json', 'utf8'));
const child = JSON.parse(fs.readFileSync('tests/fixtures/forge.json', 'utf8'));
const ctx = { librariesDir: 'D:\w\shared\libraries', versionsDir: 'D:\w\shared\versions', assetsDir: 'D:\w\shared\assets',
  instanceDir: 'D:\w\instances\Watussi', nativesDir: 'D:\w\n', nick: 'Pepe', uuid: 'b50ad385-829d-3141-a216-7e7d7539ba7f', ramMb: 4096, launcherVersion: '1.0.0' };

describe('buildArgs (Forge 1.20.1 real)', () => {
  const a = buildArgs(child, parent, ctx);
  const all = [...a.jvm, a.mainClass, ...a.game];
  it('usa la instancia y el nick', () => {
    expect(a.game[a.game.indexOf('--username') + 1]).toBe('Pepe');
    expect(a.game[a.game.indexOf('--gameDir') + 1]).toBe(ctx.instanceDir);
    expect(a.game[a.game.indexOf('--userType') + 1]).toBe('legacy');
    expect(a.jvm).toContain('-Xmx4096M');
  });
  it('sin variables sin resolver ni rutas .minecraft', () => {
    expect(all.some((x) => x.includes('${'))).toBe(false);
    expect(all.some((x) => /[\\/]\.minecraft([\\/]|$)/i.test(x))).toBe(false);
  });
  it('mainClass de Forge y classpath sin duplicados', () => {
    expect(a.mainClass).toBe(child.mainClass);
    const cp = a.jvm[a.jvm.indexOf('-cp') + 1].split(';');
    expect(new Set(cp).size).toBe(cp.length);
    expect(cp.at(-1)).toMatch(/1\.20\.1-forge-47\.4\.18\.jar$/);
  });
});
