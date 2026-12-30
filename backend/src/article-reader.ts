import { z } from "zod";

export const readerSpeeds = [0.75, 1, 1.25, 1.5, 2] as const;
export const readerSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  position: z.enum(["below_title", "before_content", "after_introduction"]),
  speed: z.literal(readerSpeeds),
  voice: z.enum(["system", "article_language"]),
  showSpeed: z.boolean(),
  showVoice: z.boolean(),
  stopOnArticleChange: z.boolean()
});

export type ArticleReaderSettings = z.infer<typeof readerSettingsSchema>;

export const defaultReaderSettings: ArticleReaderSettings = {
  enabled: false,
  position: "below_title",
  speed: 1,
  voice: "article_language",
  showSpeed: true,
  showVoice: true,
  stopOnArticleChange: true
};

export function readReaderSettings(value: unknown): ArticleReaderSettings {
  const parsed = readerSettingsSchema.safeParse(value);
  return parsed.success ? parsed.data : defaultReaderSettings;
}
