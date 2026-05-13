import 'dotenv/config';
import { readFileSync } from 'node:fs';

export function normalizePrivateKey(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  const privateKey = value.startsWith('0x') ? value : `0x${value}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw new Error('Private key must be a 32-byte hex key, with or without 0x');
  }
  return privateKey;
}

export function loadPrivateKey() {
  if (process.env.PRIVATE_KEY?.trim()) return normalizePrivateKey(process.env.PRIVATE_KEY);
  const file = process.env.PRIVATE_KEY_FILE?.trim();
  if (file) {
    const match = readFileSync(file, 'utf8').match(/(?:0x)?[a-fA-F0-9]{64}/);
    if (match) return normalizePrivateKey(match[0]);
  }
  throw new Error('Missing PRIVATE_KEY or PRIVATE_KEY_FILE. Keep real keys in ignored local files.');
}
