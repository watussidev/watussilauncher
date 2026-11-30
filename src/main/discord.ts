import net from 'net';
import { log } from './log';

/**
 * Minimal Discord Rich Presence over Discord's local IPC pipe (\\?\pipe\discord-ipc-N).
 * Frame = int32 LE opcode + int32 LE length + JSON. Opcodes: 0 handshake, 1 frame, 2 close.
 * Discord not running is normal: we retry quietly and keep the last activity to send on connect.
 */
export interface Activity {
  details?: string;
  state?: string;
  startTimestamp?: number;
  largeImage?: string;
  largeText?: string;
}

export function encodeFrame(op: number, data: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(data), 'utf8');
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0); head.writeInt32LE(json.length, 4);
  return Buffer.concat([head, json]);
}

/** Splits buffered bytes into complete frames; returns the leftover partial frame. */
export function decodeFrames(buf: Buffer): { frames: { op: number; data: any }[]; rest: Buffer } {
  const frames: { op: number; data: any }[] = [];
  while (buf.length >= 8) {
    const len = buf.readInt32LE(4);
    if (buf.length < 8 + len) break;
    let data: any = null;
    try { data = JSON.parse(buf.subarray(8, 8 + len).toString('utf8')); } catch { /* ignore malformed */ }
    frames.push({ op: buf.readInt32LE(0), data });
    buf = buf.subarray(8 + len);
  }
  return { frames, rest: buf };
}

const clip = (s: string | undefined) => (s && s.length > 128 ? s.slice(0, 127) + '…' : s); // Discord limit

export class DiscordPresence {
  private sock: net.Socket | null = null;
  private ready = false;
  private wanted: Activity | null = null;
  private timer: NodeJS.Timeout | null = null;
  private nonce = 0;
  private stopped = false;

  constructor(private clientId: string, private pipeName = (n: number) => `\\\\?\\pipe\\discord-ipc-${n}`) {}

  start(): void { this.connect(0); }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.sock?.destroy();
  }

  set(a: Activity | null): void {
    this.wanted = a;
    if (this.ready) this.send();
  }

  private connect(pipe: number): void {
    if (this.stopped) return;
    const s = net.createConnection(this.pipeName(pipe));
    let buf: Buffer = Buffer.alloc(0);
    s.once('connect', () => {
      this.sock = s;
      s.write(encodeFrame(0, { v: 1, client_id: this.clientId }));
    });
    s.on('data', (d) => {
      const r = decodeFrames(Buffer.concat([buf, d])); buf = r.rest;
      for (const f of r.frames) {
        if (f.data?.evt === 'READY') { this.ready = true; log.info('discord', 'Rich Presence conectado'); this.send(); }
        else if (f.data?.evt === 'ERROR') log.warn('discord', `Discord rechazó la presencia: ${f.data?.data?.message ?? 'error'}`);
        if (f.op === 2) { log.warn('discord', `Discord cerró la conexión: ${f.data?.message ?? ''}`); s.destroy(); } // e.g. invalid client id
      }
    });
    s.on('error', () => { /* handled by close */ });
    s.on('close', () => {
      const wasOpen = this.sock === s;
      this.sock = null; this.ready = false;
      if (this.stopped) return;
      // try the next pipe index (Discord, PTB and Canary use 0-9); after a full sweep wait before retrying
      if (!wasOpen && pipe < 9) return this.connect(pipe + 1);
      this.timer = setTimeout(() => this.connect(0), 20_000);
    });
  }

  private send(): void {
    if (!this.sock || !this.ready) return;
    const a = this.wanted;
    const activity = a && {
      details: clip(a.details), state: clip(a.state),
      timestamps: a.startTimestamp ? { start: a.startTimestamp } : undefined,
      assets: a.largeImage ? { large_image: a.largeImage, large_text: clip(a.largeText) } : undefined,
    };
    this.sock.write(encodeFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(++this.nonce) }));
  }
}
