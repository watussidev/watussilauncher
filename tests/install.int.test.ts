import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { P, ensureTree } from '../src/main/paths';
import { ensureJava } from '../src/main/java/java';
import { installVanilla } from '../src/main/minecraft/install';
import { ensureForge, isForgeInstalled } from '../src/main/forge/forge';

// Real network test. Run with: RUN_NET=1 WATUSSI_TEST_ROOT=<dir> npx vitest run tests/install.int.test.ts
const root = process.env.WATUSSI_TEST_ROOT!;
describe.runIf(process.env.RUN_NET)('instalación real', () => {
  it('Java + Minecraft 1.20.1 + Forge 47.4.18', async () => {
    await ensureTree(root);
    const p = P(root);
    const v = await installVanilla('1.20.1', p);
    expect(v.javaVersion?.majorVersion).toBe(17);
    expect(fs.existsSync(path.join(p.versions, '1.20.1', '1.20.1.jar'))).toBe(true);
    const t0 = Date.now();
    const java = await ensureJava(17, p.runtimeJava, p.downloads);
    expect(fs.existsSync(java)).toBe(true);
    const id = await ensureForge('1.20.1', '47.4.18', p, java);
    expect(isForgeInstalled(p, id)).toBe(true);
    const t1 = Date.now();
    await ensureJava(17, p.runtimeJava, p.downloads);
    await ensureForge('1.20.1', '47.4.18', p, java);
    expect(Date.now() - t1).toBeLessThan(5000);
    console.log('primera instalación ms', t1 - t0);
  }, 30 * 60 * 1000);
});
