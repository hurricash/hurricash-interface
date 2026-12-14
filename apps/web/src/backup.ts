import { argon2id } from '@noble/hashes/argon2.js';
import { bytesToHex, fixed, hexToBytes, pool, type PoolId } from '@hurricash/sdk';

export type Backup = {
  format: 'hurricash-local-note';
  version: 1;
  pool: PoolId;
  salt: string;
  iv: string;
  ciphertext: string;
};
const encoder = new TextEncoder();
function header(id: PoolId, domain?: string) {
  if (domain) return encoder.encode(domain);
  return encoder.encode('hurricash-local-note/1/' + id);
}
async function aes(password: string, salt: Uint8Array, use: KeyUsage) {
  const passwordBytes = encoder.encode(password);
  let derived: Uint8Array | undefined;
  try {
    derived = argon2id(passwordBytes, fixed(salt, 16), { m: 65536, t: 3, p: 1, dkLen: 32 });
    return await crypto.subtle.importKey('raw', new Uint8Array(derived), 'AES-GCM', false, [use]);
  } finally {
    derived?.fill(0);
    passwordBytes.fill(0);
  }
}
export function parseBackup(text: string): Backup {
  if (text.length > 2048) throw new Error('The note file is too large.');
  let b: Backup;
  try {
    b = JSON.parse(text);
  } catch {
    throw new Error('The note file is not valid JSON.');
  }
  if (
    !b ||
    b.format !== 'hurricash-local-note' ||
    b.version !== 1 ||
    typeof b.pool !== 'string' ||
    typeof b.salt !== 'string' ||
    typeof b.iv !== 'string' ||
    typeof b.ciphertext !== 'string' ||
    !/^[0-9a-f]{32}$/.test(b.salt) ||
    !/^[0-9a-f]{24}$/.test(b.iv) ||
    !/^[0-9a-f]{160}$/.test(b.ciphertext)
  )
    throw new Error('The file is not a valid Hurricash backup.');
  pool(b.pool);
  return b;
}
export async function encryptNote(
  note: Uint8Array,
  id: PoolId,
  password: string,
  domain?: string,
): Promise<Backup> {
  if (password.length < 10 || password.length > 1024)
    throw new Error('Use a password between 10 and 1,024 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aes(password, salt, 'encrypt');
  const box = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: header(id, domain), tagLength: 128 },
    key,
    new Uint8Array(fixed(note, 64)),
  );
  return {
    format: 'hurricash-local-note',
    version: 1,
    pool: id,
    salt: bytesToHex(salt),
    iv: bytesToHex(iv),
    ciphertext: bytesToHex(new Uint8Array(box)),
  };
}
export async function decryptNote(b: Backup, password: string, domain?: string) {
  const key = await aes(password, hexToBytes(b.salt), 'decrypt');
  try {
    const data = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: new Uint8Array(hexToBytes(b.iv)),
        additionalData: header(b.pool, domain),
        tagLength: 128,
      },
      key,
      new Uint8Array(hexToBytes(b.ciphertext)),
    );
    return fixed(new Uint8Array(data), 64);
  } catch {
    throw new Error('The password is incorrect or the backup has changed.');
  }
}
