import { describe, it, expect } from 'vitest';
import net from 'net';
import { DiscordPresence, encodeFrame, decodeFrames } from '../src/main/discord';

describe('Discord Rich Presence', () => {
  it('frames round-trip, including split chunks', () => {
    const a = encodeFrame(1, { cmd: 'SET_ACTIVITY' }); const b = encodeFrame(0, { v: 1 });
    const all = Buffer.concat([a, b]);
    const first = decodeFrames(all.subarray(0, a.length + 3));
    expect(first.frames).toEqual([{ op: 1, data: { cmd: 'SET_ACTIVITY' } }]);
    expect(decodeFrames(Buffer.concat([first.rest, all.subarray(a.length + 3)])).frames).toEqual([{ op: 0, data: { v: 1 } }]);
  });

  it('handshakes, then sends the activity with the logo once Discord is ready', async () => {
    const pipe = `\\\\?\\pipe\\vortex-test-${process.pid}-${Date.now()}`;
    const got: any[] = [];
    const server = net.createServer((c) => {
      let buf: Buffer = Buffer.alloc(0);
      c.on('data', (d) => {
        const r = decodeFrames(Buffer.concat([buf, d])); buf = r.rest;
        for (const f of r.frames) {
          got.push(f);
          if (f.op === 0) c.write(encodeFrame(1, { cmd: 'DISPATCH', evt: 'READY', data: {} }));
        }
      });
    });
    await new Promise<void>((r) => server.listen(pipe, r));
    const d = new DiscordPresence('123456789', (n) => (n === 0 ? pipe : pipe + '-none'));
    d.set({ details: 'Jugando Deadlock', state: 'Minecraft 1.20.1 · Forge', startTimestamp: 1000, largeImage: 'vortex', largeText: 'Vortex Launcher' });
    d.start();
    for (let i = 0; i < 50 && got.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    d.stop(); server.close();
    expect(got[0]).toEqual({ op: 0, data: { v: 1, client_id: '123456789' } });
    expect(got[1].op).toBe(1);
    expect(got[1].data.cmd).toBe('SET_ACTIVITY');
    expect(got[1].data.args.activity).toMatchObject({
      details: 'Jugando Deadlock', state: 'Minecraft 1.20.1 · Forge', timestamps: { start: 1000 },
      assets: { large_image: 'vortex', large_text: 'Vortex Launcher' },
    });
  });
});
