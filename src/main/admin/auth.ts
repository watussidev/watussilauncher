import { UA } from '../net/download';

/**
 * GitHub OAuth Device Flow (no client secret needed, safe to ship the client id).
 * GitHub itself enforces repo write permission on every admin call.
 */
export interface DeviceCode { device_code: string; user_code: string; verification_uri: string; interval: number; expires_in: number; }

const post = async (url: string, body: Record<string, string>) => {
  const res = await fetch(url, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return res.json() as Promise<any>;
};

export async function startDeviceFlow(clientId: string): Promise<DeviceCode> {
  const r = await post('https://github.com/login/device/code', { client_id: clientId, scope: 'public_repo' });
  if (r.error) throw new Error(r.error_description ?? r.error);
  return r;
}

/** Polls until the user approves, denies, or the code expires. */
export async function pollDeviceFlow(clientId: string, dc: DeviceCode, signal: AbortSignal): Promise<string> {
  let interval = Math.max(5, dc.interval) * 1000;
  const deadline = Date.now() + dc.expires_in * 1000;
  while (Date.now() < deadline) {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(res, interval);
      signal.addEventListener('abort', () => { clearTimeout(t); rej(Object.assign(new Error('cancelado (abort)'), { name: 'AbortError' })); }, { once: true });
    });
    const r = await post('https://github.com/login/oauth/access_token', { client_id: clientId, device_code: dc.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    if (r.access_token) return r.access_token;
    if (r.error === 'slow_down') interval += 5000;
    else if (r.error === 'access_denied') throw new Error('Acceso denegado en GitHub.');
    else if (r.error === 'expired_token') break;
    else if (r.error !== 'authorization_pending') throw new Error(r.error_description ?? r.error);
  }
  throw new Error('El código caducó. Vuelve a intentarlo.');
}
