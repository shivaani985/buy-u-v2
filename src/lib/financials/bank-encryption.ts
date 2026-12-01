import crypto from "node:crypto";

function getServerEncryptionKey(): Buffer {
  if (typeof window !== "undefined") {
    throw new Error("Bank encryption is strictly server-only.");
  }
  const explicitKey = process.env.BUYU_BANK_ENCRYPTION_KEY?.trim();
  if (explicitKey) {
    return crypto.createHash("sha256").update(explicitKey, "utf8").digest();
  }
  if (process.env.NODE_ENV === "production" && process.env.BUYU_PAYMENT_ENV === "production") {
    throw new Error("BUYU_BANK_ENCRYPTION_KEY must be set in production.");
  }
  // Dev / FYP sandbox fallback derived from server-only service key (never hardcoded)
  const fallbackSeed = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!fallbackSeed) {
    throw new Error("Server encryption secret is not configured.");
  }
  return crypto
    .createHash("sha256")
    .update(`buyu-bank-v1:${fallbackSeed}`, "utf8")
    .digest();
}

/**
 * Encrypts a bank account number at rest using AES-256-GCM.
 * Format: `v1:<ivHex>:<tagHex>:<cipherHex>`. Never logs plaintext.
 */
export function encryptBankAccountNumber(plainDigits: string): string {
  const key = getServerEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainDigits, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}
