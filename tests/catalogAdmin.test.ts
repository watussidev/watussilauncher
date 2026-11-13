import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createPack, updatePack, setCover, deletePack, setPublished, loadCatalog } from '../src/main/admin/catalogAdmin';

/** In-memory stand-in for the GitHub repo: one file store + releases. */
function fakeGH() {
  const files = new Map<string, { text: string; sha: string }>();
  const releases = new Map<string, { id: number; upload_url: string; assets: { id: number; name: string; size: number }[] }>();
  const commits: string[] = []; const deletedTags: string[] = [];
  let n = 1;
  const gh: any = {
    getFile: async (p: string) => files.get(p) ?? null,
    putFile: async (p: string, text: string, msg: string, sha?: string) => {
      if (files.get(p)?.sha !== sha) throw Object.assign(new Error('GitHub 409'), { status: 409 });
      files.set(p, { text, sha: String(n++) }); commits.push(msg);
    },
    ensureRelease: async (tag: string) => { if (!releases.has(tag)) releases.set(tag, { id: n++, upload_url: '', assets: [] }); return releases.get(tag); },
    getRelease: async (tag: string) => releases.get(tag) ?? null,
    upload: async (rel: any, name: string, data: Buffer) => { const a = { id: n++, name, size: data.length }; rel.assets.push(a); return a; },
    deleteAsset: async (id: number) => { for (const r of releases.values()) r.assets = r.assets.filter((a) => a.id !== id); },
    deleteRelease: async (id: number) => { for (const [t, r] of releases) if (r.id === id) releases.delete(t); },
    deleteTag: async (t: string) => { deletedTags.push(t); },
  };
  return { gh, files, releases, commits, deletedTags };
}

const input = { id: 'watussi-smp', name: 'Watussi SMP', description: 'Servidor principal', tag: 'Deadlock' };

describe('admin catálogo', () => {
  it('crear: borrador, release creado, commit de auditoría', async () => {
    const f = fakeGH();
    const c = await createPack(f.gh, input);
    expect(c.modpacks[0]).toMatchObject({ id: 'watussi-smp', published: false });
    expect(f.releases.has('Deadlock')).toBe(true);
    expect(f.commits).toEqual(['admin: crear modpack watussi-smp (borrador)']);
  });
  it('rechaza id o tag repetidos y datos inválidos', async () => {
    const f = fakeGH();
    await createPack(f.gh, input);
    await expect(createPack(f.gh, { ...input, tag: 'Otro' })).rejects.toThrow(/ID/);
    await expect(createPack(f.gh, { ...input, id: 'otro', tag: 'deadlock' })).rejects.toThrow(/tag/);
    await expect(createPack(f.gh, { ...input, id: '../x', tag: 'X' })).rejects.toThrow();
  });
  it('editar nombre y portada (reemplaza la anterior)', async () => {
    const f = fakeGH();
    await createPack(f.gh, input);
    await updatePack(f.gh, 'watussi-smp', { name: 'SMP 2' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-'));
    fs.writeFileSync(path.join(dir, 'a.png'), 'A'); fs.writeFileSync(path.join(dir, 'b.png'), 'B');
    await setCover(f.gh, 'o/r', 'watussi-smp', path.join(dir, 'a.png'));
    const c = await setCover(f.gh, 'o/r', 'watussi-smp', path.join(dir, 'b.png'));
    expect(c.modpacks[0].name).toBe('SMP 2');
    expect(c.modpacks[0].image).toMatch(/^https:\/\/github\.com\/o\/r\/releases\/download\/Deadlock\/cover-[a-f0-9]{10}\.png$/);
    expect(f.releases.get('Deadlock')!.assets.filter((a) => a.name.startsWith('cover-'))).toHaveLength(1);
    fs.writeFileSync(path.join(dir, 'x.exe'), 'X');
    await expect(setCover(f.gh, 'o/r', 'watussi-smp', path.join(dir, 'x.exe'))).rejects.toThrow(/PNG/);
  });
  it('publicar falla si el manifiesto no es accesible', async () => {
    const f = fakeGH();
    await createPack(f.gh, { ...input, tag: 'tag-que-no-existe-xyz' });
    await updatePack(f.gh, 'watussi-smp', { manifest_url: 'https://127.0.0.1:1/modpack.json' });
    await expect(setPublished(f.gh, 'o/r', 'watussi-smp', true)).rejects.toThrow(/manifiesto/);
    expect((await loadCatalog(f.gh)).catalog.modpacks[0].published).toBe(false);
  }, 30000);
  it('despublicar y eliminar', async () => {
    const f = fakeGH();
    await createPack(f.gh, input);
    expect((await setPublished(f.gh, 'o/r', 'watussi-smp', false)).modpacks[0].published).toBe(false);
    const c = await deletePack(f.gh, 'watussi-smp');
    expect(c.modpacks).toEqual([]);
    expect(f.releases.has('Deadlock')).toBe(false);
    expect(f.deletedTags).toEqual(['Deadlock']);
  });
});
