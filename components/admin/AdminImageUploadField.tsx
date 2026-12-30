"use client";

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { adminFetch } from "@/lib/admin-api";
import { uploadAdminMedia } from "@/lib/uploads";
import { isDatabaseMediaUrl } from "@/lib/database-media-url";

interface MediaLibraryItem {
  id: number;
  name: string;
  url: string;
  alt_text?: string;
  title?: string;
  folder?: string;
  cloudinary_url?: string | null;
  cloudinary_verified_at?: string | null;
}

export function AdminImageUploadField({
  id,
  label,
  value,
  onChange,
  onAltTextChange,
  folder = "Uploads",
  placeholder = "/images/posts/featured-lg.jpg",
  previewMode = "cover",
  required = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (nextUrl: string) => void;
  onAltTextChange?: (url: string, alt: string) => void;
  folder?: string;
  placeholder?: string;
  previewMode?: "cover" | "contain";
  required?: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onAltRef = useRef(onAltTextChange);
  useEffect(() => { onAltRef.current = onAltTextChange; }, [onAltTextChange]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [urlOpen, setUrlOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<MediaLibraryItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [librarySearch, setLibrarySearch] = useState("");
  const matchingItems = libraryItems.filter(item => [item.name,item.title,item.alt_text,item.folder].some(text => (text ?? "").toLowerCase().includes(librarySearch.trim().toLowerCase())));
  const [imgBroken, setImgBroken] = useState(false);

  // Alt text state
  const [altOpen, setAltOpen] = useState(false);
  const [altValue, setAltValue] = useState("");
  const [altMediaId, setAltMediaId] = useState<number | null>(null);
  const [altSaving, setAltSaving] = useState(false);
  const [altSavedNotice, setAltSavedNotice] = useState(false);

  // Library card inline alt edit state
  const [editingLibId, setEditingLibId] = useState<number | null>(null);
  const [editingLibAlt, setEditingLibAlt] = useState("");
  const [savingLibAlt, setSavingLibAlt] = useState(false);

  useEffect(() => {
    setAltSavedNotice(false);
    if (!value) {
      setAltMediaId(null);
      setAltValue("");
      onAltRef.current?.("", "");
      return;
    }
    let active = true;
    void adminFetch<{ items: MediaLibraryItem[] }>("/api/admin/media?type=image")
      .then((res) => {
        if (!active) return;
        const found = (res.items ?? []).find((item) => item.url === value);
        if (found) {
          setAltMediaId(found.id);
          setAltValue(found.alt_text ?? "");
          onAltRef.current?.(value, found.alt_text ?? "");
        } else {
          setAltMediaId(null);
          setAltValue("");
          onAltRef.current?.(value, "");
        }
      })
      .catch(() => {
        if (active) setAltMediaId(null);
      });
    return () => {
      active = false;
    };
  }, [value]);

  async function handleSaveAltText() {
    if (!value.trim()) return;
    setAltSaving(true);
    setUploadError("");
    setAltSavedNotice(false);
    try {
      if (altMediaId) {
        const res = await adminFetch<{ media: MediaLibraryItem }>(`/api/admin/media/${altMediaId}`, {
          method: "PATCH",
          body: JSON.stringify({ alt_text: altValue.trim() }),
        });
        setAltValue(res.media.alt_text ?? altValue.trim());
        onAltRef.current?.(value, res.media.alt_text ?? altValue.trim());
      } else {
        const fileName = value.split("/").pop()?.split("?")[0] || "image";
        const res = await adminFetch<{ media: MediaLibraryItem }>("/api/admin/media", {
          method: "POST",
          body: JSON.stringify({
            name: fileName,
            type: "image",
            folder,
            url: value.trim(),
            alt_text: altValue.trim(),
          }),
        });
        setAltMediaId(res.media.id);
        onAltRef.current?.(value, res.media.alt_text ?? altValue.trim());
      }
      setAltSavedNotice(true);
      setAltOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not save alt text.");
    } finally {
      setAltSaving(false);
    }
  }

  async function handleSaveLibraryAlt(item: MediaLibraryItem) {
    setSavingLibAlt(true);
    try {
      const res = await adminFetch<{ media: MediaLibraryItem }>(`/api/admin/media/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ alt_text: editingLibAlt.trim() }),
      });
      setLibraryItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, alt_text: res.media.alt_text } : m))
      );
      if (value === item.url) {
        setAltValue(res.media.alt_text ?? "");
        onAltRef.current?.(value, res.media.alt_text ?? "");
      }
      setEditingLibId(null);
    } finally {
      setSavingLibAlt(false);
    }
  }

  async function uploadFile(file: File) {
    if (!/\.(png|jpe?g|webp|avif|gif|ico)$/i.test(file.name) || (file.type && file.type !== "application/octet-stream" && !/^image\/(png|jpe?g|webp|avif|gif|x-icon|vnd.microsoft.icon)$/i.test(file.type))) {
      setUploadError("Please select a supported raster image (PNG, JPG, WebP, AVIF, GIF, ICO).");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError("Image must be 5 MB or smaller.");
      return;
    }
    setUploading(true);
    setUploadError("");
    try {
      const res = await uploadAdminMedia<MediaLibraryItem>(file, { folder, alt_text: file.name.replace(/\.[^.]+$/, "") });
      setImgBroken(false);
      setAltMediaId(res.media.id);
      setAltValue(res.media.alt_text ?? "");
      onChange(res.media.url);
      onAltRef.current?.(res.media.url,res.media.alt_text ?? "");
      setLibraryItems(prev => [res.media,...prev.filter(item=>item.id!==res.media.id)]);
      setLibraryOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void uploadFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void uploadFile(file);
  }

  async function openLibrary() {
    setLibraryOpen(true);
    setLibrarySearch("");
    setLibraryLoading(true);
    setEditingLibId(null);
    try {
      const res = await adminFetch<{ items: MediaLibraryItem[] }>("/api/admin/media?type=image");
      setLibraryItems(res.items ?? []);
    } catch {
      setLibraryItems([]);
    } finally {
      setLibraryLoading(false);
    }
  }

  return (
    <div className="cf-field cf-image-uploader">
      <div className="cf-image-uploader-head">
        <label htmlFor={id}>{label}</label>
        <div className="cf-image-uploader-tabs">
          {value && (
            <button
              type="button"
              className="cf-button cf-button-small"
              title={altValue ? `Alt: ${altValue}` : "Add or edit alt text"}
              aria-expanded={altOpen}
              onClick={() => {
                setAltSavedNotice(false);
                setAltOpen((prev) => !prev);
              }}
            >
              <AdminOutlineIcon name="edit" size={13} /> Alt
            </button>
          )}
          <button
            type="button"
            className="cf-button cf-button-small"
            onClick={() => void openLibrary()}
          >
            <AdminOutlineIcon name="media" size={14} /> Library
          </button>
          <button
            type="button"
            className="cf-button cf-button-small"
            aria-expanded={urlOpen}
            onClick={() => setUrlOpen((prev) => !prev)}
          >
            URL
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/x-icon,image/vnd.microsoft.icon,.ico"
        className="cf-visually-hidden"
        onChange={handleFileChange}
      />

      <div
        className={`cf-image-dropzone ${previewMode === "contain" ? "cf-image-dropzone-contain" : ""}`}
        data-dragging={dragging}
        data-has-image={Boolean(value && !imgBroken)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        {value && !imgBroken ? (
          <div className="cf-image-preview-wrap">
            <img
              src={value}
              alt={altValue || label}
              className="cf-image-preview-img"
              onError={event => {
                const img=event.currentTarget;
                if(isDatabaseMediaUrl(value)&&!img.src.includes("local=1")) img.src=value+(value.includes("?")?"&":"?")+"local=1";
                else setImgBroken(true);
              }}
            />
            <button
              type="button"
              className="cf-image-remove-icon"
              title="Remove image"
              aria-label="Remove image"
              onClick={() => {
                setImgBroken(false);
                setAltOpen(false);
                onChange("");
              }}
            >
              <AdminOutlineIcon name="close" size={14} />
            </button>
            <div className="cf-image-preview-overlay">
              <button
                type="button"
                className="cf-button cf-button-small cf-button-primary"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <AdminOutlineIcon name={uploading ? "refresh" : "plus"} size={14} className={uploading ? "cf-spinning" : undefined} />
                {uploading ? "Uploading…" : "Replace"}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="cf-image-empty-trigger"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <span className="cf-panel-icon">
              <AdminOutlineIcon name={uploading ? "refresh" : "media"} size={20} className={uploading ? "cf-spinning" : undefined} />
            </span>
            <strong>{uploading ? "Uploading image…" : "Click or drag image to upload"}</strong>
            <span>PNG, JPG, WebP, AVIF, GIF or ICO (max 5 MB)</span>
          </button>
        )}
      </div>

      {altOpen && value && (
        <div className="cf-alt-editor">
          <input
            type="text"
            className="cf-input"
            aria-label="Image alt text"
            placeholder="Describe this image (alt text)…"
            value={altValue}
            maxLength={500}
            onChange={(e) => setAltValue(e.target.value)}
          />
          <button
            type="button"
            className="cf-button cf-button-small cf-button-primary"
            disabled={altSaving}
            onClick={() => void handleSaveAltText()}
          >
            {altSaving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
      {altSavedNotice && !altOpen && (
        <span className="cf-muted" style={{ fontSize: "0.75rem" }}>Alt text saved.</span>
      )}

      {urlOpen && (
        <input
          id={id}
          className="cf-input cf-image-url-input"
          inputMode="url"
          placeholder={placeholder}
          value={value}
          required={required}
          onChange={(e) => {
            setImgBroken(false);
            onChange(e.target.value);
          }}
        />
      )}
      {!urlOpen && (
        <input
          id={id}
          type="hidden"
          value={value}
          required={required}
          readOnly
        />
      )}

      {uploadError && <p className="cf-image-error" role="alert">{uploadError}</p>}

      {libraryOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Choose from Media Library">
          <div className="cf-menu-modal cf-media-picker-modal">
            <header className="cf-menu-modal-header">
              <div>
                <h2>Select Image from Media Library</h2>
                <p>Click any image to select, or click the edit icon to update its alt text.</p>
              </div>
              <div className="cf-row-actions">
                <button
                  type="button"
                  className="cf-button cf-button-small cf-button-primary"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <AdminOutlineIcon name="plus" size={14} /> Upload New
                </button>
                <button type="button" className="cf-button cf-button-small" onClick={() => setLibraryOpen(false)}>
                  Close
                </button>
              </div>
            </header>
            <div className="cf-menu-modal-body">
              <div className="cf-field" style={{marginBottom:12}}><label htmlFor={id+"-library-search"}>Search images</label><input id={id+"-library-search"} type="search" className="cf-input" placeholder="Search name, alt text, title or folder" value={librarySearch} onChange={e=>setLibrarySearch(e.target.value)}/></div>
              {libraryLoading ? (
                <p className="cf-muted" style={{ margin: 0 }}>Loading media library…</p>
              ) : matchingItems.length === 0 ? (
                <p className="cf-muted" style={{ margin: 0 }}>{librarySearch.trim()?"No images match your search.":"No uploaded images found yet."}</p>
              ) : (
                <div className="cf-media-picker-grid">
                  {matchingItems.map((item) => (
                    <div key={item.id} className="cf-media-picker-card-wrap">
                      <button
                        type="button"
                        className="cf-media-picker-card"
                        data-selected={value === item.url}
                        onClick={() => {
                          setImgBroken(false);
                          setAltMediaId(item.id);
                          setAltValue(item.alt_text ?? "");
                          onChange(item.url);
                          onAltRef.current?.(item.url,item.alt_text ?? "");
                          setLibraryOpen(false);
                        }}
                      >
                        <div className="cf-media-picker-thumb">
                          <img src={item.url} alt={item.alt_text || item.name} loading="lazy" onError={event=>{if(isDatabaseMediaUrl(item.url)&&!event.currentTarget.src.includes("local=1"))event.currentTarget.src=item.url+(item.url.includes("?")?"&":"?")+"local=1";}} />
                        </div>
                        <span className="cf-media-picker-name">{item.name}</span>
                        <span className="cf-media-picker-alt">{item.alt_text || "No alt text"}</span>
                        {item.cloudinary_verified_at&&<span className="cf-media-picker-alt">Cloudinary</span>}
                      </button>
                      <button
                        type="button"
                        className="cf-media-picker-alt-btn"
                        title="Edit alt text"
                        aria-label={`Edit alt text for ${item.name}`}
                        onClick={() => {
                          setEditingLibId(editingLibId === item.id ? null : item.id);
                          setEditingLibAlt(item.alt_text ?? "");
                        }}
                      >
                        <AdminOutlineIcon name="edit" size={13} />
                      </button>
                      {editingLibId === item.id && (
                        <div className="cf-alt-editor cf-alt-editor-compact">
                          <input
                            type="text"
                            className="cf-input"
                            placeholder="Alt text…"
                            value={editingLibAlt}
                            onChange={(e) => setEditingLibAlt(e.target.value)}
                          />
                          <button
                            type="button"
                            className="cf-button cf-button-small cf-button-primary"
                            disabled={savingLibAlt}
                            onClick={() => void handleSaveLibraryAlt(item)}
                          >
                            {savingLibAlt ? "…" : "Save"}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
