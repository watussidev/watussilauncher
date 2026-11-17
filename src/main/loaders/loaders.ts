import fs from 'fs';
import path from 'path';
import { Paths } from '../paths';
import { download, fetchJson } from '../net/download';
import { VersionJson, versionJsonPath } from '../minecraft/install';
import { ensureForge, ensureNeoForge, forgeVersionId, neoForgeVersionId, isForgeInstalled, mavenPath, InstallOpts } from '../forge/forge';
import { log } from '../log';

export type Loader = 'forge' | 'neoforge' | 'fabric' | 'quilt' | 'vanilla';
export const LOADERS: Loader[] = ['forge', 'neoforge', 'fabric', 'quilt', 'vanilla'];
export const LOADER_LABEL: Record<Loader, string> = { forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt', vanilla: 'Vanilla' };
export const isLoader = (x: unknown): x is Loader => typeof x === 'string' && (LOADERS as string[]).includes(x);

export function loaderVersionId(loader: Loader, mc: string, v: string): string {
  switch (loader) {
    case 'forge': return forgeVersionId(mc, v);
    case 'neoforge': return neoForgeVersionId(v);
    case 'fabric': return `fabric-loader-${v}-${mc}`;
    case 'quilt': return `quilt-loader-${v}-${mc}`;
    case 'vanilla': return mc;
  }
}

const PROFILE_URL = {
  fabric: (mc: string, v: string) => `https://meta.fabricmc.net/v2/versions/loader/${mc}/${v}/profile/json`,
  quilt: (mc: string, v: string) => `https://meta.quiltmc.org/v3/versions/loader/${mc}/${v}/profile/json`,
};
const LIB_HOSTS = ['maven.fabricmc.net', 'maven.quiltmc.org', 'repo1.maven.org', 'repo.maven.apache.org', 'libraries.minecraft.net'];

/** Fabric/Quilt: a version JSON from their official meta API plus its Maven libraries (sha1-checked when listed). */
async function ensureProfileLoader(loader: 'fabric' | 'quilt', mc: string, v: string, p: Paths, o: InstallOpts): Promise<string> {
  const id = loaderVersionId(loader, mc, v);
  if (isForgeInstalled(p, id)) return id;
  const profile = await fetchJson<VersionJson & { libraries: { name: string; url?: string; sha1?: string; size?: number }[] }>(PROFILE_URL[loader](mc, v), {}, o.signal);
  if (profile.id !== id || profile.inheritsFrom !== mc) throw new Error(`Perfil de ${LOADER_LABEL[loader]} inesperado (${profile.id})`);
  let n = 0;
  for (const lib of profile.libraries) {
    const base = lib.url ?? 'https://libraries.minecraft.net/';
    const url = base.replace(/\/?$/, '/') + mavenPath(lib.name);
    const u = new URL(url);
    if (u.protocol !== 'https:' || !LIB_HOSTS.includes(u.hostname)) throw new Error(`Origen de librería no permitido: ${u.hostname}`);
    o.onLog?.(`${++n}/${profile.libraries.length} ${lib.name.split(':')[1]}`);
    await download({ url, dest: path.join(p.libraries, ...mavenPath(lib.name).split('/')), sha1: lib.sha1, size: lib.size, signal: o.signal });
  }
  const f = versionJsonPath(p, id);
  await fs.promises.mkdir(path.dirname(f), { recursive: true });
  await fs.promises.writeFile(f + '.tmp', JSON.stringify(profile, null, 2));
  await fs.promises.rename(f + '.tmp', f);
  log.info('loader', `${LOADER_LABEL[loader]} ${v} para ${mc} instalado (${id})`);
  return id;
}

/** Installs the pack's mod loader on top of vanilla `mc`; returns the version id to launch. */
export async function ensureLoader(loader: Loader, mc: string, v: string, p: Paths, javaExe: string, o: InstallOpts = {}): Promise<string> {
  switch (loader) {
    case 'forge': return ensureForge(mc, v, p, javaExe, o);
    case 'neoforge': return ensureNeoForge(v, p, javaExe, o);
    case 'fabric': case 'quilt': return ensureProfileLoader(loader, mc, v, p, o);
    case 'vanilla': return mc;
  }
}

// ---------- version lists (Admin Panel) ----------

/** Numeric-aware descending order; pre-releases (beta/rc) sort after the matching release. */
export function cmpVerDesc(a: string, b: string): number {
  const pa = a.split(/[.+-]/); const pb = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i]; const y = pb[i];
    if (x === undefined) return -1; // "1.0" before "1.0-beta"
    if (y === undefined) return 1;
    const nx = Number(x); const ny = Number(y);
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) { if (nx !== ny) return ny - nx; } else if (x !== y) return x < y ? 1 : -1;
  }
  return 0;
}

/** NeoForge numbers encode the Minecraft version: 21.1.x → 1.21.1, 20.4.x → 1.20.4, 21.0.x → 1.21, 26.1.2.x → 26.1.2, 26.3.0.x → 26.3. */
export function neoForgeMc(v: string): string {
  const [a, b = '0', c = '0'] = v.split(/[-+]/)[0].split('.');
  if (Number(a) >= 26) return c === '0' ? `${a}.${b}` : `${a}.${b}.${c}`;
  return b === '0' ? `1.${a}` : `1.${a}.${b}`;
}

const mavenVersions = async (url: string, signal?: AbortSignal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
  return [...(await res.text()).matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
};

/** Minecraft releases (newest first), or the loader versions available for `mc`. */
export async function listVersions(kind: 'minecraft' | Loader, mc = '', signal?: AbortSignal): Promise<string[]> {
  switch (kind) {
    case 'minecraft': {
      const m = await fetchJson<{ versions: { id: string; type: string }[] }>('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {}, signal);
      return m.versions.filter((v) => v.type === 'release').map((v) => v.id);
    }
    case 'forge':
      return (await mavenVersions('https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml', signal))
        .filter((v) => v.startsWith(mc + '-')).map((v) => v.slice(mc.length + 1)).sort(cmpVerDesc);
    case 'neoforge':
      return (await mavenVersions('https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml', signal))
        .filter((v) => neoForgeMc(v) === mc).sort(cmpVerDesc);
    case 'fabric':
      return (await fetchJson<{ loader: { version: string } }[]>(`https://meta.fabricmc.net/v2/versions/loader/${mc}`, {}, signal).catch(() => [])).map((x) => x.loader.version).sort(cmpVerDesc);
    case 'quilt':
      return (await fetchJson<{ loader: { version: string } }[]>(`https://meta.quiltmc.org/v3/versions/loader/${mc}`, {}, signal).catch(() => [])).map((x) => x.loader.version).sort(cmpVerDesc); // API lists oldest first
    case 'vanilla':
      return [];
  }
}
