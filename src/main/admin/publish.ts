import fs from 'fs';
import path from 'path';
import { Modpack, ModFile, assetName, checkPath, validateModpack } from '../modpack/manifest';
import { fileHash } from '../net/download';
import { log } from '../log';

export interface AddFile { localPath: string; destPath: string; }
export interface PublishPlan { next: Modpack; uploads: { asset: string; localPath: string }[]; added: string[]; replaced: string[]; removed: string[]; }

export function bumpPatch(v: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : '1.0.0';
}

export interface PackMeta { minecraft: string; loader: string; loaderVersion: string; name?: string; version?: string; java?: number | null; }

/** Content-addressed asset names: a new file never overwrites an asset an older modpack.json still points to. */
export async function buildPublish(current: Modpack | null, adds: AddFile[], removes: string[], meta: PackMeta): Promise<PublishPlan> {
  const files = new Map<string, ModFile>((current?.files ?? []).map((f) => [f.path.toLowerCase(), f]));
  const removed: string[] = [];
  for (const r of removes) if (files.delete(r.toLowerCase())) removed.push(r);
  const uploads: PublishPlan['uploads'] = [];
  const added: string[] = []; const replaced: string[] = [];
  for (const a of adds) {
    const p = checkPath(a.destPath.replace(/\\/g, '/'));
    const sha256 = await fileHash(a.localPath, 'sha256');
    const size = (await fs.promises.stat(a.localPath)).size;
    const prev = files.get(p.toLowerCase());
    if (prev?.sha256 === sha256) continue; // identical: nothing to do
    const asset = `${sha256.slice(0, 10)}-${assetName(p)}`;
    (prev ? replaced : added).push(p);
    files.set(p.toLowerCase(), { path: p, asset, sha256, size });
    uploads.push({ asset, localPath: a.localPath });
  }
  const next = validateModpack({
    modpack: meta.name ?? current?.modpack ?? 'Watussi',
    version: meta.version?.trim() || (current ? bumpPatch(current.version) : '1.0.0'),
    minecraft: meta.minecraft, loader: meta.loader, loaderVersion: meta.loaderVersion, java: meta.java ?? undefined,
    files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)),
  });
  return { next, uploads, added, replaced, removed };
}

// ---------- GitHub ----------
const API = 'https://api.github.com';
export interface Release { id: number; upload_url: string; assets: { id: number; name: string; size: number }[]; }

export class GitHub {
  constructor(private token: string, private repo: string) {}

