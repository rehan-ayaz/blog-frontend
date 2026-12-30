import { z } from "zod";

export const FORM_FIELD_TYPES = ["text","textarea","email","number","phone","url","password","hidden","select","multiselect","radio","checkbox","toggle","yesno","date","time","datetime","file","multifile","image","signature","color","range","rating","html","heading","paragraph","divider","pagebreak","name","first_name","last_name","full_name","address","country","state","city","zip","website","currency","consent","recaptcha"] as const;
export const fileFieldTypes = new Set(["file", "multifile", "image"]);
const unsafeNames = new Set(["__proto__", "constructor", "prototype"]);
export const fieldNameSchema = z.string().min(1).max(120).refine(v => !unsafeNames.has(v.toLowerCase()) && !/[\u0000-\u001f\u007f]/.test(v));
export const fieldKeySchema = z.string().min(1).max(80).regex(/^[A-Za-z0-9_.:-]+$/);
const formatError = "Invalid value.";
const numberBound = 1_000_000_000_000;
const finiteBound = z.number().finite().min(-numberBound).max(numberBound);
const conditionOperators = z.enum(["equals", "not_equals", "contains", "not_empty", "empty", "gt", "lt"]);
export const conditionsSchema = z.strictObject({
  enabled: z.boolean().optional(),
  logic: z.enum(["AND", "OR"]).optional(),
  action: z.enum(["show", "hide", "require"]).optional(),
  rules: z.array(z.strictObject({ field_key: fieldKeySchema, operator: conditionOperators, value: z.string().max(2000).optional() })).max(30).optional()
}).default({});

// A deliberately small regex language: no groups, alternation, backreferences,
// lookarounds, nested repetitions, or multiple unbounded repetitions.
export function isSafeFieldPattern(pattern: string): boolean {
  if (pattern.length > 128 || !pattern.length) return false;
  let s = pattern.replace(/^\^/, "").replace(/\$$/, "");
  if (!s) return false;
  let repetitions = 0, unbounded = 0;
  while (s.length) {
    const match = /^(?:\[(?:\\[dDwWsS]|[^\]\\\r\n]){1,64}\]|\\[dDwWsS.+*?{}\\-]|[A-Za-z0-9._ \-])([?+*]|\{\d{1,3}(?:,\d{1,3})?\})?/.exec(s);
    if (!match) return false;
    const q = match[1];
    if (q) {
      repetitions++;
      if (q === "*" || q === "+") unbounded++;
      if (q.startsWith("{") && (q.match(/\d+/g) ?? []).some(n => Number(n) > 128)) return false;
    }
    if (repetitions > 4 || unbounded > 1 || (unbounded && repetitions > 2)) return false;
    s = s.slice(match[0].length);
  }
  try { new RegExp(pattern); return true; } catch { return false; }
}

export const fieldValidationSchema = z.strictObject({
  min_length: z.number().int().min(0).max(20000).optional(),
  max_length: z.number().int().min(1).max(20000).optional(),
  min_value: finiteBound.optional(),
  max_value: finiteBound.optional(),
  allowed_chars: z.enum(["any", "alpha", "alphanumeric", "numeric"]).optional(),
  pattern: z.string().max(128).refine(p => !p || isSafeFieldPattern(p), "Unsafe pattern. Use a simple bounded format.").optional(),
  file_types: z.string().max(500).optional(),
  max_file_size_mb: z.number().finite().min(0.1).max(10).optional(),
  custom_error: z.string().max(500).optional()
}).refine(v => (v.min_length === undefined || v.max_length === undefined || v.min_length <= v.max_length) &&
  (v.min_value === undefined || v.max_value === undefined || v.min_value <= v.max_value)).default({});

