import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { P, ensureTree, ensureInstance } from '../src/main/paths';
import { syncModpack, prepareGame, gameArgv } from '../src/main/pipeline';
import { offlineUuid } from '../src/main/auth/offline';
import { launchGame } from '../src/main/launch/launch';

// Real network + real game launch. Run with: RUN_NET=1 WATUSSI_TEST_ROOT=<dir> npx vitest run tests/multi.int.test.ts
const root = process.env.WATUSSI_TEST_ROOT!;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const assets: Record<string, string> = {};
const manifests: Record<string, any> = {};
let server: http.Server; let base = '';

function setPack(tag: string, version: string, minecraft: string, forge: string, files: Record<string, string>) {
  manifests[tag] = { modpack: tag, version, minecraft, forge, files: Object.entries(files).map(([p, c]) => {
    const asset = `${sha(c).slice(0, 10)}-${p.replace(/\//g, '__')}`; assets[asset] = c;
    return { path: p, asset, sha256: sha(c), size: Buffer.byteLength(c) };
  }) };
}
const src = (tag: string) => ({ manifestUrl: `${base}${tag}/modpack.json`, baseUrl: `${base}${tag}/` });

function hashTree(dir: string): string {
  const h = crypto.createHash('sha256');
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'logs' && e.name !== 'crash-reports') walk(f); } else h.update(path.relative(dir, f) + fs.readFileSync(f).toString('base64'));
  } };
  walk(dir); return h.digest('hex');
}

async function launchUntilLoaded(p: ReturnType<typeof P>, dir: string, versionId: string, javaExe: string, nick: string): Promise<string> {
  const argv = gameArgv(p, dir, versionId, nick, offlineUuid(nick), 3072, 'test');
  const latest = path.join(dir, 'logs', 'latest.log');
  fs.rmSync(latest, { force: true });
  return new Promise((resolve, reject) => {
    const cp = launchGame(javaExe, argv, dir, p.logs, (code) => { clearInterval(iv); reject(new Error(`Minecraft salió antes de cargar (${code})`)); });
    const iv = setInterval(() => {
      const l = fs.existsSync(latest) ? fs.readFileSync(latest, 'utf8') : '';
      if (l.includes(`Setting user: ${nick}`) && /Sound engine started|Created: \d+x\d+x\d+ minecraft:textures\/atlas/.test(l)) {
        clearInterval(iv); cp.removeAllListeners('exit'); cp.kill(); resolve(l);
      }
    }, 2000);
    setTimeout(() => { clearInterval(iv); cp.kill(); reject(new Error('timeout')); }, 300000);
  });
}

describe.runIf(process.env.RUN_NET)('multi-modpack real', () => {
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const [, tag, name] = req.url!.split('?')[0].split('/');
      if (name === 'modpack.json' && manifests[tag]) { res.writeHead(200); res.end(JSON.stringify(manifests[tag])); return; }
      if (assets[name]) { res.writeHead(200); res.end(assets[name]); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as any).port}/`;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });

  it('dos modpacks con distinto Minecraft, aislados, ambos arrancan; actualizar uno no toca el otro', async () => {
    await ensureTree(root);
    const p = P(root);
    const noop = () => {};
    const sig = new AbortController().signal;
    setPack('SMP', '1.0.0', '1.20.1', '47.4.18', { 'config/watussi.toml': 'smp=1' });
    setPack('Apoc', '2.0.0', '1.19.2', '43.4.0', { 'config/watussi.toml': 'apoc=1', 'config/extra.json': '{}' });

    const smp = await ensureInstance(root, 'watussi-smp', 'SMP');
    const apoc = await ensureInstance(root, 'watussi-apocalypse', 'Apoc');
    fs.writeFileSync(path.join(apoc, 'saves', 'mundo-apoc.dat'), 'mundo');

    const a = await syncModpack(smp, src('SMP'), sig, noop);
    const b = await syncModpack(apoc, src('Apoc'), sig, noop);
    expect(fs.readFileSync(path.join(smp, 'config/watussi.toml'), 'utf8')).toBe('smp=1');
    expect(fs.readFileSync(path.join(apoc, 'config/watussi.toml'), 'utf8')).toBe('apoc=1');
    expect(fs.existsSync(path.join(smp, 'config/extra.json'))).toBe(false);

    const ga = await prepareGame(p, a.pack, sig, noop);
    const gb = await prepareGame(p, b.pack, sig, noop);
    expect(ga.versionId).toBe('1.20.1-forge-47.4.18');
    expect(gb.versionId).toBe('1.19.2-forge-43.4.0');

    const logB = await launchUntilLoaded(p, apoc, gb.versionId, gb.javaExe, 'ApocTester');
    expect(logB).toMatch(/Forge mod loading, version 43\.4\.0, for MC 1\.19\.2/);

    const apocBefore = hashTree(apoc);
    setPack('SMP', '1.0.1', '1.20.1', '47.4.18', { 'config/watussi.toml': 'smp=2', 'config/nuevo.toml': 'n' });
    const a2 = await syncModpack(smp, src('SMP'), sig, noop);
    expect(a2.changed).toBe(2);
    expect(fs.readFileSync(path.join(smp, 'config/watussi.toml'), 'utf8')).toBe('smp=2');
    expect(hashTree(apoc)).toBe(apocBefore);
    expect(fs.readFileSync(path.join(apoc, 'saves', 'mundo-apoc.dat'), 'utf8')).toBe('mundo');

    const logA = await launchUntilLoaded(p, smp, ga.versionId, ga.javaExe, 'SmpTester');
    expect(logA).toMatch(/Forge mod loading, version 47\.4\.18, for MC 1\.20\.1/);
    expect(logA).toContain(smp.replace(/\//g, '\\'));
  }, 30 * 60 * 1000);
});
