import { francAll } from "franc-min";
import { iso6393To1 } from "iso-639-3/iso6393-to-1.js";

const macrolanguages: Record<string, string> = {
  arb: "ar", cmn: "zh", pes: "fa", pbu: "ps", uzn: "uz", azj: "az",
  zlm: "ms", npi: "ne", swh: "sw", plt: "mg", qug: "qu", tgl: "fil"
};

/** Detection runs locally. Unknown text must never silently select English. */
export function readingLanguage(text: string, declared?: string | null): string {
  if (declared && /^[A-Za-z]{2,3}(?:-[A-Za-z\d]{2,8})*$/.test(declared)) {
    try { return Intl.getCanonicalLocales(declared)[0] ?? "und"; } catch { /* detect instead */ }
  }
  const sample = text.normalize("NFC").replace(/https?:\/\/\S+/gu, " ").slice(0, 6000);
  if ((sample.match(/\p{L}/gu)?.length ?? 0) < 12) return "und";
  // Kana and Hangul distinguish Japanese and Korean from neighbouring scripts.
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(sample)) return "ja";
  if (/\p{Script=Hangul}/u.test(sample)) return "ko";
  const ranked = francAll(sample, { minLength: 12 });
  const code = ranked[0]?.[0];
  if (!code || code === "und") return "und";
  return macrolanguages[code] ?? iso6393To1[code] ?? code;
}

export function languageName(language: string): string {
  if (language === "und") return "Unknown language";
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(language) ?? language; }
  catch { return language; }
}

