import { describe, expect, it } from 'vitest';
import {
  decryptEndpointSecret,
  encryptEndpointSecret
} from '../src/utils/secretEncryption.js';

const key = Buffer.alloc(32, 7);

describe('endpoint secret encryption', () => {
  it('encrypts and decrypts with a distinct AES-GCM envelope', () => {
    const plaintext = 'endpoint-secret-value';
    const encrypted = encryptEndpointSecret(plaintext, key);

    expect(encrypted).not.toHaveProperty('plaintext');
    expect(JSON.stringify(encrypted)).not.toContain(plaintext);
    expect(decryptEndpointSecret(encrypted, key)).toBe(plaintext);
  });

  it('rejects modified ciphertext', () => {
    const encrypted = encryptEndpointSecret('endpoint-secret-value', key);
    const tampered = { ...encrypted, ciphertext: Buffer.from('tampered').toString('base64') };

    expect(() => decryptEndpointSecret(tampered, key)).toThrow('Unable to decrypt endpoint secret.');
  });
});