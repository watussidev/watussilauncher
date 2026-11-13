import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { log } from '../log';

export const UA = 'WatussiLauncher/1.0';

export interface DownloadOpts {
  url: string;
  dest: string;
  sha1?: string;
  sha256?: string;
  size?: number;
  signal?: AbortSignal;
  onProgress?: (deltaBytes: number) => void;
  retries?: number;
  retryDelayMs?: number;
  headers?: Record<string, string>;
}

export async function fileHash(file: string, algo: 'sha1' | 'sha256'): Promise<string> {
  const h = crypto.createHash(algo);
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

async function matches(file: string, o: Pick<DownloadOpts, 'sha1' | 'sha256' | 'size'>): Promise<boolean> {
  try {
    const st = await fs.promises.stat(file);
    if (o.size != null && st.size !== o.size) return false;
    if (o.sha256) return (await fileHash(file, 'sha256')) === o.sha256.toLowerCase();
    if (o.sha1) return (await fileHash(file, 'sha1')) === o.sha1.toLowerCase();
    return o.size != null; // no hash: only trust if size was given and matched
  } catch { return false; }
}

export function isAbort(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || /abort/i.test(e.message));
}

/** Downloads to `<dest>.part`, verifies, then atomically renames. Skips if dest already verifies. */
export async function download(o: DownloadOpts): Promise<void> {
  if ((o.sha1 || o.sha256 || o.size != null) && (await matches(o.dest, o))) return;
  await fs.promises.mkdir(path.dirname(o.dest), { recursive: true });
  const part = o.dest + '.part';
  const retries = o.retries ?? 3;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (o.signal?.aborted) throw abortError();
    let received = 0;
    try {
      const res = await fetch(o.url, { signal: o.signal, headers: { 'User-Agent': UA, ...o.headers }, redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} al descargar ${o.url}`);
      const counter = new Transform({
        transform(chunk, _e, cb) { received += chunk.length; o.onProgress?.(chunk.length); cb(null, chunk); },
      });
      await pipeline(Readable.fromWeb(res.body as any), counter, fs.createWriteStream(part), { signal: o.signal });
      if ((o.sha1 || o.sha256 || o.size != null) && !(await matches(part, o))) {
        throw new Error(`Archivo corrupto (hash no coincide): ${path.basename(o.dest)}`);
      }
      await fs.promises.rename(part, o.dest);
      return;
    } catch (e) {
      lastErr = e;
      o.onProgress?.(-received);
      await fs.promises.rm(part, { force: true });
      if (o.signal?.aborted || isAbort(e)) throw abortError();
      if (attempt < retries) {
        log.warn('download', `Reintento ${attempt + 1}/${retries} ${o.url}`, e);
        await sleep((o.retryDelayMs ?? 1000) * 2 ** attempt, o.signal);
      }
    }
  }
  log.error('download', `Fallo definitivo ${o.url}`, lastErr);
  throw lastErr;
}

function abortError(): Error { const e = new Error('Operación cancelada (abort)'); e.name = 'AbortError'; return e; }

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); rej(abortError()); }, { once: true });
  });
}

/** Runs downloads with bounded concurrency; aggregate progress in bytes. */
export async function downloadMany(items: DownloadOpts[], opts: { concurrency?: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<void> {
  const total = items.reduce((a, i) => a + (i.size ?? 0), 0);
  let done = 0;
  const queue = [...items];
  const inner = new AbortController();
  opts.signal?.addEventListener('abort', () => inner.abort(), { once: true });
  const worker = async () => {
    for (let it = queue.shift(); it; it = queue.shift()) {
      await download({ ...it, signal: inner.signal, onProgress: (d) => { done += d; opts.onProgress?.(done, total); } });
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 8, items.length) }, worker));
  } catch (e) { inner.abort(); throw e; }
}

export async function fetchJson<T>(url: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal });
      if (!res.ok) {
        const err: any = new Error(`HTTP ${res.status} en ${url}`);
        if (res.status >= 400 && res.status < 500) err.permanent = true; // retrying a 404 never helps
        throw err;
      }
      return (await res.json()) as T;
    } catch (e: any) { last = e; if (isAbort(e) || e?.permanent) throw e; await sleep(1000 * 2 ** i, signal); }
  }
  throw last;
}
