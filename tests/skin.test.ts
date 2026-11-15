import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { checkSkin, addSkin, listSkins, renameSkin, reorderSkins, useSkin, removeSkin, setSkinSlim, copySkinTo } from '../src/main/skin';

function png(w: number, h: number, size = 100): Buffer {
  const b = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

describe('checkSkin', () => {
  it('acepta PNG 64x64', () => expect(checkSkin(png(64, 64))).toBeNull());
  it('rechaza 64x32', () => expect(checkSkin(png(64, 32))).toMatch(/64x64/));
  it('rechaza lo que no es PNG', () => expect(checkSkin(Buffer.from('hola mundo, esto no es un png'))).toMatch(/PNG/));
  it('rechaza archivos grandes', () => expect(checkSkin(png(64, 64, 40000))).toMatch(/pesa/));
});

describe('biblioteca de skins', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wskin-'));
  const file = (dir: string, name: string, buf = png(64, 64)) => { const f = path.join(dir, name); fs.writeFileSync(f, buf); return f; };

  it('guarda, renombra, ordena, usa, borra y copia a la instancia', () => {
    const cfg = tmp(); const src = tmp(); const inst = tmp();
    expect(addSkin(cfg, file(src, 'zombie.png'))).toBeNull();
    expect(addSkin(cfg, file(src, 'steve.png'))).toBeNull();
    expect(addSkin(cfg, file(src, 'mala.png', png(64, 32)))).toMatch(/64x64/);
    let l = listSkins(cfg);
    expect(l.map((s) => s.name)).toEqual(['zombie', 'steve']);
    expect(l[0].active).toBe(true); // la primera queda en uso

    renameSkin(cfg, l[1].id, '  Mi Steve  ');
    reorderSkins(cfg, [l[1].id, l[0].id]);
    useSkin(cfg, l[1].id);
    setSkinSlim(cfg, l[1].id, true);
    l = listSkins(cfg);
    expect(l.map((s) => s.name)).toEqual(['Mi Steve', 'zombie']);
    expect(l[0].active && l[0].slim).toBe(true);

    copySkinTo(cfg, inst);
    expect(JSON.parse(fs.readFileSync(path.join(inst, 'watussi', 'skin.json'), 'utf8'))).toEqual({ slim: true });

    removeSkin(cfg, l[0].id);
    expect(listSkins(cfg).map((s) => s.name)).toEqual(['zombie']);
    copySkinTo(cfg, inst); // sin skin en uso: se quita de la instancia
    expect(fs.existsSync(path.join(inst, 'watussi', 'skin.png'))).toBe(false);
  });

  it('importa la skin suelta de la versión anterior', () => {
    const cfg = tmp();
    fs.writeFileSync(path.join(cfg, 'skin.png'), png(64, 64));
    fs.writeFileSync(path.join(cfg, 'skin.json'), '{"slim":true}');
    expect(listSkins(cfg)).toMatchObject([{ name: 'Mi skin', slim: true, active: true }]);
  });
});
