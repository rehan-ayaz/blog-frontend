import { z } from "zod";

export const contactFormSettingKey = "contact_form_id";
export const legacyContactFormSlug = "contact-inquiry";
export const contactFormIdSchema = z.number().int().min(1).max(2_147_483_647).nullable();
export type ContactFormSelection = number | null | undefined;

export function readContactFormSelection(value: unknown): ContactFormSelection {
  if (value === undefined) return undefined;
  const result = contactFormIdSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function contactFormLookup(selection: ContactFormSelection): { id: number } | { slug: string } | null {
  if (selection === undefined) return { slug: legacyContactFormSlug };
  return selection === null ? null : { id: selection };
}

export function isContactProtected(form: { id: number; slug: string }, selection: ContactFormSelection): boolean {
  return form.slug === legacyContactFormSlug || selection === form.id;
}