import crypto from 'crypto';

const NICK_RE = /^[A-Za-z0-9_]{3,16}$/;

/** Returns a user-facing error in Spanish, or null if the nick is valid for Minecraft Java. */
export function validateNick(nick: string): string | null {
  if (!nick) return 'Escribe un nickname.';
  if (nick.length < 3) return 'El nickname debe tener al menos 3 caracteres.';
  if (nick.length > 16) return 'El nickname no puede superar 16 caracteres.';
  if (!NICK_RE.test(nick)) return 'Solo se permiten letras, números y guion bajo (_).';
  return null;
}

/** Same UUID the vanilla server computes in offline mode: UUIDv3(MD5("OfflinePlayer:" + nick)). */
export function offlineUuid(nick: string): string {
  const b = crypto.createHash('md5').update('OfflinePlayer:' + nick, 'utf8').digest();
  b[6] = (b[6] & 0x0f) | 0x30;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
