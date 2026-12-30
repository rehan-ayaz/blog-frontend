import sanitizeHtml from "sanitize-html";
import { RICH_CONTENT_SANITIZE_OPTIONS } from "@/backend/src/utils/sanitize";

export function sanitizeRichContent(dirty: string): string {
  return sanitizeHtml(dirty || "", RICH_CONTENT_SANITIZE_OPTIONS);
}
