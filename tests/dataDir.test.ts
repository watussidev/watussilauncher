import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveRoot, DATA_DIR } from '../src/main/paths';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vl-root-'));

describe('data folder .V O R T E X', () => {
  it('uses .V O R T E X by default', () => {
    const app = tmp();
    expect(resolveRoot(app, path.join(app, 'none.json'))).toBe(path.join(app, '.V O R T E X'));
    expect(DATA_DIR).toBe('.V O R T E X');
  });

  it('renames an old .watussi keeping its contents', () => {
    const app = tmp();
    fs.mkdirSync(path.join(app, '.watussi', 'instances', 'deadlock', 'saves'), { recursive: true });
    fs.writeFileSync(path.join(app, '.watussi', 'instances', 'deadlock', 'saves', 'world.dat'), 'mundo');
    const root = resolveRoot(app, path.join(app, 'none.json'));
    expect(root).toBe(path.join(app, '.V O R T E X'));
    expect(fs.readFileSync(path.join(root, 'instances', 'deadlock', 'saves', 'world.dat'), 'utf8')).toBe('mundo');
    expect(fs.existsSync(path.join(app, '.watussi'))).toBe(false);
  });

  it('never overwrites an existing .V O R T E X', () => {
    const app = tmp();
    fs.mkdirSync(path.join(app, '.watussi'));
    fs.mkdirSync(path.join(app, '.V O R T E X'));
    expect(resolveRoot(app, path.join(app, 'none.json'))).toBe(path.join(app, '.V O R T E X'));
    expect(fs.existsSync(path.join(app, '.watussi'))).toBe(true);
  });

  it('keeps a folder the player chose', () => {
    const app = tmp();
    const ptr = path.join(app, 'location.json');
    fs.writeFileSync(ptr, JSON.stringify({ root: 'D:\\Juegos\\.watussi' }));
    expect(resolveRoot(app, ptr)).toBe('D:\\Juegos\\.watussi');
  });
});
