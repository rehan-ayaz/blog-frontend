import { z } from "zod";

export const uploadRequest = z.object({
  filename: z.string().min(1).max(200),
  content_type: z.string().min(1).max(100),
  file_size: z.number().int().positive()
});
export const uploadTicket = z.string().min(1).max(2000);
export const fileLimit = 10 * 1024 * 1024;
export const mediaTypes = new Map([
  ["image/png", "png"], ["image/jpeg", "jpg"], ["image/jpg", "jpg"], ["image/webp", "webp"], ["image/avif", "avif"],
  ["image/gif", "gif"], ["image/svg+xml", "svg"], ["video/mp4", "mp4"], ["video/webm", "webm"],
  ["audio/mpeg", "mp3"], ["audio/mp4", "m4a"], ["audio/wav", "wav"], ["audio/x-wav", "wav"],
  ["audio/ogg", "ogg"], ["audio/webm", "webm"], ["audio/flac", "flac"], ["audio/aac", "aac"],
  ["application/pdf", "pdf"], ["text/plain", "txt"], ["application/msword", "doc"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"]
]);
