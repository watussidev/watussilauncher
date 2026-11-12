import fs from 'fs';
import path from 'path';

export const INSTANCE_NAME = 'Watussi';

export function P(root: string) {
  const instance = path.join(root, 'instances', INSTANCE_NAME);
  const shared = path.join(root, 'shared');
  return {
    root,
    launcherConfig: path.join(root, 'launcher', 'config'),
    logs: path.join(root, 'launcher', 'logs'),
    cache: path.join(root, 'launcher', 'cache'),
    instance,
    mods: path.join(instance, 'mods'),
    installedManifest: path.join(instance, '.watussi-modpack.json'),
    runtimeJava: path.join(root, 'runtime', 'java'),
    shared,
    versions: path.join(shared, 'versions'),
    libraries: path.join(shared, 'libraries'),
    assets: path.join(shared, 'assets'),
    downloads: path.join(root, 'downloads'),
  };
}
export type Paths = ReturnType<typeof P>;

export async function ensureTree(root: string): Promise<void> {
  const p = P(root);
  const dirs = [p.launcherConfig, p.logs, p.cache, p.runtimeJava, p.versions, p.libraries, p.assets, p.downloads,
    ...['mods', 'config', 'resourcepacks', 'shaderpacks', 'saves'].map((d) => path.join(p.instance, d))];
  for (const d of dirs) await fs.promises.mkdir(d, { recursive: true });
}

/** Default root: %APPDATA%\.watussi, overridable via pointer file in the app's own userData. */
export function resolveRoot(appData: string, pointerFile: string): string {
  try {
    const { root } = JSON.parse(fs.readFileSync(pointerFile, 'utf8'));
    if (typeof root === 'string' && path.isAbsolute(root)) return root;
  } catch { /* no pointer yet */ }
  return path.join(appData, '.watussi');
}

export function writeRootPointer(pointerFile: string, root: string): void {
  fs.mkdirSync(path.dirname(pointerFile), { recursive: true });
  fs.writeFileSync(pointerFile, JSON.stringify({ root }, null, 2));
}
