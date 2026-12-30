import { z } from "zod";
import { resolveSiteLogo } from "../site-config.js";

const siteOrigin = (value: string) => {
  try {
    const u = new URL(value);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.origin : "";
  } catch { return ""; }
};
export const formEmailTemplateSchema = z.object({
  header: z.string().trim().max(120).default("New form submission"),
  intro: z.string().trim().max(1000).default("A new submission has arrived. The details are below."),
  footer: z.string().trim().max(1000).default("This is an automated form notification. Please review the submission in your admin dashboard."),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#2d2be8"),
  showLogo: z.boolean().default(true),
  publicSiteUrl: z.string().trim().max(300).refine(v => !v || !!siteOrigin(v), "Enter a valid public website URL.").default("")
});
export type FormEmailTemplate = z.infer<typeof formEmailTemplateSchema>;
export const DEFAULT_FORM_EMAIL_TEMPLATE = formEmailTemplateSchema.parse({});
export const formEmailTemplateKey = "form_email_template";
export type EmailBrand = { siteName: string; logo?: string; siteUrl: string };
export type EmailFormField = { name: string; label: string; type: string; visible?: boolean; options?: unknown };
type EmailAttachment = { field_name: string; file_name: string };
const omit = new Set(["hidden","password","html","heading","paragraph","divider","pagebreak","recaptcha"]);
const privateMedia = new Set(["image","signature","file","multifile"]);
const html = (v: string) => v.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
const lines = (v: string) => html(v).replace(/\r?\n/g,"<br>");
const clip = (v: string, n: number) => v.length > n ? v.slice(0, Math.max(0,n-1)) + "…" : v;
export function emailSafeFormData(fields: EmailFormField[], data: Record<string, unknown>) {
  return Object.fromEntries(fields.filter(f => f.visible !== false && !omit.has(f.type) && !privateMedia.has(f.type) && Object.hasOwn(data,f.name))
    .map(f => [f.name, data[f.name]]));
}
function displayValue(field: EmailFormField, value: unknown) {
  const opts = Array.isArray(field.options) ? field.options : [];
  const display = (v: unknown): string => {
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (v === null || v === undefined || v === "") return "—";
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    const choice = opts.find(o => o && typeof o === "object" && "value" in o && String(o.value) === s);
    return String(choice && "label" in choice ? choice.label : s);
  };
  return Array.isArray(value) ? value.map(display).join(", ") || "—" : display(value);
}
export function renderFormEmail(input: {
  template: FormEmailTemplate; brand: EmailBrand; formName: string;
  fields: EmailFormField[]; data: Record<string, unknown>; attachments?: EmailAttachment[];
  submissionId: number | string; submittedAt: string; customMessage?: string;
}) {
  const { brand, formName, fields, data, attachments = [], submissionId, submittedAt } = input;
  const t = formEmailTemplateSchema.safeParse(input.template);
  const template = t.success ? t.data : DEFAULT_FORM_EMAIL_TEMPLATE;
  const origin = siteOrigin(template.publicSiteUrl || brand.siteUrl);
  const logo = template.showLogo ? resolveSiteLogo(undefined,brand.logo) : undefined;
  let logoUrl = "";
  if (logo && origin) {
    try { const u = new URL(logo,origin); if (["http:","https:"].includes(u.protocol) && !u.username && !u.password) logoUrl=u.href; } catch {}
  }
  const title = clip(formName,255);
  const site = clip(brand.siteName || "ContentFlow",255);
  const header = template.header || "New form submission";
  const body = clip(input.customMessage || "",2000);
  let budget = 21000;
  const rows = fields.filter(f => f.visible !== false && !omit.has(f.type) && (Object.hasOwn(data,f.name) || attachments.some(a=>a.field_name===f.name))).map(f => {
    let value: string;
    if (privateMedia.has(f.type)) {
      const names = attachments.filter(a=>a.field_name===f.name).map(a=>a.file_name);
      value = names.length ? names.join(", ") + " (view in CMS)" : data[f.name] ? "Provided (view in CMS)" : "—";
    } else value = displayValue(f,data[f.name]);
    value = clip(value, Math.max(1,Math.min(3000,budget)));
    budget = Math.max(0,budget-value.length);
    return { label: clip(f.label || f.name,120), value: budget === 0 && value === "…" ? "View full value in CMS" : value };
  });
  const meta = "Submission #" + submissionId + " · " + submittedAt;
  const plain = [site, header, title, meta, template.intro, body, "Submission details", ...rows.map(r => r.label + ": " + r.value), template.footer].filter(Boolean).join("\n\n");
  const table = rows.length ? rows.map(r => '<tr><td style="padding:13px 16px;border-bottom:1px solid #e5e7eb;font-size:13px;font-weight:700;color:#475569;vertical-align:top;width:34%;word-break:break-word;">'+html(r.label)+'</td><td style="padding:13px 16px;border-bottom:1px solid #e5e7eb;vertical-align:top;font-size:14px;line-height:1.6;color:#0f172a;word-break:break-word;overflow-wrap:anywhere;">'+lines(r.value)+'</td></tr>').join("") : '<tr><td style="padding:16px;color:#64748b;">No submitted fields.</td></tr>';
  const cmsOrigin = siteOrigin(brand.siteUrl);
  const link = cmsOrigin ? cmsOrigin + "/admin/forms?view=submissions" : "";
  const text = clip(plain,32000);
  const markup = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+html(header)+'</title></head><body style="margin:0;padding:0;background:#f1f5f9;color:#0f172a;font-family:Arial,Helvetica,sans-serif;">'
  + '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f1f5f9;"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">'
  + '<tr><td style="padding:27px 28px;border-top:5px solid '+template.accent+';border-bottom:1px solid #e2e8f0;">'
  + (logoUrl ? '<img src="'+html(logoUrl)+'" alt="'+html(site)+'" style="display:block;max-width:190px;max-height:54px;width:auto;height:auto;margin:0 0 12px;" />' : '')
  + '<div style="font-size:13px;font-weight:700;color:#475569;">'+html(site)+'</div></td></tr>'
  + '<tr><td style="padding:28px;"><div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;font-weight:700;color:#475569;">'+html(header)+'</div><h1 style="font-size:26px;line-height:1.3;font-weight:700;margin:10px 0;color:#0f172a;">'+html(title)+'</h1><p style="font-size:12px;line-height:1.5;color:#64748b;margin:0 0 20px;">'+html(meta)+'</p>'
  + (template.intro ? '<p style="font-size:15px;line-height:1.7;margin:0 0 16px;">'+lines(template.intro)+'</p>' : '')
  + (body ? '<p style="font-size:14px;line-height:1.7;padding:14px;background:#f8fafc;border-left:3px solid '+template.accent+';">'+lines(body)+'</p>' : '')
  + '<h2 style="font-size:16px;margin:24px 0 12px;">Submission details</h2><table width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e2e8f0;border-radius:8px;table-layout:fixed;background:#ffffff;">'+table+'</table>'
  + (link ? '<p style="margin:24px 0 0;"><a href="'+html(link)+'" style="display:inline-block;background:'+template.accent+';color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 19px;border-radius:6px;">View in CMS</a></p>' : '')+'</td></tr>'
  + '<tr><td style="padding:21px 28px;border-top:1px solid #e2e8f0;background:#f8fafc;color:#64748b;font-size:12px;line-height:1.7;">'+lines(template.footer)+'<br><span style="font-weight:700;">'+html(site)+'</span></td></tr></table></td></tr></table></body></html>';
  return { text, html: markup, rows };
}
