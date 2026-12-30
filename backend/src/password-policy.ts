/**
 * Portable password policy for newly chosen CMS passwords only.
 * Existing-login password verification must continue to use the current auth contract.
 * No passwords or generated values are logged, persisted, or transmitted here.
 */
export type PasswordStrength = "Weak" | "Medium" | "Strong";
export const MIN_NEW_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;
export const GENERATED_PASSWORD_LENGTH = 22;

const lowercase = "abcdefghijklmnopqrstuvwxyz";
const uppercase = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const digits = "0123456789";
const symbols = "!@#$%^&*_-+=?";
const groups = [lowercase, uppercase, digits, symbols] as const;
const alphabet = groups.join("");
const common = new Set([
  "password", "password1", "password123", "password1234", "1234567890",
  "123456789012", "qwerty123", "qwerty12345", "admin123", "admin123456",
  "letmein", "welcome123", "iloveyou", "changeme", "administrator",
  "contentflow", "contentflow123", "abc123456", "passw0rd", "0000000000"
]);

function classes(value: string): number {
  return Number(/[a-z]/.test(value)) + Number(/[A-Z]/.test(value)) +
    Number(/[0-9]/.test(value)) + Number(/[^a-zA-Z0-9\s]/.test(value));
}

export function passwordStrength(value: string): PasswordStrength {
  if (typeof value !== "string" || value.length < MIN_NEW_PASSWORD_LENGTH ||
      value.length > MAX_PASSWORD_LENGTH || /[\x00-\x1f\x7f]/.test(value)) return "Weak";
  const canonical = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (common.has(canonical) || /^(?:password|passw0rd|admin|qwerty|welcome|letmein|changeme|contentflow)[a-z]{0,3}[0-9]{0,8}$/.test(canonical)) return "Weak";
  const letters = canonical.replace(/[0-9]/g, "");
  const sequences = ["abcdefghijklmnopqrstuvwxyz","zyxwvutsrqponmlkjihgfedcba","qwertyuiopasdfghjklzxcvbnm","mnbvcxzlkjhgfdsa poiuytrewq".replace(/ /g,"")];
  if (letters.length >= 6 && sequences.some(sequence => sequence.includes(letters))) return "Weak";
  if (new Set([...value]).size < 6 || /^(.{1,4})\1+$/u.test(value) ||
      /^(?:0123456789|1234567890|9876543210)+$/.test(canonical)) return "Weak";
  const count = classes(value);
  const phrase = value.trim().split(/\s+/u);
  if (value.length >= 16 && count >= 3) return "Strong";
  if (value.length >= 22 && phrase.length >= 4 && new Set(phrase.map(w => w.toLowerCase())).size >= 4) return "Strong";
  if (count >= 2 || (value.length >= 14 && new Set([...value]).size >= 9)) return "Medium";
  return "Weak";
}

export function canSaveNewPassword(value: string, allowMedium: boolean): boolean {
  const strength = passwordStrength(value);
  return strength === "Strong" || (strength === "Medium" && allowMedium === true);
}

/** Unbiased random index, backed by the browser or Node Web Crypto CSPRNG. */
function secureIndex(max: number): number {
  if (!Number.isSafeInteger(max) || max < 1 || max > 256) throw new RangeError("Invalid random range");
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure random generation is unavailable.");
  const bytes = new Uint8Array(1);
  const limit = 256 - (256 % max);
  do globalThis.crypto.getRandomValues(bytes); while (bytes[0]! >= limit);
  return bytes[0]! % max;
}

export function generateStrongPassword(length = GENERATED_PASSWORD_LENGTH): string {
  if (!Number.isSafeInteger(length) || length < 16 || length > MAX_PASSWORD_LENGTH) {
    throw new RangeError("Password length must be between 16 and 128.");
  }
  // Include every character class; shuffle so their positions are not predictable.
  for (let attempt = 0; attempt < 64; attempt++) {
    const result = groups.map(group => group[secureIndex(group.length)]!);
    while (result.length < length) result.push(alphabet[secureIndex(alphabet.length)]!);
    for (let i = result.length - 1; i > 0; i--) {
      const j = secureIndex(i + 1);
      [result[i], result[j]] = [result[j]!, result[i]!];
    }
    const password = result.join("");
    if (passwordStrength(password) === "Strong") return password;
  }
  throw new Error("Could not generate a strong password.");
}