const cssText = z.string().max(80).regex(/^[#a-zA-Z0-9\s.,%()+\-]*$/).refine(v => !/(?:url|expression|javascript|import)\s*\(/i.test(v));
export const fieldStyleSchema = z.strictObject({
  input_height: cssText.optional(), bg_color: cssText.optional(), text_color: cssText.optional(), border_color: cssText.optional(), border_radius: cssText.optional()
}).default({});
export const formStyleSchema = z.strictObject({
  formWidth: cssText.optional(), backgroundColor: cssText.optional(), padding: cssText.optional(), borderColor: cssText.optional(),
  borderWidth: cssText.optional(), borderRadius: cssText.optional(), fontSize: cssText.optional(), fontWeight: cssText.optional(),
  fieldSpacing: cssText.optional(), inputHeight: cssText.optional(), inputBorderColor: cssText.optional(), inputBorderWidth: cssText.optional(),
  inputBorderRadius: cssText.optional(), inputBgColor: cssText.optional(), inputTextColor: cssText.optional(),
  labelPosition: z.enum(["top","left"]).optional(), buttonBg: cssText.optional(), buttonTextColor: cssText.optional(),
  buttonSize: z.enum(["sm","md","lg"]).optional(), buttonAlignment: z.enum(["left","center","right"]).optional(), buttonRadius: cssText.optional()
}).default({});
export function safeFormRedirect(value: unknown): string {
  if (typeof value !== "string" || value.length > 500 || /[\u0000-\u001f\u007f\\]/.test(value)) return "";
  const v = value.trim();
  if (v.startsWith("/") && !v.startsWith("//")) return v;
  if (!v) return "";
  try {
    const url = new URL(v);
    return ["http:","https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}
export const formSettingsSchema = z.strictObject({
  success_message: z.string().max(2000).optional(), redirect_url: z.string().max(500).refine(v => !v || Boolean(safeFormRedirect(v))).optional(),
  submit_text: z.string().max(100).optional(), loading_text: z.string().max(100).optional(),
  duplicate_protection: z.boolean().optional(), honeypot_enabled: z.boolean().optional(), captcha_enabled: z.boolean().optional(),
  expires_at: z.string().max(80).refine(v => !v || Number.isFinite(Date.parse(v))).optional(),
  submission_limit: z.number().int().min(0).max(1_000_000).optional(), ajax_submit: z.boolean().optional(), save_partial: z.boolean().optional()
}).default({});
export const formNotificationsSchema = z.strictObject({
  admin_enabled: z.boolean().optional(), admin_emails: z.string().max(3000).optional(),
  admin_subject: z.string().max(255).optional(), admin_message: z.string().max(20000).optional(),
  user_enabled: z.boolean().optional(), user_delivery_enabled: z.boolean().optional(), user_email_field: z.union([fieldNameSchema,z.literal("")]).optional(),
  user_subject: z.string().max(255).optional(), user_message: z.string().max(20000).optional(), reply_to: z.string().max(500).optional()
}).default({});
export const fieldOptionSchema = z.strictObject({ label: z.string().max(255), value: z.string().max(255), is_default: z.boolean().optional() });

type Field = {
  type: string; label: string; name: string; required?: boolean; default_value?: string;
  validation?: unknown; options?: unknown;
};
type Value = string | boolean | number | string[];
type ValidationResult = { ok: true; value?: Value } | { ok: false; error: string };

export function savedDefault(field: Field): unknown {
  if (field.default_value !== undefined && field.default_value !== "") return field.default_value;
  const options = Array.isArray(field.options) ? field.options.filter(o => o?.is_default && typeof o.value === "string").map(o => o.value) : [];
  return ["checkbox","multiselect"].includes(field.type) ? options : options[0] ?? "";
}

const empty = (value: unknown) => value === undefined || value === null || value === "";
function validateDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T00:00:00Z");
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0,10) === value;
}

/** Type and semantic validation for values defined by the saved form, not the browser. */
export function validateSubmittedValue(field: Field, input: unknown, required: boolean): ValidationResult {
  const parsed = fieldValidationSchema.safeParse(field.validation ?? {});
  // Legacy invalid optional metadata cannot create a regex denial-of-service.
  if (!parsed.success) return { ok: false, error: "This field has invalid validation settings." };
  const v = parsed.data;
  const invalid = (message = formatError): ValidationResult => ({ ok: false, error: v.custom_error || message });
  const label = field.label || field.name || "Field";
  if (field.type === "password") return invalid("Passwords cannot be collected by a public form.");
  if (field.type === "toggle" || field.type === "consent") {
    const valid = [true,false,"true","false","yes","no","1","0",undefined,null,""].includes(input as never);
    if (!valid) return invalid();
    const checked = [true,"true","yes","1"].includes(input as never);
    if (required && !checked) return invalid(label + " is required.");
    return { ok: true, value: checked };
  }
  const multiple = ["checkbox","multiselect","multifile"].includes(field.type);
  if (multiple) {
    if (empty(input)) input = [];
    if (!Array.isArray(input) || input.length > 100 || input.some(x => typeof x !== "string" || x.length > 500) || new Set(input).size !== input.length) return invalid();
    if (required && !input.length) return invalid(label + " is required.");
    if (field.type !== "multifile") {
      const choices = new Set(Array.isArray(field.options) ? field.options.map(o => o?.value) : []);
      if (input.some(x => !choices.has(x))) return invalid("Choose only the available options.");
    }
    return { ok: true, value: input };
  }
  if (empty(input)) return required ? invalid(label + " is required.") : { ok: true, value: "" };
  if (typeof input !== "string" && !(typeof input === "number" && Number.isFinite(input) && ["number","currency","range","rating"].includes(field.type))) return invalid();
  const str = String(input).trim();
  if (!str) return required ? invalid(label + " is required.") : { ok: true, value: "" };
  const max = field.type === "signature" ? 500000 : field.type === "textarea" ? 20000 : 2000;
  if (str.length > max || v.max_length !== undefined && str.length > v.max_length) return invalid(label + " is too long.");
  if (v.min_length !== undefined && str.length < v.min_length) return invalid(label + " is too short.");
  if (["select","radio","yesno"].includes(field.type)) {
    const choices = field.type === "yesno" ? ["yes","no"] : Array.isArray(field.options) ? field.options.map(o => o?.value) : [];
    if (!choices.includes(str)) return invalid("Choose an available option.");
  }
  if (field.type === "email" && (str.length > 254 || !z.email().safeParse(str).success)) return invalid("Enter a valid email address.");
  if (["url","website"].includes(field.type)) {
    try { const u = new URL(str); if (!["http:","https:"].includes(u.protocol) || u.username || u.password || /[\u0000-\u001f\u007f\\]/.test(str)) return invalid("Enter a valid URL."); }
    catch { return invalid("Enter a valid URL."); }
  }
  if (field.type === "phone" && (!/^[+\d\s().-]{6,24}$/.test(str) || (str.match(/\d/g)?.length ?? 0) < 6)) return invalid("Enter a valid phone number.");
  if (["number","currency","range","rating"].includes(field.type)) {
    if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(str)) return invalid("Enter a valid number.");
    const n = Number(str);
    if (!Number.isFinite(n) || Math.abs(n) > numberBound || v.min_value !== undefined && n < v.min_value || v.max_value !== undefined && n > v.max_value) return invalid("Number is outside the allowed range.");
    if (field.type === "rating" && (!Number.isInteger(n) || n < 1 || n > (v.max_value ?? 5))) return invalid("Choose a valid rating.");
  }
  if (field.type === "date" && !validateDate(str)) return invalid("Enter a valid date.");
  if (field.type === "time" && !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(str)) return invalid("Enter a valid time.");
  if (field.type === "datetime" && (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(str) || !validateDate(str.slice(0,10)))) return invalid("Enter a valid date and time.");
  if (field.type === "color" && !/^#[0-9a-f]{6}$/i.test(str)) return invalid("Choose a valid color.");
  if (field.type === "signature" && !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(str)) return invalid("Invalid signature image.");
  if (v.allowed_chars === "alpha" && !/^[\p{L}\s]+$/u.test(str)) return invalid(label + " must contain letters only.");
  if (v.allowed_chars === "alphanumeric" && !/^[\p{L}\p{N}\s]+$/u.test(str)) return invalid(label + " must contain letters and numbers only.");
  if (v.allowed_chars === "numeric" && !/^\d+$/.test(str)) return invalid(label + " must contain digits only.");
  if (v.pattern && (str.length > 512 || !isSafeFieldPattern(v.pattern) || !new RegExp(v.pattern).test(str))) return invalid(label + " does not match the required format.");
  return { ok: true, value: str };
}
