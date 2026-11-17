import fs from 'fs';
import path from 'path';

export const LEGACY_INSTANCE = 'Watussi';
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const INSTANCE_SUBDIRS = ['mods', 'config', 'resourcepacks', 'shaderpacks', 'saves'];

export function P(root: string) {
  const shared = path.join(root, 'shared');
  return {
    root,
    launcherConfig: path.join(root, 'launcher', 'config'),
    logs: path.join(root, 'launcher', 'logs'),
    cache: path.join(root, 'launcher', 'cache'),
    instances: path.join(root, 'instances'),
    runtimeJava: path.join(root, 'runtime', 'java'),
    shared,
    versions: path.join(shared, 'versions'),
    libraries: path.join(shared, 'libraries'),
    assets: path.join(shared, 'assets'),
    downloads: path.join(root, 'downloads'),
  };
}
export type Paths = ReturnType<typeof P>;

/** Shared folders only; each modpack instance is created when it is first installed. */
export async function ensureTree(root: string): Promise<void> {
  const p = P(root);
  for (const d of [p.launcherConfig, p.logs, p.cache, p.instances, p.runtimeJava, p.versions, p.libraries, p.assets, p.downloads]) {
    await fs.promises.mkdir(d, { recursive: true });
  }
}

export function instanceDir(root: string, id: string): string {
  if (!ID_RE.test(id)) throw new Error(`Identificador de modpack inválido: ${id}`);
  return path.join(root, 'instances', id);
}

export interface InstanceMeta { id: string; tag: string; createdAt: string; lastPlayed?: string; }

export function readInstanceMeta(dir: string): InstanceMeta | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'instance.json'), 'utf8')); } catch { return null; }
}

export function writeInstanceMeta(dir: string, meta: InstanceMeta): void {
  const f = path.join(dir, 'instance.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify(meta, null, 2));
  fs.renameSync(f + '.tmp', f);
}

export async function ensureInstance(root: string, id: string, tag: string): Promise<string> {
  const dir = instanceDir(root, id);
  for (const d of INSTANCE_SUBDIRS) await fs.promises.mkdir(path.join(dir, d), { recursive: true });
  const meta = readInstanceMeta(dir);
  if (!meta || meta.tag !== tag) writeInstanceMeta(dir, { createdAt: new Date().toISOString(), ...meta, id, tag });
  return dir;
}

/** Installed instances found on disk, so players can still play when the catalog is unreachable or the pack was removed from it. */
export function localInstances(root: string): { id: string; tag: string; name: string }[] {
  const out: { id: string; tag: string; name: string }[] = [];
  let dirs: string[] = [];
  try { dirs = fs.readdirSync(path.join(root, 'instances')); } catch { return out; }
  for (const id of dirs) {
    if (!ID_RE.test(id)) continue;
    const dir = path.join(root, 'instances', id);
    const meta = readInstanceMeta(dir);
    let name: unknown;
    try { name = JSON.parse(fs.readFileSync(path.join(dir, '.watussi-modpack.json'), 'utf8')).modpack; } catch { continue; }
    if (meta?.tag) out.push({ id, tag: meta.tag, name: typeof name === 'string' && name.trim() ? name.slice(0, 60) : id });
  }
  return out;
}

/** v1.0 kept the single modpack in instances/Watussi; move it under its catalog id without touching contents. */
export async function migrateLegacyInstance(root: string, id: string, tag: string): Promise<boolean> {
  const legacy = path.join(root, 'instances', LEGACY_INSTANCE);
  const target = instanceDir(root, id);
  if (!fs.existsSync(legacy) || fs.existsSync(target)) return false;
  await fs.promises.rename(legacy, target);
  writeInstanceMeta(target, { id, tag, createdAt: new Date().toISOString() });
  return true;
}

export const DATA_DIR = '.V O R T E X';
const LEGACY_DATA_DIR = '.watussi';

/**
 * Default root: %APPDATA%\.V O R T E X, overridable via pointer file in the app's own userData.
 * A pre-Vortex %APPDATA%\.watussi is renamed once so players keep their worlds and downloads.
 */
export function resolveRoot(appData: string, pointerFile: string): string {
  try {
    const { root } = JSON.parse(fs.readFileSync(pointerFile, 'utf8'));
    if (typeof root === 'string' && path.isAbsolute(root)) return root; // a folder the player chose stays as is
  } catch { /* no pointer yet */ }
  const root = path.join(appData, DATA_DIR);
  const legacy = path.join(appData, LEGACY_DATA_DIR);
  if (!fs.existsSync(root) && fs.existsSync(legacy)) {
    try { fs.renameSync(legacy, root); } catch { return legacy; } // locked (game open?): keep using it, retry next start
  }
  return root;
}

export function writeRootPointer(pointerFile: string, root: string): void {
  fs.mkdirSync(path.dirname(pointerFile), { recursive: true });
  fs.writeFileSync(pointerFile, JSON.stringify({ root }, null, 2));
}
