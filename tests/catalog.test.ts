import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { validateCatalog, visibleEntries, CatalogEntry } from '../src/main/catalog/catalog';
import { instanceDir, ensureInstance, migrateLegacyInstance, readInstanceMeta } from '../src/main/paths';

const e = (o: Partial<CatalogEntry> = {}): any => ({ id: 'watussi-smp', name: 'Watussi SMP', description: 'x', tag: 'Deadlock', image: '', published: true, ...o });

describe('validateCatalog', () => {
  it('acepta un catálogo válido', () => {
    expect(validateCatalog({ catalog_version: 1, modpacks: [e(), e({ id: 'apoc', tag: 'Apocalypse' })] }).modpacks).toHaveLength(2);
  });
  for (const [why, bad] of [
    ['id con mayúsculas', e({ id: 'Watussi' })],
    ['id con ..', e({ id: '../x' })],
    ['tag con /', e({ tag: 'a/b' })],
    ['imagen http', e({ image: 'http://evil.com/a.png' })],
    ['imagen de otro host', e({ image: 'https://evil.com/a.png' })],
    ['manifest_url http', e({ manifest_url: 'http://x.com/m.json' })],
    ['published no booleano', e({ published: 'yes' })],
  ] as const) {
    it(`rechaza ${why}`, () => expect(() => validateCatalog({ catalog_version: 1, modpacks: [bad] })).toThrow());
  }
  it('rechaza ids o tags duplicados', () => {
    expect(() => validateCatalog({ catalog_version: 1, modpacks: [e(), e({ tag: 'Other' })] })).toThrow();
    expect(() => validateCatalog({ catalog_version: 1, modpacks: [e(), e({ id: 'other' })] })).toThrow();
  });
  it('jugadores solo ven publicados; admin ve todos', () => {
    const c = validateCatalog({ catalog_version: 1, modpacks: [e(), e({ id: 'draft', tag: 'Draft', published: false })] });
    expect(visibleEntries(c, false).map((x) => x.id)).toEqual(['watussi-smp']);
    expect(visibleEntries(c, true)).toHaveLength(2);
  });
});

describe('instancias', () => {
  const root = () => fs.mkdtempSync(path.join(os.tmpdir(), 'inst-'));
  it('instanceDir rechaza ids inválidos', () => {
    expect(() => instanceDir('C:/r', '../x')).toThrow();
    expect(instanceDir('C:/r', 'watussi-smp')).toBe(path.join('C:/r', 'instances', 'watussi-smp'));
  });
  it('ensureInstance crea carpetas e instance.json sin pisar datos', async () => {
    const r = root();
    const d = await ensureInstance(r, 'apoc', 'Apocalypse');
    fs.writeFileSync(path.join(d, 'saves', 'mundo.dat'), 'x');
    await ensureInstance(r, 'apoc', 'Apocalypse');
    expect(fs.readFileSync(path.join(d, 'saves', 'mundo.dat'), 'utf8')).toBe('x');
    expect(readInstanceMeta(d)?.tag).toBe('Apocalypse');
  });
  it('migra instances/Watussi conservando mundos', async () => {
    const r = root();
    const legacy = path.join(r, 'instances', 'Watussi', 'saves');
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, 'mundo.dat'), 'M');
    expect(await migrateLegacyInstance(r, 'watussi-smp', 'Deadlock')).toBe(true);
    expect(fs.readFileSync(path.join(r, 'instances', 'watussi-smp', 'saves', 'mundo.dat'), 'utf8')).toBe('M');
    expect(fs.existsSync(path.join(r, 'instances', 'Watussi'))).toBe(false);
    expect(await migrateLegacyInstance(r, 'watussi-smp', 'Deadlock')).toBe(false);
  });
});

import { localInstances } from '../src/main/paths';
describe('localInstances', () => {
  it('lista instancias instaladas aunque no haya catálogo; ignora carpetas sin instalar o con id inválido', async () => {
    const r = fs.mkdtempSync(path.join(os.tmpdir(), 'li-'));
    const d = await ensureInstance(r, 'watussi-smp', 'Deadlock');
    fs.writeFileSync(path.join(d, '.watussi-modpack.json'), JSON.stringify({ modpack: 'Watussi SMP' }));
    await ensureInstance(r, 'sin-instalar', 'X');
    fs.mkdirSync(path.join(r, 'instances', 'Raro!'), { recursive: true });
    expect(localInstances(r)).toEqual([{ id: 'watussi-smp', tag: 'Deadlock', name: 'Watussi SMP' }]);
  });
});
