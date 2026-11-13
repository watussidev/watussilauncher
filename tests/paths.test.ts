import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureTree, ensureInstance, P } from '../src/main/paths';

describe('ensureTree / ensureInstance', () => {
  it('crea la estructura compartida y la instancia, sin borrar nada existente', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
    await ensureTree(root);
    const p = P(root);
    for (const d of [p.launcherConfig, p.logs, p.cache, p.instances, p.runtimeJava, p.shared, p.versions, p.libraries, p.assets, p.downloads]) {
      expect(fs.statSync(d).isDirectory()).toBe(true);
    }
    const inst = await ensureInstance(root, 'watussi-smp', 'Deadlock');
    for (const d of ['mods', 'config', 'saves', 'resourcepacks', 'shaderpacks']) expect(fs.statSync(path.join(inst, d)).isDirectory()).toBe(true);
    fs.writeFileSync(path.join(inst, 'mods', 'mio.jar'), 'x');
    await ensureTree(root);
    await ensureInstance(root, 'watussi-smp', 'Deadlock');
    expect(fs.readFileSync(path.join(inst, 'mods', 'mio.jar'), 'utf8')).toBe('x');
  });
});
