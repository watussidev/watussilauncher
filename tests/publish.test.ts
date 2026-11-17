import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { buildPublish, bumpPatch } from '../src/main/admin/publish';
import { validateModpack } from '../src/main/modpack/manifest';

const tmpFile = (c: string) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pb-')), 'a.jar'); fs.writeFileSync(f, c); return f; };
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const cur = validateModpack({ modpack: 'Watussi', version: '1.0.3', minecraft: '1.20.1', forge: '47.4.18',
  files: [{ path: 'mods/old.jar', asset: 'x-mods__old.jar', sha256: sha('O'), size: 1 }] });
const meta = { minecraft: '1.20.1', loader: 'forge', loaderVersion: '47.4.18' };

describe('buildPublish', () => {
  it('añade con hash y sube versión', async () => {
    const plan = await buildPublish(cur, [{ localPath: tmpFile('A'), destPath: 'mods/a.jar' }], [], meta);
    expect(plan.next.version).toBe('1.0.4');
    const f = plan.next.files.find((x) => x.path === 'mods/a.jar')!;
    expect(f.sha256).toBe(sha('A'));
    expect(f.asset).toBe(sha('A').slice(0, 10) + '-mods__a.jar');
    expect(plan.added).toEqual(['mods/a.jar']);
  });
  it('rechaza destino no permitido', async () => {
    await expect(buildPublish(cur, [{ localPath: tmpFile('A'), destPath: 'saves/x' }], [], meta)).rejects.toThrow();
    await expect(buildPublish(cur, [{ localPath: tmpFile('A'), destPath: 'mods/../../x.jar' }], [], meta)).rejects.toThrow();
  });
  it('quita archivos', async () => {
    const plan = await buildPublish(cur, [], ['mods/old.jar'], meta);
    expect(plan.next.files).toEqual([]);
    expect(plan.removed).toEqual(['mods/old.jar']);
  });
  it('primer publish = 1.0.0', async () => {
    expect((await buildPublish(null, [], [], meta)).next.version).toBe('1.0.0');
    expect(bumpPatch('2.4.9')).toBe('2.4.10');
  });
});
