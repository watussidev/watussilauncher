import fs from 'fs';
import path from 'path';
import extract from 'extract-zip';
import { download, downloadMany, fetchJson, DownloadOpts } from '../net/download';
import { ruleAllows, Rule } from './rules';
import { Paths } from '../paths';
import { log } from '../log';

export interface Artifact { path: string; sha1: string; size: number; url: string; }
export interface Library {
  name: string;
  downloads?: { artifact?: Artifact; classifiers?: Record<string, Artifact> };
  natives?: Record<string, string>;
  rules?: Rule[];
  url?: string;
}
export interface VersionJson {
  id: string;
  inheritsFrom?: string;
  mainClass: string;
  type?: string;
  javaVersion?: { majorVersion: number };
  assetIndex?: { id: string; sha1: string; size: number; url: string };
  assets?: string;
  downloads?: { client: { sha1: string; size: number; url: string } };
  libraries: Library[];
  arguments?: { game?: any[]; jvm?: any[] };
  minecraftArguments?: string;
  logging?: { client?: { argument: string; file: { id: string; sha1: string; size: number; url: string } } };
}

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const RESOURCES = 'https://resources.download.minecraft.net/';

export function versionJsonPath(p: Paths, id: string): string { return path.join(p.versions, id, `${id}.json`); }
export function readVersion(p: Paths, id: string): VersionJson { return JSON.parse(fs.readFileSync(versionJsonPath(p, id), 'utf8')); }

/** Only Mojang/Forge hosts are accepted for library downloads. */
function trusted(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return new URL(url).protocol === 'https:' && ['libraries.minecraft.net', 'piston-data.mojang.com', 'piston-meta.mojang.com', 'launcher.mojang.com',
      'resources.download.minecraft.net', 'maven.minecraftforge.net', 'maven.neoforged.net', 'files.minecraftforge.net'].includes(h);
  } catch { return false; }
}

export function libraryArtifacts(libs: Library[]): Artifact[] {
  const out: Artifact[] = [];
  for (const l of libs) {
    if (!ruleAllows(l.rules)) continue;
    if (l.downloads?.artifact?.url) out.push(l.downloads.artifact);
    const nk = l.natives?.windows?.replace('${arch}', '64');
    if (nk && l.downloads?.classifiers?.[nk]) out.push(l.downloads.classifiers[nk]);
  }
  return out;
}

/** True for jars whose .dll files must be extracted into the natives directory. */
function isNativeJar(l: Library): boolean {
  return /:natives-windows$/.test(l.name) || !!l.natives?.windows;
}

export async function installVanilla(id: string, p: Paths, o: { signal?: AbortSignal; onProgress?: (label: string, done: number, total: number) => void } = {}): Promise<VersionJson> {
  const manifest = await fetchJson<{ versions: { id: string; url: string; sha1: string }[] }>(MANIFEST, {}, o.signal);
  const entry = manifest.versions.find((v) => v.id === id);
  if (!entry) throw new Error(`La versión de Minecraft ${id} no existe`);
  const jsonPath = versionJsonPath(p, id);
  await download({ url: entry.url, dest: jsonPath, sha1: entry.sha1, signal: o.signal });
  const v: VersionJson = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

  const items: DownloadOpts[] = [];
  const c = v.downloads!.client;
  items.push({ url: c.url, dest: path.join(p.versions, id, `${id}.jar`), sha1: c.sha1, size: c.size });
  for (const a of libraryArtifacts(v.libraries)) {
    if (!trusted(a.url)) throw new Error(`URL de librería no confiable: ${a.url}`);
    items.push({ url: a.url, dest: path.join(p.libraries, ...a.path.split('/')), sha1: a.sha1, size: a.size });
  }
  if (v.logging?.client) {
    const f = v.logging.client.file;
    items.push({ url: f.url, dest: path.join(p.assets, 'log_configs', f.id), sha1: f.sha1, size: f.size });
  }
  o.onProgress?.('Descargando Minecraft', 0, 1);
  await downloadMany(items, { signal: o.signal, onProgress: (d, t) => o.onProgress?.('Descargando Minecraft', d, t) });

  // assets
  const ai = v.assetIndex!;
  const idxPath = path.join(p.assets, 'indexes', `${ai.id}.json`);
  await download({ url: ai.url, dest: idxPath, sha1: ai.sha1, size: ai.size, signal: o.signal });
  const objects: Record<string, { hash: string; size: number }> = JSON.parse(fs.readFileSync(idxPath, 'utf8')).objects;
  const seen = new Set<string>();
  const assetItems: DownloadOpts[] = [];
  for (const { hash, size } of Object.values(objects)) {
    if (seen.has(hash) || !/^[a-f0-9]{40}$/.test(hash)) continue;
    seen.add(hash);
    const dest = path.join(p.assets, 'objects', hash.slice(0, 2), hash);
    try { if ((await fs.promises.stat(dest)).size === size) continue; } catch { /* missing */ }
    assetItems.push({ url: `${RESOURCES}${hash.slice(0, 2)}/${hash}`, dest, sha1: hash, size });
  }
  await downloadMany(assetItems, { concurrency: 16, signal: o.signal, onProgress: (d, t) => o.onProgress?.('Descargando recursos', d, t) });

  await extractNatives(v, p);
  log.info('minecraft', `Minecraft ${id} verificado`);
  return v;
}

export function nativesDir(p: Paths, id: string): string { return path.join(p.versions, id, 'natives'); }

async function extractNatives(v: VersionJson, p: Paths): Promise<void> {
  const dir = nativesDir(p, v.id);
  await fs.promises.mkdir(dir, { recursive: true });
  for (const l of v.libraries) {
    if (!ruleAllows(l.rules) || !isNativeJar(l)) continue;
    if (/natives-windows-(arm64|x86)$/.test(l.name)) continue;
    const nk = l.natives?.windows?.replace('${arch}', '64');
    const a = nk ? l.downloads?.classifiers?.[nk] : l.downloads?.artifact;
    if (!a) continue;
    const jar = path.join(p.libraries, ...a.path.split('/'));
    const tmp = path.join(dir, '.tmp');
    await fs.promises.rm(tmp, { recursive: true, force: true });
    await extract(jar, { dir: tmp });
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const f of walk(tmp)) if (f.endsWith('.dll')) await fs.promises.copyFile(f, path.join(dir, path.basename(f)));
    await fs.promises.rm(tmp, { recursive: true, force: true });
  }
}
