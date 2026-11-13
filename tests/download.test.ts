import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { download } from '../src/main/net/download';

const BODY = Buffer.from('hola watussi '.repeat(1000));
const SHA = crypto.createHash('sha256').update(BODY).digest('hex');
let server: http.Server; let base = '';
let flakyHits = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/flaky' && flakyHits++ === 0) { req.socket.destroy(); return; }
    if (req.url === '/slow') { res.writeHead(200, { 'content-length': BODY.length }); res.write(BODY.subarray(0, 10)); return; }
    res.writeHead(200, { 'content-length': BODY.length }); res.end(BODY);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));

describe('download', () => {
  it('hash incorrecto: rechaza y no deja destino', async () => {
    const d = path.join(tmp(), 'a.bin');
    await expect(download({ url: base + '/ok', dest: d, sha256: '0'.repeat(64), retries: 0 })).rejects.toThrow();
    expect(fs.existsSync(d)).toBe(false);
    expect(fs.readdirSync(path.dirname(d))).toEqual([]);
  });
  it('reintenta tras corte de conexión', async () => {
    const d = path.join(tmp(), 'b.bin');
    await download({ url: base + '/flaky', dest: d, sha256: SHA, retryDelayMs: 10 });
    expect(fs.readFileSync(d).equals(BODY)).toBe(true);
  });
  it('cancelación: AbortError sin .part', async () => {
    const dir = tmp(); const d = path.join(dir, 'c.bin');
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    await expect(download({ url: base + '/slow', dest: d, sha256: SHA, signal: ac.signal })).rejects.toThrow(/abort/i);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
  it('salta si el destino ya es correcto', async () => {
    const d = path.join(tmp(), 'e.bin'); fs.writeFileSync(d, BODY);
    await download({ url: 'http://127.0.0.1:1/nope', dest: d, sha256: SHA, retries: 0 });
  });
});
