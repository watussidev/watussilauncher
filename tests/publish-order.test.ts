import { describe, it, expect, vi, afterEach } from 'vitest';
import { GitHub, publish, PublishPlan } from '../src/main/admin/publish';

afterEach(() => vi.unstubAllGlobals());

const plan: PublishPlan = { next: { modpack: 'W', version: '1.0.1', minecraft: '1.20.1', loader: 'forge', loaderVersion: '47.4.18', forge: '47.4.18', files: [] }, uploads: [], added: [], replaced: [], removed: [] };

function fakeGitHub(failManifestUpload: boolean) {
  const calls: string[] = [];
  const assets = [{ id: 1, name: 'modpack.json', size: 10 }];
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    const m = init?.method ?? 'GET';
    calls.push(`${m} ${url}`);
    const json = (b: any, s = 200) => new Response(JSON.stringify(b), { status: s });
    if (m === 'GET' && url.includes('/releases/tags/')) return json({ id: 9, upload_url: '', assets });
    if (m === 'POST' && url.includes('uploads.github.com')) {
      if (failManifestUpload && url.includes('modpack.json')) return new Response('boom', { status: 502 });
      const name = decodeURIComponent(new URL(url).searchParams.get('name')!);
      assets.push({ id: 2, name, size: 5 }); return json({ id: 2, name });
    }
    if (m === 'DELETE') { const id = Number(url.split('/').pop()); assets.splice(assets.findIndex((a) => a.id === id), 1); return new Response(null, { status: 204 }); }
    if (m === 'PATCH') { const a = assets.find((x) => x.id === Number(url.split('/').pop()))!; a.name = JSON.parse(init.body).name; return json(a); }
    return json({}, 404);
  });
  return { calls, assets };
}

describe('publish order', () => {
  it('si la subida del nuevo manifiesto falla, el modpack.json anterior sigue publicado', async () => {
    const gh = fakeGitHub(true);
    await expect(publish(new GitHub('t', 'o/r'), 'Deadlock', plan, () => {})).rejects.toThrow();
    expect(gh.assets.map((a) => a.name)).toContain('modpack.json');
  });
  it('éxito: queda exactamente un modpack.json', async () => {
    const gh = fakeGitHub(false);
    await publish(new GitHub('t', 'o/r'), 'Deadlock', plan, () => {});
    expect(gh.assets.filter((a) => a.name === 'modpack.json')).toHaveLength(1);
    expect(gh.assets.map((a) => a.name)).not.toContain('modpack.json.new');
  });
});
