import { z } from "zod";

export const recaptchaAction = z.enum(["contact", "comment", "newsletter", "login", "signup"]);
export type RecaptchaAction = z.infer<typeof recaptchaAction>;
export const recaptchaVersion = z.enum(["enterprise", "v2_checkbox", "v2_invisible", "v3"]);
export type RecaptchaVersion = z.infer<typeof recaptchaVersion>;
export const recaptchaVersionLabels: Record<RecaptchaVersion, string> = {
  v2_checkbox: "v2 Checkbox",
  v2_invisible: "v2 Invisible",
  v3: "v3 Score-Based",
  enterprise: "Enterprise Score-Based"
};

const siteKey = z.string().regex(/^[A-Za-z0-9_-]{25,128}$/);
const forms = z.array(recaptchaAction).max(recaptchaAction.options.length).refine((items) => new Set(items).size === items.length);
const configuration = z.object({
  enabled: z.boolean(),
  siteKey: z.union([siteKey, z.literal("")]),
  version: recaptchaVersion.default("enterprise"),
  failureAction: z.enum(["retry", "reject"]).default("retry"),
  developmentOnly: z.boolean().default(false),
  minimumScore: z.number().min(0.1).max(1).default(0.5),
  forms
});
const configured = (settings: z.infer<typeof configuration>) => !settings.enabled || (Boolean(settings.siteKey) && settings.forms.length > 0);
export const recaptchaSettings = configuration.strict().refine(configured);
export const recaptchaUpdate = configuration.extend({ secret: z.string().trim().regex(/^[A-Za-z0-9_-]{20,160}$/).optional() }).strict().refine(configured);
export type RecaptchaSettings = z.infer<typeof recaptchaSettings>;

export const recaptchaSiteConfig = z.object({ siteKey, forms, available: z.boolean(), version: recaptchaVersion.default("enterprise") }).nullable();
export type RecaptchaSiteConfig = z.infer<typeof recaptchaSiteConfig>;
export function connectedRecaptchaVersion(config: RecaptchaSiteConfig): RecaptchaVersion | undefined {
  return config?.available ? config.version : undefined;
}
