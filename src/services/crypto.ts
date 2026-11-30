import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import type { Config } from '../config';

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function newId(): string {
  return randomUUID();
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function hashPassword(password: string, cfg: Config): Promise<string> {
  return hash(password, {
    algorithm: Algorithm.Argon2id,
    memoryCost: cfg.ARGON2_MEMORY,
    timeCost: cfg.ARGON2_TIME,
    parallelism: cfg.ARGON2_PARALLELISM,
  });
}

export async function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  try {
    return await verify(hashValue, password);
  } catch {
    return false;
  }
}
