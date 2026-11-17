import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { download } from '../net/download';
import { Paths } from '../paths';
import { readVersion, versionJsonPath, Library } from '../minecraft/install';
import { log } from '../log';

export function forgeVersionId(mc: string, forge: string): string { return `${mc}-forge-${forge}`; }

export function mavenPath(name: string): string {
  const [g, a, v, cls] = name.split(':');
  const [ver, ext = 'jar'] = v.split('@');
  return [...g.split('.'), a, ver, `${a}-${ver}${cls ? '-' + cls.split('@')[0] : ''}.${ext}`].join('/');
}

/** All libraries the Forge profile needs, whether or not they carry download info. */
export function forgeLibraryPaths(libs: Library[]): string[] {
  return libs.map((l) => l.downloads?.artifact?.path ?? mavenPath(l.name));
}

export function isForgeInstalled(p: Paths, id: string): boolean {
  if (!fs.existsSync(versionJsonPath(p, id))) return false;
  try {
    const v = readVersion(p, id);
    return forgeLibraryPaths(v.libraries).every((rel) => fs.existsSync(path.join(p.libraries, ...rel.split('/'))));
  } catch { return false; }
}

function mcAtLeast(mc: string, major: number, minor: number): boolean {
  const [, a = 0, b = 0] = mc.split('.').map(Number);
  return a > major || (a === major && b >= minor) || mc.split('.')[0] !== '1';
}

/** Installs Forge with its official installer in headless client mode, using the managed JRE. */
export async function ensureForge(mc: string, forge: string, p: Paths, javaExe: string, o: InstallOpts = {}): Promise<string> {
  const id = forgeVersionId(mc, forge);
  if (isForgeInstalled(p, id)) return id;
  // shortcut: installers before 1.13 have no --installClient; add a legacy path if a pack ever needs it
  if (!mcAtLeast(mc, 13, 0)) throw new Error(`Forge para Minecraft ${mc} no está soportado (requiere 1.13 o superior)`);
  const coord = `${mc}-${forge}`;
  return runInstaller(`https://maven.minecraftforge.net/net/minecraftforge/forge/${coord}/forge-${coord}-installer.jar`, id, `Forge ${coord}`, `forge-install-${coord}.log`, p, javaExe, o);
}

export const neoForgeVersionId = (v: string) => `neoforge-${v}`;

/** NeoForge (Minecraft 1.20.2+) ships the same headless installer as Forge. */
export async function ensureNeoForge(v: string, p: Paths, javaExe: string, o: InstallOpts = {}): Promise<string> {
  const id = neoForgeVersionId(v);
  if (isForgeInstalled(p, id)) return id;
  return runInstaller(`https://maven.neoforged.net/releases/net/neoforged/neoforge/${v}/neoforge-${v}-installer.jar`, id, `NeoForge ${v}`, `neoforge-install-${v}.log`, p, javaExe, o);
}

export interface InstallOpts { signal?: AbortSignal; onLog?: (l: string) => void }

/** Downloads an installer (checked against its Maven .sha1) and runs it with --installClient into the shared folder. */
async function runInstaller(url: string, id: string, label: string, logName: string, p: Paths, javaExe: string, o: InstallOpts): Promise<string> {
  const installer = path.join(p.downloads, path.basename(url));
  const shaRes = await fetch(url + '.sha1', { signal: o.signal });
  if (!shaRes.ok) throw new Error(`No existe ${label}`);
  const sha1 = (await shaRes.text()).trim().slice(0, 40);
  await download({ url, dest: installer, sha1, signal: o.signal });

  const profiles = path.join(p.shared, 'launcher_profiles.json');
  if (!fs.existsSync(profiles)) fs.writeFileSync(profiles, JSON.stringify({ profiles: {} }));

  log.info('forge', `Ejecutando instalador ${label}`);
  const java = javaExe.replace(/javaw\.exe$/i, 'java.exe');
  const logFile = fs.createWriteStream(path.join(p.logs, logName));
  const code = await new Promise<number>((res, rej) => {
    const cp = spawn(java, ['-jar', installer, '--installClient', p.shared], { cwd: p.shared, windowsHide: true, signal: o.signal });
    const onData = (b: Buffer) => { logFile.write(b); const s = b.toString().trim(); if (s) o.onLog?.(s.split('\n').pop()!); };
    cp.stdout.on('data', onData); cp.stderr.on('data', onData);
    cp.on('error', rej); cp.on('close', (c) => res(c ?? -1));
  });
  logFile.end();
  if (code !== 0 || !isForgeInstalled(p, id)) throw new Error(`La instalación de ${label} falló (código ${code}). Revisa ${logName}`);
  await fs.promises.rm(installer, { force: true });
  log.info('forge', `${label} instalado (${id})`);
  return id;
}
