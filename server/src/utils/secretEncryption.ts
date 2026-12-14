import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface EncryptedSecret {
  iv: string;
  authTag: string;
  ciphertext: string;
}

const algorithm = 'aes-256-gcm';
const ivLength = 12;

function assertKeyLength(key: Buffer): void {
  if (key.length !== 32) {
    throw new Error('Endpoint encryption key must be 32 bytes.');
  }
}

export function encryptEndpointSecret(secret: string, key: Buffer): EncryptedSecret {
  assertKeyLength(key);
  const iv = randomBytes(ivLength);
  const cipher = createCipheriv(algorithm, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(secret, 'utf8'),
    cipher.final()
  ]);

  return {
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64')
  };
}

export function decryptEndpointSecret(
  encryptedSecret: EncryptedSecret,
  key: Buffer
): string {
  assertKeyLength(key);

  try {
    const decipher = createDecipheriv(
      algorithm,
      key,
      Buffer.from(encryptedSecret.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(encryptedSecret.authTag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedSecret.ciphertext, 'base64')),
      decipher.final()
    ]).toString('utf8');
  } catch {
    throw new Error('Unable to decrypt endpoint secret.');
  }
}