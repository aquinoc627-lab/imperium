import { canonicalRule, type Policy } from "./policy.ts";

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return toHex(buf);
}

/**
 * SHA-256 of the in-memory IR. Kernel-local by design — the CLI's
 * `intent_digest` hashes its own serde JSON, and each kernel only ever
 * compares digests on tokens it issued itself.
 */
export async function intentDigest(ir: unknown): Promise<string> {
  return sha256Hex(JSON.stringify(ir));
}

/**
 * SHA-256 of the effective policy: canonical rule lines in order. Comments,
 * blank lines and formatting are not part of it, and no policy digests like an
 * empty one because they behave the same. Byte-identical to
 * `imperium_core::v0::policy_digest`, pinned by the shared fixtures.
 */
export async function policyDigest(policy: Policy | undefined): Promise<string> {
  const text = (policy?.rules ?? []).map(canonicalRule).join("\n");
  return sha256Hex(text);
}
