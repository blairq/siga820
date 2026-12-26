/**
 * Utilidades criptográficas Web Standards (AES-256-GCM + comparación en tiempo constante)
 * para proteger tokens OAuth (refresh_token) en reposo en D1/SQLite.
 * 100% Web Standards puro (cero node:*).
 */

import { getSessionSecret, type Env } from './env';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const ENC_PREFIX = 'enc:v1:';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array | null {
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const ba = textEncoder.encode(a);
  const bb = textEncoder.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest('SHA-256', textEncoder.encode(`siga820-aes:${secret}`));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecretToken(
  plaintext: string | null | undefined,
  env: Env,
): Promise<string | null> {
  if (!plaintext) return null;
  if (plaintext.startsWith(ENC_PREFIX)) return plaintext;
  const key = await deriveAesKey(getSessionSecret(env));
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    textEncoder.encode(plaintext),
  );
  return `${ENC_PREFIX}${toBase64(iv)}:${toBase64(new Uint8Array(cipherBuf))}`;
}

export async function decryptSecretToken(
  stored: string | null | undefined,
  env: Env,
): Promise<string | null> {
  if (!stored) return null;
  if (!stored.startsWith(ENC_PREFIX)) {
    // Compatibilidad con registros previos sin cifrar
    return stored;
  }
  const rest = stored.slice(ENC_PREFIX.length);
  const colonIdx = rest.indexOf(':');
  if (colonIdx <= 0) return null;
  const iv = fromBase64(rest.slice(0, colonIdx));
  const cipher = fromBase64(rest.slice(colonIdx + 1));
  if (!iv || !cipher) return null;
  try {
    const key = await deriveAesKey(getSessionSecret(env));
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.slice().buffer },
      key,
      cipher.slice().buffer,
    );
    return textDecoder.decode(plainBuf);
  } catch {
    return null;
  }
}
