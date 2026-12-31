import crypto from 'node:crypto';
import net from 'node:net';
import { hash, verify } from '@node-rs/argon2';
import { getConfig } from '../config.js';

// Argon2id password hashing (memory 19 MiB, iterations 2, parallelism 1 — OWASP recommended)
export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, {
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1
  });
}

export async function verifyPassword(digest: string, plain: string): Promise<boolean> {
  try {
    return await verify(digest, plain);
  } catch {
    return false;
  }
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function getFieldKey(): Buffer {
  const raw = getConfig().FIELD_ENCRYPTION_KEY;
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw).digest();
}

/**
 * Field-level AES-256-GCM encryption for counsellor notes and guardian contacts.
 */
export function encryptField(plaintext: string): string {
  const key = getFieldKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptField(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Malformed encrypted field');
  }
  const key = getFieldKey();
  const iv = Buffer.from(parts[1]!, 'base64');
  const tag = Buffer.from(parts[2]!, 'base64');
  const enc = Buffer.from(parts[3]!, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

/**
 * Magic-byte file content verification (T-18: rejects scripts disguised as .jpg/.png/.pdf).
 */
export function detectAllowedFileType(buf: Buffer): { allowed: boolean; mimeType?: string; ext?: string; reason?: string } {
  if (buf.length === 0) return { allowed: false, reason: 'Empty file' };
  if (buf.length > 10 * 1024 * 1024) return { allowed: false, reason: 'File exceeds 10 MB limit' };

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { allowed: true, mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { allowed: true, mimeType: 'image/png', ext: 'png' };
  }
  // PDF: %PDF-
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { allowed: true, mimeType: 'application/pdf', ext: 'pdf' };
  }

  return { allowed: false, reason: 'Unsupported or disguised file content. Only genuine JPG, PNG, or PDF files are accepted.' };
}

/**
 * Malware scan via ClamAV INSTREAM TCP protocol.
 * Fails closed when SCANNER_MODE=strict and scanner is unreachable.
 */
export async function scanBufferForMalware(buf: Buffer): Promise<{ clean: boolean; status: 'clean' | 'quarantined' | 'unavailable'; detail: string }> {
  const cfg = getConfig();
  if (cfg.SCANNER_MODE === 'mock') {
    const asText = buf.subarray(0, 256).toString('utf8');
    if (asText.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) {
      return { clean: false, status: 'quarantined', detail: 'EICAR test signature detected (mock scanner)' };
    }
    return { clean: true, status: 'clean', detail: 'Clean (mock scanner — configure ClamAV for production)' };
  }

  if (!cfg.SCANNER_HOST) {
    return { clean: false, status: 'unavailable', detail: 'Malware scanner not configured (fail-closed)' };
  }

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let response = '';
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ clean: false, status: 'unavailable', detail: 'Scanner timed out (fail-closed)' });
    }, 5000);

    socket.connect(cfg.SCANNER_PORT, cfg.SCANNER_HOST, () => {
      socket.write('zINSTREAM\0');
      const chunkSize = 64 * 1024;
      for (let offset = 0; offset < buf.length; offset += chunkSize) {
        const chunk = buf.subarray(offset, offset + chunkSize);
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(chunk.length, 0);
        socket.write(lenBuf);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4, 0));
    });

    socket.on('data', (d) => { response += d.toString('utf8'); });
    socket.on('end', () => {
      clearTimeout(timer);
      if (response.includes('OK')) {
        resolve({ clean: true, status: 'clean', detail: 'ClamAV OK' });
      } else if (response.includes('FOUND')) {
        resolve({ clean: false, status: 'quarantined', detail: response.trim() });
      } else {
        resolve({ clean: false, status: 'unavailable', detail: `Unexpected scanner reply: ${response.trim()}` });
      }
    });
    socket.on('error', () => {
      clearTimeout(timer);
      resolve({ clean: false, status: 'unavailable', detail: 'Malware scanner unreachable (fail-closed)' });
    });
  });
}
