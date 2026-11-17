import fs from 'fs';
import path from 'path';
import { download, downloadMany, fileHash, fetchJson, DownloadOpts } from '../net/download';
import { log } from '../log';
import { Loader, isLoader, LOADER_LABEL } from '../loaders/loaders';

export interface ModFile { path: string; asset: string; sha256: string; size: number; }
/** `forge` is kept only for Forge packs, so launchers older than 1.6 can still read them. */
export interface Modpack { modpack: string; version: string; minecraft: string; loader: Loader; loaderVersion: string; forge?: string; java?: number; files: ModFile[]; }

export const ALLOWED_DIRS = ['mods', 'config', 'resourcepacks', 'shaderpacks', 'defaultconfigs', 'kubejs'];
const SEGMENT_RE = /^[A-Za-z0-9._\-+ ()[\]]+$/;
const ASSET_RE = /^[A-Za-z0-9._\-+]+$/;
export const INSTALLED_FILE = '.watussi-modpack.json';

/** Throws unless `p` is a relative forward-slash path inside an allowed modpack folder. */
export function checkPath(p: unknown): string {
  if (typeof p !== 'string' || !p) throw new Error('Ruta vacía en el manifiesto');
  const parts = p.split('/');
  if (parts.length < 2 || !ALLOWED_DIRS.includes(parts[0])) throw new Error(`Ruta no permitida: ${p}`);
  for (const s of parts) {
    // Win32 strips trailing dots/spaces (aliasing another file) and maps reserved names to devices
    if (!SEGMENT_RE.test(s) || /[. ]$/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) throw new Error(`Ruta no permitida: ${p}`);
  }
  return p;
}

/** GitHub release assets are flat, so the folder is encoded in the name. */
export function assetName(p: string): string {
  return p.split('/').map((s) => s.replace(/[^A-Za-z0-9._\-+]/g, '.')).join('__');
}

export function validateModpack(x: any): Modpack {
  if (!x || typeof x !== 'object') throw new Error('Manifiesto inválido');
  for (const k of ['modpack', 'version', 'minecraft']) if (typeof x[k] !== 'string' || !x[k]) throw new Error(`Manifiesto sin "${k}"`);
  if (!/^\d+\.\d+(\.\d+)?$/.test(x.minecraft)) throw new Error('Versión de Minecraft inválida');
  // manifests from before multi-loader support only have "forge"
  const loader: Loader = x.loader === undefined && typeof x.forge === 'string' ? 'forge' : x.loader;
  if (!isLoader(loader)) throw new Error(`Loader desconocido: ${x.loader}`);
  const loaderVersion = loader === 'vanilla' ? '' : (x.loaderVersion ?? x.forge);
  if (loader !== 'vanilla' && (typeof loaderVersion !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.+-]{0,63}$/.test(loaderVersion))) throw new Error(`Versión de ${LOADER_LABEL[loader]} inválida`);
  if (!Array.isArray(x.files)) throw new Error('Manifiesto sin lista de archivos');
  const seen = new Set<string>();
  const assets = new Set<string>();
  const files: ModFile[] = x.files.map((f: any) => {
    const p = checkPath(f?.path);
    const key = p.toLowerCase(); // Windows: case-insensitive
    if (seen.has(key)) throw new Error(`Ruta duplicada: ${p}`);
    seen.add(key);
    if (typeof f.asset !== 'string' || !ASSET_RE.test(f.asset)) throw new Error(`Asset inválido: ${f.asset}`);
    if (assets.has(f.asset.toLowerCase())) throw new Error(`Asset duplicado: ${f.asset}`);
    assets.add(f.asset.toLowerCase());
    if (typeof f.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(f.sha256)) throw new Error(`SHA-256 inválido en ${p}`);
    if (!Number.isInteger(f.size) || f.size < 0) throw new Error(`Tamaño inválido en ${p}`);
    return { path: p, asset: f.asset, sha256: f.sha256.toLowerCase(), size: f.size };
  });
  const out: Modpack = { modpack: x.modpack, version: x.version, minecraft: x.minecraft, loader, loaderVersion, ...(loader === 'forge' ? { forge: loaderVersion } : {}), files };
  if (x.java != null && x.java !== '') {
    const j = Number(x.java);
    if (!Number.isInteger(j) || j < 8 || j > 99) throw new Error('Versión de Java inválida');
    out.java = j;
  }
  return out;
}

