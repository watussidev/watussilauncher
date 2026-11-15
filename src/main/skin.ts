import fs from 'fs';
import path from 'path';

/** Same limit as the DeadLock mod (client -> server packet). */
export const MAX_SKIN_BYTES = 30000;

export interface SkinItem { id: string; name: string; slim: boolean; }
interface Library { active: string | null; items: SkinItem[]; }
export interface SkinView extends SkinItem { dataUrl: string; active: boolean; }

const libDir = (dir: string) => path.join(dir, 'skins');
const libFile = (dir: string) => path.join(libDir(dir), 'skins.json');
const pngOf = (dir: string, id: string) => path.join(libDir(dir), id + '.png');
const ID_RE = /^[a-z0-9]{1,24}$/;

/** Only real 64x64 PNGs (signature + IHDR size), small enough for the mod to send. */
export function checkSkin(buf: Buffer): string | null {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig) || buf.toString('ascii', 12, 16) !== 'IHDR') return 'El archivo no es un PNG.';
  if (buf.readUInt32BE(16) !== 64 || buf.readUInt32BE(20) !== 64) return 'La skin tiene que ser de 64x64.';
  if (buf.length > MAX_SKIN_BYTES) return 'La skin pesa demasiado (máx. 30 KB).';
  return null;
}

const cleanName = (n: unknown) => String(n ?? '').trim().slice(0, 32) || 'Skin';

function load(dir: string): Library {
  try {
    const l = JSON.parse(fs.readFileSync(libFile(dir), 'utf8'));
    const items = (Array.isArray(l.items) ? l.items : [])
      .filter((i: any) => ID_RE.test(i?.id) && fs.existsSync(pngOf(dir, i.id)))
      .map((i: any) => ({ id: i.id, name: cleanName(i.name), slim: !!i.slim }));
    return { active: items.some((i: SkinItem) => i.id === l.active) ? l.active : null, items };
  } catch {
    return migrate(dir);
  }
}

/** v1.1 kept a single skin.png/skin.json next to the settings: import it as the first saved skin. */
function migrate(dir: string): Library {
  const lib: Library = { active: null, items: [] };
  const old = path.join(dir, 'skin.png');
  if (fs.existsSync(old)) {
    let slim = false;
    try { slim = !!JSON.parse(fs.readFileSync(path.join(dir, 'skin.json'), 'utf8')).slim; } catch { /* default */ }
    fs.mkdirSync(libDir(dir), { recursive: true });
    fs.copyFileSync(old, pngOf(dir, 'mi'));
    lib.items.push({ id: 'mi', name: 'Mi skin', slim });
    lib.active = 'mi';
    save(dir, lib);
  }
  return lib;
}

function save(dir: string, lib: Library): void {
  fs.mkdirSync(libDir(dir), { recursive: true });
  const f = libFile(dir);
  fs.writeFileSync(f + '.tmp', JSON.stringify(lib, null, 2));
  fs.renameSync(f + '.tmp', f);
}

function find(lib: Library, id: string): SkinItem {
  const it = lib.items.find((i) => i.id === id);
  if (!it) throw new Error('Esa skin ya no existe.');
  return it;
}

export function listSkins(dir: string): SkinView[] {
  const lib = load(dir);
  return lib.items.map((i) => ({ ...i, active: i.id === lib.active, dataUrl: 'data:image/png;base64,' + fs.readFileSync(pngOf(dir, i.id)).toString('base64') }));
}

/** Saves a new skin; the first one saved becomes the active one. Returns an error message or null. */
export function addSkin(dir: string, file: string, name?: string): string | null {
  const buf = fs.readFileSync(file);
  const err = checkSkin(buf);
  if (err) return err;
  const lib = load(dir);
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  fs.mkdirSync(libDir(dir), { recursive: true });
  fs.writeFileSync(pngOf(dir, id), buf);
  lib.items.push({ id, name: cleanName(name ?? path.basename(file, path.extname(file))), slim: false });
  lib.active ??= id;
  save(dir, lib);
  return null;
}

export function renameSkin(dir: string, id: string, name: string): void {
  const lib = load(dir); find(lib, id).name = cleanName(name); save(dir, lib);
}

export function setSkinSlim(dir: string, id: string, slim: boolean): void {
  const lib = load(dir); find(lib, id).slim = !!slim; save(dir, lib);
}

export function useSkin(dir: string, id: string | null): void {
  const lib = load(dir);
  lib.active = id === null ? null : find(lib, id).id;
  save(dir, lib);
}

export function removeSkin(dir: string, id: string): void {
  const lib = load(dir);
  find(lib, id);
  lib.items = lib.items.filter((i) => i.id !== id);
  if (lib.active === id) lib.active = null;
  fs.rmSync(pngOf(dir, id), { force: true });
  save(dir, lib);
}

/** New order by ids; unknown ids are ignored and missing ones keep their place at the end. */
export function reorderSkins(dir: string, ids: string[]): void {
  const lib = load(dir);
  const pos = new Map(ids.map((id, i) => [id, i]));
  lib.items.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  save(dir, lib);
}

/** Copies the active skin into <instance>/watussi/ where the mod reads it; removes it if there is none. */
export function copySkinTo(dir: string, instance: string): void {
  const lib = load(dir);
  const out = path.join(instance, 'watussi');
  const it = lib.items.find((i) => i.id === lib.active);
  if (!it) { fs.rmSync(path.join(out, 'skin.png'), { force: true }); return; }
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(pngOf(dir, it.id), path.join(out, 'skin.png'));
  fs.writeFileSync(path.join(out, 'skin.json'), JSON.stringify({ slim: it.slim }));
}
