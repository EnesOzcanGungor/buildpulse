import crypto from 'node:crypto';
import net from 'node:net';
import bcrypt from 'bcryptjs';

const BCRYPT_COST = 12;

function getEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  // Deterministik geliştirme anahtarı (üretime geçerken ENCRYPTION_KEY ortam değişkeni zorunlu)
  return crypto.createHash('sha256').update(raw ?? 'buildpulse-dev-encryption-key-v1').digest();
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Parola en az 8 karakter uzunluğunda olmalıdır.';
  }
  if (!/[A-ZÇĞİÖŞÜ]/.test(password)) {
    return 'Parola en az bir büyük harf içermelidir.';
  }
  if (!/[a-zçğıöşü]/.test(password)) {
    return 'Parola en az bir küçük harf içermelidir.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Parola en az bir rakam içermelidir.';
  }
  return null;
}

export function generateIngestionKey(): { plainKey: string; keyHash: string; keyPrefix: string } {
  const randomBytes = crypto.randomBytes(32).toString('hex');
  const plainKey = `bp_live_${randomBytes}`;
  const keyHash = hashIngestionKey(plainKey);
  const keyPrefix = `${plainKey.slice(0, 16)}…${plainKey.slice(-4)}`;
  return { plainKey, keyHash, keyPrefix };
}

export function hashIngestionKey(plainKey: string): string {
  return crypto.createHash('sha256').update(plainKey).digest('hex');
}

export function encryptSecretAesGcm(plainText: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecretAesGcm(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Geçersiz şifreli veri biçimi.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Eksik AES-256-GCM bileşeni.');
  }
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskSecret(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 4) return '••••••••';
  return `••••••••${value.slice(-4)}`;
}

function isPrivateOrLoopbackIpv4(ip: string): boolean {
  const octets = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a = -1, b = -1] = octets;
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 0) return true;
  return false;
}

function isPrivateOrLoopbackIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
  if (normalized.startsWith('fe80:')) return true; // link-local
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrLoopbackIpv4(normalized.slice(7));
  }
  return false;
}

export function validateExternalHttpsUrl(
  rawUrl: string,
  options?: { requireDiscordPrefix?: boolean },
): { ok: true; url: string } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Geçerli bir HTTPS adresi girilmelidir.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: "Güvenlik politikası gereği dış servis adresi 'https://' ile başlamalıdır.",
    };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      ok: false,
      error: 'SSRF koruması: Yerel veya iç ağ adresleri dış servis URL olarak tanımlanamaz.',
    };
  }

  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4 && isPrivateOrLoopbackIpv4(hostname)) {
    return {
      ok: false,
      error: 'SSRF koruması: Özel/yerel IPv4 blokları (127.x, 10.x, 172.16.x, 192.168.x, 169.254.x) engellenmiştir.',
    };
  }
  if (ipVersion === 6 && isPrivateOrLoopbackIpv6(hostname)) {
    return {
      ok: false,
      error: 'SSRF koruması: Özel/yerel IPv6 adresleri engellenmiştir.',
    };
  }

  if (
    options?.requireDiscordPrefix &&
    !rawUrl.trim().startsWith('https://discord.com/api/webhooks/') &&
    !rawUrl.trim().startsWith('https://discordapp.com/api/webhooks/')
  ) {
    return {
      ok: false,
      error: "Girilen Discord Webhook URL'si geçersizdir; adres 'https://discord.com/api/webhooks/' ile başlamalıdır.",
    };
  }

  return { ok: true, url: rawUrl.trim() };
}

export function verifySentryHmac(
  rawBody: string | Buffer,
  secret: string,
  signatureHeader: string | undefined,
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function maskIpAddress(ip: string | undefined): string {
  if (!ip) return 'masked';
  if (net.isIPv4(ip)) {
    const parts = ip.split('.');
    return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
  }
  if (ip.includes('.')) {
    const v4 = ip.slice(ip.lastIndexOf(':') + 1);
    if (net.isIPv4(v4)) {
      const parts = v4.split('.');
      return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
    }
  }
  return '::0';
}