/** Resolves a validated manifest path and re-checks containment (defense in depth). */
export function resolveIn(instanceDir: string, p: string): string {
  const root = path.resolve(instanceDir);
  const abs = path.resolve(root, ...checkPath(p).split('/'));
  if (!abs.startsWith(root + path.sep)) throw new Error(`Ruta fuera de la instancia: ${p}`);
  return abs;
}

export function readInstalled(instanceDir: string): Modpack | null {
  try { return validateModpack(JSON.parse(fs.readFileSync(path.join(instanceDir, INSTALLED_FILE), 'utf8'))); }
  catch { return null; }
}

export interface UpdatePlan { download: ModFile[]; remove: string[]; }

export async function planUpdate(instanceDir: string, remote: Modpack, installed: Modpack | null): Promise<UpdatePlan> {
  const dl: ModFile[] = [];
  for (const f of remote.files) {
    const abs = resolveIn(instanceDir, f.path);
    let ok = false;
    try { ok = (await fs.promises.stat(abs)).size === f.size && (await fileHash(abs, 'sha256')) === f.sha256; } catch { /* missing */ }
    if (!ok) dl.push(f);
  }
  const remoteKeys = new Set(remote.files.map((f) => f.path.toLowerCase()));
  // Only files this launcher installed before are ever deleted; anything else belongs to the player.
  const remove = (installed?.files ?? []).map((f) => f.path).filter((p) => !remoteKeys.has(p.toLowerCase()) && fs.existsSync(resolveIn(instanceDir, p)));
  return { download: dl, remove };
}

export interface ApplyOpts { baseUrl: string; signal?: AbortSignal; onProgress?: (done: number, total: number) => void; retries?: number; }

/** Stages every download first; the instance is only touched once all files verified. */
export async function applyUpdate(instanceDir: string, remote: Modpack, plan: UpdatePlan, o: ApplyOpts): Promise<void> {
  const staging = path.join(instanceDir, '.watussi-staging');
  await fs.promises.mkdir(staging, { recursive: true });
  const items: DownloadOpts[] = plan.download.map((f) => ({
    url: o.baseUrl + encodeURIComponent(f.asset), dest: path.join(staging, f.asset), sha256: f.sha256, size: f.size, retries: o.retries,
  }));
  try {
    await downloadMany(items, { signal: o.signal, onProgress: o.onProgress, concurrency: 4 });
  } catch (e) {
    log.error('updater', 'Descarga del modpack fallida; instalación previa conservada', e);
    throw e;
  }
  for (const f of plan.download) {
    const dest = resolveIn(instanceDir, f.path);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.rm(dest, { force: true });
    await fs.promises.rename(path.join(staging, f.asset), dest);
  }
  for (const p of plan.remove) {
    await fs.promises.rm(resolveIn(instanceDir, p), { force: true });
    log.info('updater', `Eliminado (ya no está en el modpack): ${p}`);
  }
  const target = path.join(instanceDir, INSTALLED_FILE);
  await fs.promises.writeFile(target + '.tmp', JSON.stringify(remote, null, 2));
  await fs.promises.rename(target + '.tmp', target);
  await fs.promises.rm(staging, { recursive: true, force: true });
  log.info('updater', `Modpack ${remote.version} instalado (${plan.download.length} descargados, ${plan.remove.length} eliminados)`);
}

export function releaseBaseUrl(repo: string, tag: string): string {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/`;
}

export interface PackSource { manifestUrl: string; baseUrl: string; }

/** Default: the modpack's own release; an admin-set https manifest_url overrides it (files are resolved next to it). */
export function packSource(repo: string, entry: { tag: string; manifest_url?: string }): PackSource {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Repositorio inválido');
  const manifestUrl = entry.manifest_url || releaseBaseUrl(repo, entry.tag) + 'modpack.json';
  if (new URL(manifestUrl).protocol !== 'https:') throw new Error('El manifiesto debe usar https');
  return { manifestUrl, baseUrl: manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1) };
}

/** modpack.json is the last asset the admin uploads, so its presence marks a complete release. */
export async function fetchRemote(src: PackSource, signal?: AbortSignal): Promise<Modpack> {
  const sep = src.manifestUrl.includes('?') ? '&' : '?';
  return validateModpack(await fetchJson(src.manifestUrl + sep + 't=' + Date.now(), {}, signal));
}