  private async req(method: string, url: string, body?: any, headers: Record<string, string> = {}): Promise<any> {
    const res = await fetch(url.startsWith('http') ? url : API + url, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'VortexLauncher', ...headers },
      body: body === undefined ? undefined : (Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body)),
    });
    if (res.status === 204) return null;
    const text = await res.text();
    if (!res.ok) { const e: any = new Error(`GitHub ${res.status}: ${text.slice(0, 200)}`); e.status = res.status; throw e; }
    return text ? JSON.parse(text) : null;
  }

  async createRelease(tag: string, name: string, body: string): Promise<Release> {
    return this.req('POST', `/repos/${this.repo}/releases`, { tag_name: tag, name, prerelease: true, body });
  }

  /** Raw bytes of a release asset (works for private repos too, unlike the browser download URL). */
  async download(assetId: number): Promise<Buffer> {
    const res = await fetch(`${API}/repos/${this.repo}/releases/assets/${assetId}`, {
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/octet-stream', 'User-Agent': 'VortexLauncher' },
    });
    if (!res.ok) { const e: any = new Error(`GitHub ${res.status}`); e.status = res.status; throw e; }
    return Buffer.from(await res.arrayBuffer());
  }

  /** Confirms the token can push to the repo. */
  async checkAccess(): Promise<string> {
    const r = await this.req('GET', `/repos/${this.repo}`);
    if (!r.permissions?.push) throw new Error('El token no tiene permiso de escritura en el repositorio.');
    return r.full_name;
  }

  async getRelease(tag: string): Promise<Release | null> {
    try { return await this.req('GET', `/repos/${this.repo}/releases/tags/${encodeURIComponent(tag)}`); }
    catch (e: any) { if (e.status === 404) return null; throw e; }
  }

  async ensureRelease(tag: string): Promise<Release> {
    const r = await this.getRelease(tag);
    if (r) return r;
    log.info('admin', `Creando release ${tag} (pre-release)`);
    return this.req('POST', `/repos/${this.repo}/releases`, { tag_name: tag, name: `Modpack ${tag}`, prerelease: true, body: 'Modpack gestionado por Vortex Launcher. No borrar modpack.json.' });
  }

  async upload(rel: Release, name: string, data: Buffer): Promise<{ id: number; name: string }> {
    return this.req('POST', `https://uploads.github.com/repos/${this.repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, data, { 'Content-Type': 'application/octet-stream' });
  }

  async deleteAsset(id: number): Promise<void> { await this.req('DELETE', `/repos/${this.repo}/releases/assets/${id}`); }

  async renameAsset(id: number, name: string): Promise<void> { await this.req('PATCH', `/repos/${this.repo}/releases/assets/${id}`, { name }); }

  async user(): Promise<string> { return (await this.req('GET', '/user')).login; }

  /** Reads a repo file; returns null when it doesn't exist yet. `sha` is needed to update it. */
  async getFile(filePath: string): Promise<{ text: string; sha: string } | null> {
    try {
      const r = await this.req('GET', `/repos/${this.repo}/contents/${filePath}`);
      return { text: Buffer.from(r.content, 'base64').toString('utf8'), sha: r.sha };
    } catch (e: any) { if (e.status === 404) return null; throw e; }
  }

  /** Each write is a commit authored by the signed-in admin: the repo history is the audit log. */
  async putFile(filePath: string, text: string, message: string, sha?: string): Promise<void> {
    await this.req('PUT', `/repos/${this.repo}/contents/${filePath}`, { message, content: Buffer.from(text).toString('base64'), ...(sha ? { sha } : {}) });
  }

  async deleteRelease(id: number): Promise<void> { await this.req('DELETE', `/repos/${this.repo}/releases/${id}`); }

  async deleteTag(tag: string): Promise<void> {
    try { await this.req('DELETE', `/repos/${this.repo}/git/refs/tags/${encodeURIComponent(tag)}`); }
    catch (e: any) { if (e.status !== 422 && e.status !== 404) throw e; }
  }
}

/**
 * Upload order makes publishing safe for players mid-update:
 * 1) new content-addressed assets, 2) modpack.json (the commit point), 3) garbage-collect unreferenced assets.
 */
export async function publish(gh: GitHub, tag: string, plan: PublishPlan, onProgress: (label: string, done: number, total: number) => void): Promise<void> {
  const rel = await gh.ensureRelease(tag);
  const existing = new Map(rel.assets.map((a) => [a.name, a]));
  const total = plan.uploads.length + 2;
  let step = 0;
  for (const u of plan.uploads) {
    onProgress(`Subiendo ${path.basename(u.localPath)}`, step++, total);
    const data = await fs.promises.readFile(u.localPath);
    const ex = existing.get(u.asset);
    if (ex && ex.size === data.length) continue; // same content-addressed asset already there
    if (ex) await gh.deleteAsset(ex.id);
    await gh.upload(rel, u.asset, data);
  }
  onProgress('Publicando modpack.json', step++, total);
  const manifest = Buffer.from(JSON.stringify(plan.next, null, 2));
  // Upload under a temp name first so a failed upload never leaves the release without a manifest;
  // the swap (delete + rename) is two tiny API calls, retried.
  const stale = existing.get('modpack.json.new');
  if (stale) await gh.deleteAsset(stale.id);
  const uploaded = await gh.upload(rel, 'modpack.json.new', manifest);
  const old = existing.get('modpack.json');
  if (old) await gh.deleteAsset(old.id);
  for (let i = 0; ; i++) {
    try { await gh.renameAsset(uploaded.id, 'modpack.json'); break; }
    catch (e) { if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); }
  }

  onProgress('Limpiando archivos antiguos', step++, total);
  const keep = new Set([...plan.next.files.map((f) => f.asset), 'modpack.json']);
  const fresh = await gh.getRelease(tag);
  for (const a of fresh?.assets ?? []) if (!keep.has(a.name)) await gh.deleteAsset(a.id);
  onProgress('Publicado', total, total);
  log.info('admin', `Publicado modpack ${plan.next.version}: +${plan.added.length} ~${plan.replaced.length} -${plan.removed.length}`);
}
