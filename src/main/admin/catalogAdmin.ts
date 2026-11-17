import fs from 'fs';
import path from 'path';
import { GitHub } from './publish';
import { Catalog, CatalogEntry, CATALOG_PATH, validateCatalog, validateEntry, emptyCatalog, coverUrl } from '../catalog/catalog';
import { fetchRemote, packSource } from '../modpack/manifest';
import { fileHash, fetchJson } from '../net/download';
import { log } from '../log';
import { listVersions, LOADER_LABEL } from '../loaders/loaders';

type GH = Pick<GitHub, 'getFile' | 'putFile' | 'ensureRelease' | 'getRelease' | 'upload' | 'deleteAsset' | 'deleteRelease' | 'deleteTag'>;

export async function loadCatalog(gh: GH): Promise<{ catalog: Catalog; sha?: string }> {
  const f = await gh.getFile(CATALOG_PATH);
  return f ? { catalog: validateCatalog(JSON.parse(f.text)), sha: f.sha } : { catalog: emptyCatalog() };
}

/** Read-modify-write guarded by the file sha: a concurrent edit makes GitHub reject with 409 instead of losing it. */
async function mutate(gh: GH, message: string, fn: (c: Catalog) => void): Promise<Catalog> {
  const { catalog, sha } = await loadCatalog(gh);
  fn(catalog);
  const next = validateCatalog(catalog);
  await gh.putFile(CATALOG_PATH, JSON.stringify(next, null, 2) + '\n', message, sha);
  log.info('admin', message);
  return next;
}

function find(c: Catalog, id: string): CatalogEntry {
  const e = c.modpacks.find((m) => m.id === id);
  if (!e) throw new Error(`No existe el modpack ${id}`);
  return e;
}

export async function createPack(gh: GH, input: { id: string; name: string; description: string; tag: string }): Promise<Catalog> {
  const entry = validateEntry({ ...input, image: '', published: false });
  const { catalog } = await loadCatalog(gh);
  if (catalog.modpacks.some((m) => m.id === entry.id)) throw new Error(`Ya existe un modpack con ID ${entry.id}`);
  if (catalog.modpacks.some((m) => m.tag.toLowerCase() === entry.tag.toLowerCase())) throw new Error(`El tag ${entry.tag} ya lo usa otro modpack`);
  await gh.ensureRelease(entry.tag);
  return mutate(gh, `admin: crear modpack ${entry.id} (borrador)`, (c) => { c.modpacks.push(entry); });
}

export async function updatePack(gh: GH, id: string, patch: { name?: string; description?: string; manifest_url?: string }): Promise<Catalog> {
  return mutate(gh, `admin: editar ${id}`, (c) => {
    const e = find(c, id);
    if (patch.name != null) e.name = patch.name;
    if (patch.description != null) e.description = patch.description;
    if (patch.manifest_url != null) { if (patch.manifest_url) e.manifest_url = patch.manifest_url; else delete e.manifest_url; }
  });
}

const COVER_TYPES: Record<string, string> = { '.png': 'png', '.jpg': 'jpg', '.jpeg': 'jpg', '.webp': 'webp' };

export async function setCover(gh: GH, repo: string, id: string, localPath: string): Promise<Catalog> {
  const ext = COVER_TYPES[path.extname(localPath).toLowerCase()];
  if (!ext) throw new Error('La portada debe ser PNG, JPG o WEBP.');
  const data = await fs.promises.readFile(localPath);
  if (data.length > 5 * 1024 * 1024) throw new Error('La portada no puede superar 5 MB.');
  const { catalog } = await loadCatalog(gh);
  const entry = find(catalog, id);
  const rel = await gh.ensureRelease(entry.tag);
  const name = `cover-${(await fileHash(localPath, 'sha256')).slice(0, 10)}.${ext}`;
  if (!rel.assets.some((a) => a.name === name)) await gh.upload(rel, name, data);
  const next = await mutate(gh, `admin: portada de ${id}`, (c) => { find(c, id).image = coverUrl(repo, entry.tag, name); });
  for (const a of rel.assets) if (a.name.startsWith('cover-') && a.name !== name) await gh.deleteAsset(a.id);
  return next;
}

/** Everything a player needs must resolve before the pack becomes visible. */
export async function checkPublishable(repo: string, entry: CatalogEntry): Promise<void> {
  let pack;
  try { pack = await fetchRemote(packSource(repo, entry)); }
  catch (e) { throw new Error(`El manifiesto del modpack no es accesible o es inválido: ${e instanceof Error ? e.message : e}`); }
  const mc = await fetchJson<{ versions: { id: string }[] }>('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  if (!mc.versions.some((v) => v.id === pack.minecraft)) throw new Error(`Minecraft ${pack.minecraft} no existe.`);
  if (pack.loader !== 'vanilla' && !(await listVersions(pack.loader, pack.minecraft)).includes(pack.loaderVersion)) {
    throw new Error(`${LOADER_LABEL[pack.loader]} ${pack.loaderVersion} no existe para Minecraft ${pack.minecraft}.`);
  }
}

export async function setPublished(gh: GH, repo: string, id: string, published: boolean): Promise<Catalog> {
  if (published) {
    const { catalog } = await loadCatalog(gh);
    await checkPublishable(repo, find(catalog, id));
  }
  return mutate(gh, `admin: ${published ? 'publicar' : 'despublicar'} ${id}`, (c) => { find(c, id).published = published; });
}

/** Removes the pack from the catalog and deletes its release + tag. Player instances stay on their PCs. */
export async function deletePack(gh: GH, id: string): Promise<Catalog> {
  const { catalog } = await loadCatalog(gh);
  const entry = find(catalog, id);
  const next = await mutate(gh, `admin: eliminar modpack ${id}`, (c) => { c.modpacks = c.modpacks.filter((m) => m.id !== id); });
  const rel = await gh.getRelease(entry.tag);
  if (rel) await gh.deleteRelease(rel.id);
  await gh.deleteTag(entry.tag);
  return next;
}
