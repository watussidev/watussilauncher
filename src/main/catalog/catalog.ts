import fs from 'fs';
import path from 'path';
import { ID_RE } from '../paths';
import { UA } from '../net/download';
import { log } from '../log';

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  tag: string;
  image: string;
  published: boolean;
  manifest_url?: string;
}
export interface Catalog { catalog_version: 1; modpacks: CatalogEntry[]; }

export const CATALOG_PATH = 'catalog/catalog.json';
export const TAG_RE = /^[A-Za-z0-9._-]{1,64}$/;
const IMAGE_HOSTS = ['github.com', 'objects.githubusercontent.com', 'raw.githubusercontent.com', 'user-images.githubusercontent.com'];

function httpsUrl(u: unknown, hosts?: string[]): boolean {
  if (typeof u !== 'string') return false;
  try { const x = new URL(u); return x.protocol === 'https:' && (!hosts || hosts.includes(x.hostname)); } catch { return false; }
}

const str = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;

export function validateEntry(m: any): CatalogEntry {
  if (!m || typeof m !== 'object') throw new Error('Entrada de catálogo inválida');
  if (typeof m.id !== 'string' || !ID_RE.test(m.id)) throw new Error(`ID inválido: ${m.id} (minúsculas, números y guiones, 2–32)`);
  if (!str(m.name, 60) || !m.name.trim()) throw new Error(`Nombre inválido en ${m.id}`);
  if (!str(m.description ?? '', 400)) throw new Error(`Descripción demasiado larga en ${m.id}`);
  if (typeof m.tag !== 'string' || !TAG_RE.test(m.tag)) throw new Error(`Tag inválido en ${m.id}`);
  if (m.image && !httpsUrl(m.image, IMAGE_HOSTS)) throw new Error(`La imagen de ${m.id} debe estar en GitHub (https)`);
  if (m.manifest_url != null && m.manifest_url !== '' && !httpsUrl(m.manifest_url)) throw new Error(`manifest_url de ${m.id} debe ser https`);
  if (typeof m.published !== 'boolean') throw new Error(`"published" inválido en ${m.id}`);
  const e: CatalogEntry = { id: m.id, name: m.name.trim(), description: m.description ?? '', tag: m.tag, image: m.image ?? '', published: m.published };
  if (m.manifest_url) e.manifest_url = m.manifest_url;
  return e;
}

export function validateCatalog(x: any): Catalog {
  if (!x || x.catalog_version !== 1 || !Array.isArray(x.modpacks)) throw new Error('Catálogo inválido');
  const modpacks = x.modpacks.map(validateEntry);
  const ids = new Set<string>(); const tags = new Set<string>();
  for (const m of modpacks) {
    if (ids.has(m.id)) throw new Error(`ID duplicado: ${m.id}`);
    if (tags.has(m.tag.toLowerCase())) throw new Error(`Tag duplicado: ${m.tag}`);
    ids.add(m.id); tags.add(m.tag.toLowerCase());
  }
  return { catalog_version: 1, modpacks };
}

export function visibleEntries(c: Catalog, admin: boolean): CatalogEntry[] {
  return admin ? c.modpacks : c.modpacks.filter((m) => m.published);
}

export function emptyCatalog(): Catalog { return { catalog_version: 1, modpacks: [] }; }

/** Fresh read via the Contents API; falls back to raw CDN, then to the last cached copy. */
export async function fetchCatalog(repo: string, cacheDir: string, token?: string | null): Promise<{ catalog: Catalog; offline: boolean }> {
  const cacheFile = path.join(cacheDir, 'catalog.json');
  const sources = [
    { url: `https://api.github.com/repos/${repo}/contents/${CATALOG_PATH}`, headers: { Accept: 'application/vnd.github.raw+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } },
    { url: `https://raw.githubusercontent.com/${repo}/HEAD/${CATALOG_PATH}?t=${Date.now()}`, headers: {} },
  ];
  let notFound = 0;
  for (const s of sources) {
    try {
      const res = await fetch(s.url, { headers: { 'User-Agent': UA, ...s.headers } });
      if (res.status === 404) { notFound++; continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const catalog = validateCatalog(await res.json());
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(catalog));
      return { catalog, offline: false };
    } catch (e) { log.warn('catalog', `No se pudo leer el catálogo de ${new URL(s.url).hostname}`, e); }
  }
  // 404 everywhere with no cache = nothing published yet; with a cache, keep showing what players had
  if (notFound === sources.length && !fs.existsSync(cacheFile)) return { catalog: emptyCatalog(), offline: false };
  try { return { catalog: validateCatalog(JSON.parse(fs.readFileSync(cacheFile, 'utf8'))), offline: true }; }
  catch { throw new Error('No hay conexión y no hay catálogo guardado.'); }
}

export function coverUrl(repo: string, tag: string, asset: string): string {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
}
