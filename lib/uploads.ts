"use client";

import { adminFetch } from "./admin-api";

type UploadMetadata = { field_name: string; file_name: string; mime_type: string; file_size: number; file_url: string; upload_ticket?: string };

function dataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

export async function uploadAdminMedia<T>(file: File, fields: { folder: string; alt_text?: string; title?: string; caption?: string; description?: string; width?: number; height?: number; replace_id?: number }) {
  const endpoint = "/api/admin/media/db-upload";
  const types: Record<string, string> = { png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",avif:"image/avif",ico: "image/x-icon", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", aac: "audio/aac" };
  const fallback = types[file.name.split(".").at(-1)?.toLowerCase() ?? ""];
  const mime = file.type && file.type !== "application/octet-stream" ? file.type : fallback;
  if (!mime || !file.size || file.size > 10 * 1024 * 1024) throw new Error("Choose a supported file up to 10 MB.");
  const { id } = await adminFetch<{ id: string }>(endpoint + "/start", {
    method: "POST", body: JSON.stringify({ ...fields, filename: file.name.slice(0, 200), mime, size: file.size })
  });
  const chunkSize = 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const encoded = await dataUrl(file.slice(offset, offset + chunkSize, mime) as File);
    const result = await adminFetch<{ received: number; media?: T }>(endpoint + "/" + id, {
      method: "PATCH", body: JSON.stringify({ offset, data: encoded.split(",")[1] })
    });
    if (result.media) return { media: result.media };
  }
  throw new Error("Upload could not be confirmed. Please retry.");
}

async function formUploadRequest<T>(endpoint: string, data: object, method: "POST" | "PATCH" = "POST"): Promise<T> {
  const response = await fetch(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error || "File upload failed.");
  return result;
}

export async function uploadFormAttachment(file: File, origin: string, slug: string, fieldName: string, limitMb: number): Promise<UploadMetadata> {
  const endpoint = origin + "/api/forms/" + encodeURIComponent(slug) + "/upload";
  const ext = file.name.split(".").at(-1)?.toLowerCase() ?? "";
  const fallback: Record<string,string> = {png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",avif:"image/avif",ico:"image/x-icon",pdf:"application/pdf",txt:"text/plain",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"};
  const mime = file.type && file.type !== "application/octet-stream" ? file.type : fallback[ext];
  if (!mime || file.size < 1 || file.size > Math.min(10,limitMb)*1024*1024) throw new Error("Choose a supported file within the field size limit.");
  const {id}=await formUploadRequest<{id:string}>(endpoint+"/start",{filename:file.name.slice(0,200),content_type:mime,file_size:file.size,field_name:fieldName});
  const chunkSize=1024*1024;
  for(let offset=0;offset<file.size;offset+=chunkSize){
    const encoded=await dataUrl(file.slice(offset,offset+chunkSize,mime) as File);
    const result=await formUploadRequest<{received:number;upload?:Omit<UploadMetadata,"field_name">}>(endpoint+"/"+id,{offset,data:encoded.split(",")[1]},"PATCH");
    if(result.upload)return {...result.upload,field_name:fieldName};
  }
  throw new Error("Secure attachment upload could not be confirmed.");
}
