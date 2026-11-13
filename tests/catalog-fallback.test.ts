import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fetchCatalog } from '../src/main/catalog/catalog';

afterEach(() => vi.unstubAllGlobals());

describe('fetchCatalog', () => {
  it('si el catálogo remoto da 404 pero hay copia guardada, usa la copia', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
    fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({ catalog_version: 1, modpacks: [{ id: 'watussi-smp', name: 'SMP', description: '', tag: 'Deadlock', image: '', published: true }] }));
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    const r = await fetchCatalog('o/r', dir);
    expect(r.catalog.modpacks).toHaveLength(1);
    expect(r.offline).toBe(true);
  });
  it('404 sin copia: catálogo vacío (nada publicado aún)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    expect((await fetchCatalog('o/r', dir)).catalog.modpacks).toEqual([]);
  });
});
