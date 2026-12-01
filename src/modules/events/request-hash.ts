import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

function canonicalJson(value: unknown, depth: number): string {
  if (depth > 64) throw new BadRequestException('Payload nesting exceeds 64 levels');
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry, depth + 1)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key], depth + 1)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function requestHash(type: string, payload: object): string {
  return createHash('sha256').update(canonicalJson({ type, payload }, 0)).digest('hex');
}
