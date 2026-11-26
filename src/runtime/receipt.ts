import type { VerifiableReceipt } from './types';

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createVerifiableReceipt(
  payload: Omit<VerifiableReceipt, 'canonicalSha256'>
): Promise<VerifiableReceipt> {
  const canonical = canonicalize(payload);
  const canonicalSha256 = await sha256Hex(canonical);
  return {
    ...payload,
    canonicalSha256,
  };
}

export async function verifyReceiptIntegrity(
  receipt: VerifiableReceipt
): Promise<{ valid: boolean; expected: string; computed: string }> {
  const { canonicalSha256, ...unsignedPayload } = receipt;
  const computed = await sha256Hex(canonicalize(unsignedPayload));
  return {
    valid: computed === canonicalSha256,
    expected: canonicalSha256,
    computed,
  };
}
