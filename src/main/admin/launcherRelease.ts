import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GitHub, Release } from './publish';
import { log } from '../log';

export const LAUNCHER_TAG = 'Launcherupdate';
const FEED = 'latest.yml';

export interface InstallerBundle { version: string; exe: string; exeName: string; feed: string; blockmap: string | null; }

const unquote = (v: string) => v.trim().replace(/^['"]|['"]$/g, '');

/**
 * Reads the electron-builder output next to the chosen installer: latest.yml must describe exactly this .exe
 * (same name and sha512), otherwise players would download a file that fails verification.
 */
export async function readInstallerBundle(exe: string): Promise<InstallerBundle> {
  if (!/\.exe$/i.test(exe)) throw new Error('Elige el instalador .exe generado con "npm run dist".');
  const dir = path.dirname(exe);
  const feed = path.join(dir, FEED);
  let yml: string;
  try { yml = await fs.promises.readFile(feed, 'utf8'); } catch { throw new Error(`Falta ${FEED} junto al instalador (está en la carpeta dist).`); }
  const field = (k: string) => { const m = yml.match(new RegExp(`^${k}:\\s*(.+)$`, 'm')); return m ? unquote(m[1]) : ''; };
  const version = field('version'); const exeName = field('path'); const sha512 = field('sha512');
  if (!/^\d+\.\d+\.\d+$/.test(version) || !exeName || !sha512) throw new Error(`${FEED} no es válido.`);
  if (exeName !== path.basename(exe)) throw new Error(`${FEED} corresponde a ${exeName}, no a ${path.basename(exe)}.`);
  const actual = crypto.createHash('sha512').update(await fs.promises.readFile(exe)).digest('base64');
  if (actual !== sha512) throw new Error('El instalador no coincide con latest.yml (¿lo recompilaste después?). Vuelve a ejecutar "npm run dist".');
  const bm = exe + '.blockmap';
  return { version, exe, exeName, feed, blockmap: fs.existsSync(bm) ? bm : null };
}

const newer = (a: string, b: string) => {
  const x = a.split('.').map(Number); const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

/**
 * Uploads installer + blockmap first, then swaps latest.yml in (upload as .new, delete old, rename):
 * players only ever see a feed whose files already exist. Old installers are removed last.
 */
export async function publishLauncherUpdate(g: GitHub, b: InstallerBundle, onProgress: (label: string, done: number, total: number) => void): Promise<string> {
  let rel: Release | null = await g.getRelease(LAUNCHER_TAG);
  if (!rel) {
    log.info('admin', `Creando release ${LAUNCHER_TAG}`);
    rel = await g.createRelease(LAUNCHER_TAG, 'Actualización del launcher', 'Instaladores del launcher. Se gestiona desde el Admin Panel; no borres latest.yml.');
  }
  const published = rel.assets.find((a) => a.name === FEED);
  if (published) {
    const cur = (await g.download(published.id)).toString('utf8').match(/^version:\s*(.+)$/m)?.[1];
    if (cur && !newer(b.version, unquote(cur))) throw new Error(`La versión ${b.version} no es más nueva que la publicada (${unquote(cur)}). Sube "version" en package.json.`);
  }
  const files: [string, string][] = [[b.exeName, b.exe], ...(b.blockmap ? [[b.exeName + '.blockmap', b.blockmap] as [string, string]] : [])];
  let n = 0; const total = files.length + 1;
  for (const [name, file] of files) {
    onProgress(`Subiendo ${name}`, n++, total);
    for (const a of rel.assets.filter((x) => x.name === name)) await g.deleteAsset(a.id); // re-upload of a failed attempt
    await g.upload(rel, name, await fs.promises.readFile(file));
  }
  onProgress('Publicando versión', n++, total);
  for (const a of rel.assets.filter((x) => x.name === FEED + '.new')) await g.deleteAsset(a.id);
  const staged = await g.upload(rel, FEED + '.new', await fs.promises.readFile(b.feed));
  if (published) await g.deleteAsset(published.id);
  await g.renameAsset(staged.id, FEED);
  const keep = new Set([FEED, FEED + '.new', ...files.map(([name]) => name)]);
  for (const a of rel.assets) if (!keep.has(a.name)) await g.deleteAsset(a.id);
  onProgress('Listo', total, total);
  log.info('admin', `Launcher ${b.version} publicado en ${LAUNCHER_TAG}`);
  return b.version;
}
