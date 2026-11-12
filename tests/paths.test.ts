import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureTree, P } from '../src/main/paths';

describe('ensureTree', () => {
  it('crea la estructura y no borra nada existente', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
    await ensureTree(root);
    const p = P(root);
    for (const d of [p.launcherConfig, p.logs, p.cache, p.instance, p.mods, p.runtimeJava, p.shared, p.versions, p.libraries, p.assets, p.downloads,
      path.join(p.instance, 'config'), path.join(p.instance, 'saves'), path.join(p.instance, 'resourcepacks'), path.join(p.instance, 'shaderpacks')]) {
      expect(fs.statSync(d).isDirectory()).toBe(true);
    }
    fs.writeFileSync(path.join(p.mods, 'mio.jar'), 'x');
    await ensureTree(root);
    expect(fs.readFileSync(path.join(p.mods, 'mio.jar'), 'utf8')).toBe('x');
  });
});
