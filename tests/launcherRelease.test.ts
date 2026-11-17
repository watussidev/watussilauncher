import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readInstallerBundle, publishLauncherUpdate } from '../src/main/admin/launcherRelease';

let dir: string;
function bundle(version: string, exeBody = 'EXE-' + version) {
  const name = `VortexLauncher-Setup-${version}.exe`;
  const exe = path.join(dir, name);
  fs.writeFileSync(exe, exeBody);
  fs.writeFileSync(exe + '.blockmap', 'BM');
  const sha = crypto.createHash('sha512').update(exeBody).digest('base64');
  fs.writeFileSync(path.join(dir, 'latest.yml'), `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha}\npath: ${name}\nsha512: ${sha}\nreleaseDate: '2026-11-17T00:00:00.000Z'\n`);
  return exe;
}

function fakeGitHub() {
  let n = 1; const log: string[] = [];
  const store = new Map<number, Buffer>();
  let rel: any = null;
  const g: any = {
    log,
    rel: () => rel,
    getRelease: async () => rel,
    createRelease: async () => { rel = { id: 99, upload_url: '', assets: [] }; log.push('create'); return rel; },
    upload: async (_r: any, name: string, data: Buffer) => { const a = { id: n++, name, size: data.length }; rel.assets.push(a); store.set(a.id, data); log.push('up ' + name); return a; },
    deleteAsset: async (id: number) => { const a = rel.assets.find((x: any) => x.id === id); rel.assets = rel.assets.filter((x: any) => x.id !== id); log.push('del ' + a?.name); },
    renameAsset: async (id: number, name: string) => { rel.assets.find((x: any) => x.id === id).name = name; log.push('ren ' + name); },
    download: async (id: number) => store.get(id)!,
  };
  return g;
}

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-rel-')); });

describe('launcher update publishing', () => {
  it('reads and verifies the installer against latest.yml', async () => {
    const b = await readInstallerBundle(bundle('1.5.0'));
    expect(b.version).toBe('1.5.0');
    expect(b.exeName).toBe('VortexLauncher-Setup-1.5.0.exe');
    expect(b.blockmap).toBeTruthy();
  });

  it('rejects an installer that does not match latest.yml', async () => {
    const exe = bundle('1.5.0');
    fs.writeFileSync(exe, 'tampered');
    await expect(readInstallerBundle(exe)).rejects.toThrow(/no coincide/);
  });

  it('uploads files before swapping latest.yml and removes the old installer', async () => {
    const g = fakeGitHub();
    await publishLauncherUpdate(g, await readInstallerBundle(bundle('1.5.0')), () => {});
    g.log.length = 0;
    await publishLauncherUpdate(g, await readInstallerBundle(bundle('1.6.0')), () => {});
    expect(g.log).toEqual([
      'up VortexLauncher-Setup-1.6.0.exe', 'up VortexLauncher-Setup-1.6.0.exe.blockmap',
      'up latest.yml.new', 'del latest.yml', 'ren latest.yml',
      'del VortexLauncher-Setup-1.5.0.exe', 'del VortexLauncher-Setup-1.5.0.exe.blockmap',
    ]);
    expect(g.rel().assets.map((a: any) => a.name).sort()).toEqual(['VortexLauncher-Setup-1.6.0.exe', 'VortexLauncher-Setup-1.6.0.exe.blockmap', 'latest.yml']);
  });

  it('refuses a version that is not newer than the published one', async () => {
    const g = fakeGitHub();
    await publishLauncherUpdate(g, await readInstallerBundle(bundle('1.5.0')), () => {});
    await expect(publishLauncherUpdate(g, await readInstallerBundle(bundle('1.5.0', 'other')), () => {})).rejects.toThrow(/no es más nueva/);
  });
});
