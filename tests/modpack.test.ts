import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { validateModpack, assetName, planUpdate, applyUpdate, readInstalled, Modpack } from '../src/main/modpack/manifest';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const base = (files: any[]): any => ({ modpack: 'Watussi', version: '1.0.0', minecraft: '1.20.1', forge: '47.4.18', files });
const f = (p: string, content: string) => ({ path: p, asset: assetName(p), sha256: sha(content), size: Buffer.byteLength(content) });

let server: http.Server; let url = '';
const content: Record<string, string> = { 'mods__a.jar': 'A2', 'mods__b.jar': 'B1', 'config__x.toml': 'X' };
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const name = req.url!.slice(1);
    if (name === 'mods__broken.jar') { req.socket.destroy(); return; }
    if (!(name in content)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200); res.end(content[name]);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as any).port}/`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

const inst = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-')); fs.mkdirSync(path.join(d, 'mods')); return d; };
const put = (d: string, p: string, c: string) => { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), c); };

describe('validateModpack', () => {
  for (const bad of ['../a.jar', 'C:/a.jar', 'mods/../../a.jar', 'saves/x', '/mods/a.jar', 'mods\\..\\..\\a.jar', 'options.txt', 'mods/']) {
    it(`rechaza ruta ${bad}`, () => expect(() => validateModpack(base([{ path: bad, asset: 'x', sha256: 'a'.repeat(64), size: 1 }]))).toThrow());
  }
  it('rechaza hash inválido y versión ausente', () => {
    expect(() => validateModpack(base([{ path: 'mods/a.jar', asset: 'mods__a.jar', sha256: 'zz', size: 1 }]))).toThrow();
    expect(() => validateModpack({ files: [] })).toThrow();
  });
  it('acepta manifiesto válido', () => {
    expect(validateModpack(base([f('mods/a.jar', 'A'), f('config/sub/x.toml', 'X')])).files).toHaveLength(2);
  });
  it('assetName', () => expect(assetName('config/sub/x.toml')).toBe('config__sub__x.toml'));
});

describe('planUpdate', () => {
  it('detecta nuevo, modificado, ausente, eliminado y respeta archivos del jugador', async () => {
    const d = inst();
    put(d, 'mods/a.jar', 'A1');       // modificado en remoto
    put(d, 'mods/old.jar', 'O');      // gestionado antes, ya no está
    put(d, 'mods/mio.jar', 'MIO');    // del jugador: nunca tocar
    put(d, 'config/x.toml', 'X');     // al día
    const installed: Modpack = validateModpack(base([f('mods/a.jar', 'A1'), f('mods/old.jar', 'O'), f('mods/b.jar', 'B1'), f('config/x.toml', 'X')]));
    const remote: Modpack = validateModpack(base([f('mods/a.jar', 'A2'), f('mods/b.jar', 'B1'), f('config/x.toml', 'X')]));
    // mods/b.jar falta en disco aunque figuraba instalado
    const plan = await planUpdate(d, remote, installed);
    expect(plan.download.map((x) => x.path).sort()).toEqual(['mods/a.jar', 'mods/b.jar']);
    expect(plan.remove).toEqual(['mods/old.jar']);
  });
  it('archivo gestionado corrompido se vuelve a descargar', async () => {
    const d = inst(); put(d, 'mods/b.jar', 'CORRUPTO');
    const remote = validateModpack(base([f('mods/b.jar', 'B1')]));
    expect((await planUpdate(d, remote, remote)).download).toHaveLength(1);
  });
});

describe('applyUpdate', () => {
  it('aplica y guarda versión instalada', async () => {
    const d = inst();
    put(d, 'mods/old.jar', 'O'); put(d, 'mods/mio.jar', 'MIO');
    const installed = validateModpack(base([f('mods/old.jar', 'O')]));
    fs.writeFileSync(path.join(d, '.watussi-modpack.json'), JSON.stringify(installed));
    const remote = validateModpack({ ...base([f('mods/a.jar', 'A2'), f('config/x.toml', 'X')]), version: '1.0.1' });
    const plan = await planUpdate(d, remote, installed);
    await applyUpdate(d, remote, plan, { baseUrl: url });
    expect(fs.readFileSync(path.join(d, 'mods/a.jar'), 'utf8')).toBe('A2');
    expect(fs.existsSync(path.join(d, 'mods/old.jar'))).toBe(false);
    expect(fs.readFileSync(path.join(d, 'mods/mio.jar'), 'utf8')).toBe('MIO');
    expect(readInstalled(d)?.version).toBe('1.0.1');
  });
  it('fallo de red a mitad: instalación previa intacta y versión sin avanzar', async () => {
    const d = inst();
    put(d, 'mods/old.jar', 'O');
    const installed = validateModpack(base([f('mods/old.jar', 'O')]));
    fs.writeFileSync(path.join(d, '.watussi-modpack.json'), JSON.stringify(installed));
    const remote = validateModpack({ ...base([f('mods/a.jar', 'A2'), f('mods/broken.jar', 'BR')]), version: '2.0.0' });
    const plan = await planUpdate(d, remote, installed);
    await expect(applyUpdate(d, remote, plan, { baseUrl: url, retries: 0 })).rejects.toThrow();
    expect(fs.readFileSync(path.join(d, 'mods/old.jar'), 'utf8')).toBe('O');
    expect(readInstalled(d)?.version).toBe('1.0.0');
    expect(fs.readdirSync(path.join(d, 'mods')).filter((x) => x.endsWith('.part'))).toEqual([]);
  });
});
