"use client";

import { escapeHtml, safeMediaUrl } from "@/lib/safe-markup";

import { AdminMonacoEditor } from "@/components/admin/AdminMonacoEditor";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { adminFetch } from "@/lib/admin-api";
import { uploadAdminMedia } from "@/lib/uploads";
import { sanitizeRichContent } from "@/lib/sanitize-content";
import { formatEditorClipboard } from "@/lib/editor-clipboard";

interface MediaItem {
  id: number;
  name: string;
  url: string;
  alt_text?: string;
}

interface InternalTarget {
  title: string;
  url: string;
  kind: "Post" | "Page";
}

const SPECIAL_CHARS = ["©", "®", "™", "—", "–", "…", "€", "£", "¥", "§", "°", "±", "×", "÷", "→", "←", "★", "✓"];

function formatHtmlPretty(raw: string): string {
  return raw
    .replace(/>\s*</g, ">\n<")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function toEmbedUrl(input: string): { type: "iframe" | "video" | "audio"; src: string } | null {
  const url = input.trim();
  if (!url) return null;
  const yt = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{6,})/);
  if (yt?.[1]) return { type: "iframe", src: `https://www.youtube-nocookie.com/embed/${yt[1]}` };
  const vm = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vm?.[1]) return { type: "iframe", src: `https://player.vimeo.com/video/${vm[1]}` };
  if (/\.(mp3|wav|ogg|m4a)(\?.*)?$/i.test(url)) return { type: "audio", src: url };
  if (/\.(mp4|webm|ogv)(\?.*)?$/i.test(url)) return { type: "video", src: url };
  return null;
}

export function AdminRichEditor({
  id = "rich-editor",
  value,
  onChange,
  draftKey,
  onSaveShortcut,
  minHeight = 360,
  allowImageReplacement = false,
}: {
  id?: string;
  value: string;
  onChange: (html: string) => void;
  draftKey?: string;
  onSaveShortcut?: () => void;
  minHeight?: number;
  allowImageReplacement?: boolean;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<"visual" | "html">("visual");
  const [fullscreen, setFullscreen] = useState(false);
  const [cleanPaste, setCleanPaste] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [autoSaveTime, setAutoSaveTime] = useState("");
  const [recoverableDraft, setRecoverableDraft] = useState<string | null>(null);

  // Active states
  const [blockType, setBlockType] = useState("p");
  const [selectedImg, setSelectedImg] = useState<HTMLImageElement | null>(null);
  const [activeCell, setActiveCell] = useState<HTMLTableCellElement | null>(null);

  // Sub-bars & Modals
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");

  const [styleOpen, setStyleOpen] = useState(false);
  const [blkFontSize, setBlkFontSize] = useState("");
  const [blkFontWeight, setBlkFontWeight] = useState("");
  const [blkLineHeight, setBlkLineHeight] = useState("");
  const [blkLetterSpacing, setBlkLetterSpacing] = useState("");
  const [blkTransform, setBlkTransform] = useState("");
  const [blkClass, setBlkClass] = useState("");

  const [charsOpen, setCharsOpen] = useState(false);

  // Link modal
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkText, setLinkText] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  const [linkNewTab, setLinkNewTab] = useState(false);
  const [linkSearch, setLinkSearch] = useState("");
  const [internalTargets, setInternalTargets] = useState<InternalTarget[]>([]);

  // Media / Gallery modal
  const [mediaMode, setMediaMode] = useState<"insert" | "replace" | null>(null);
  const replacingImage = mediaMode === "replace";
  const [mediaTab, setMediaTab] = useState<"single" | "gallery">("single");
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [gallerySelected, setGallerySelected] = useState<MediaItem[]>([]);
  const [galleryCols, setGalleryCols] = useState<2 | 3 | 4>(3);

  // Image settings modal (when editing selected image)
  const [imgEditOpen, setImgEditOpen] = useState(false);
  const [replacementImage, setReplacementImage] = useState<MediaItem | null>(null);
  const [imgWidth, setImgWidth] = useState("");
  const [imgHeight, setImgHeight] = useState("");
  const [imgLockRatio, setImgLockRatio] = useState(true);
  const [imgAlign, setImgAlign] = useState<"none" | "left" | "center" | "right">("none");
  const [imgAlt, setImgAlt] = useState("");
  const [imgTitle, setImgTitle] = useState("");
  const [imgCaption, setImgCaption] = useState("");
  const [imgRadius, setImgRadius] = useState("");
  const [imgClass, setImgClass] = useState("");

  // Video / Audio / Embed modal
  const [embedOpen, setEmbedOpen] = useState(false);
  const [embedInput, setEmbedInput] = useState("");
  const [embedHtml, setEmbedHtml] = useState("");

  // Table insert modal
  const [tableOpen, setTableOpen] = useState(false);
  const [tblRows, setTblRows] = useState(3);
  const [tblCols, setTblCols] = useState(3);
  const [tblHeader, setTblHeader] = useState(true);

  // Preview modal
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");

  // Sync external value into contentEditable when not focused or mode switches
  useEffect(() => {
    if (mode === "visual" && editorRef.current && editorRef.current.innerHTML !== value) {
      editorRef.current.innerHTML = value || "<p></p>";
    }
  }, [value, mode]);

  // Check recoverable draft on mount
  useEffect(() => {
    if (!draftKey) return;
    try {
      const saved = localStorage.getItem(`cf_editor_draft_${draftKey}`);
      if (saved && saved !== value && saved.trim().length > 10) {
        setRecoverableDraft(saved);
      }
    } catch {
      // Draft recovery is optional.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  // Auto-save to localStorage
  useEffect(() => {
    if (!draftKey || !dirty) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(`cf_editor_draft_${draftKey}`, value);
        setAutoSaveTime(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
      } catch {
        // Continue editing if local draft storage is unavailable.
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [draftKey, dirty, value]);

  // Unsaved changes warning
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const emitVisualChange = useCallback(() => {
    if (!editorRef.current) return;
    setDirty(true);
    onChange(editorRef.current.innerHTML);
  }, [onChange]);

  function saveSelection() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  }

  function restoreSelection() {
    if (!savedRangeRef.current) return;
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
  }

  function exec(command: string, val?: string) {
    if (mode !== "visual") return;
    editorRef.current?.focus();
    restoreSelection();
    document.execCommand(command, false, val);
    saveSelection();
    emitVisualChange();
  }

  function insertHtmlAtCursor(html: string) {
    if (mode === "html") {
      setDirty(true);
      onChange(`${value}\n${html}`);
      return;
    }
    editorRef.current?.focus();
    restoreSelection();
    document.execCommand("insertHTML", false, html);
    saveSelection();
    emitVisualChange();
  }

  function handleSelectionInspect() {
    saveSelection();
    const sel = window.getSelection();
    const node = sel?.anchorNode;
    const el = node instanceof HTMLElement ? node : node?.parentElement;
    if (!el || !editorRef.current?.contains(el)) return;

    const block = el.closest("h1,h2,h3,h4,h5,h6,p,blockquote,pre") as HTMLElement | null;
    if (block) setBlockType(block.tagName.toLowerCase());

    const cell = el.closest("td,th") as HTMLTableCellElement | null;
    setActiveCell(cell && editorRef.current.contains(cell) ? cell : null);
  }

  function applyBlockTypography() {
    editorRef.current?.focus();
    restoreSelection();
    const sel = window.getSelection();
    const node = sel?.anchorNode;
    const el = (node instanceof HTMLElement ? node : node?.parentElement)?.closest("h1,h2,h3,h4,h5,h6,p,blockquote,div") as HTMLElement | null;
    if (el && editorRef.current?.contains(el)) {
      if (blkFontSize) el.style.fontSize = blkFontSize;
      if (blkFontWeight) el.style.fontWeight = blkFontWeight;
      if (blkLineHeight) el.style.lineHeight = blkLineHeight;
      if (blkLetterSpacing) el.style.letterSpacing = blkLetterSpacing;
      if (blkTransform) el.style.textTransform = blkTransform;
      if (blkClass.trim()) el.className = blkClass.trim();
      emitVisualChange();
    }
    setStyleOpen(false);
  }

  async function openLinkModal() {
    saveSelection();
    const sel = window.getSelection();
    setLinkText(sel?.toString() || "");
    setLinkUrl("");
    setLinkTitle("");
    setLinkNewTab(false);
    setLinkOpen(true);

    try {
      const [postsRes, pagesRes] = await Promise.all([
        adminFetch<{ items: Array<{ title: string; slug: string }> }>("/api/admin/posts?status=published&limit=20"),
        adminFetch<{ items: Array<{ title: string; slug: string }> }>("/api/admin/pages"),
      ]);
      setInternalTargets([
        ...(postsRes.items ?? []).map((p) => ({ title: p.title, url: `/blog/${p.slug}`, kind: "Post" as const })),
        ...(pagesRes.items ?? []).map((pg) => ({ title: pg.title, url: `/${pg.slug}`, kind: "Page" as const })),
      ]);
    } catch {
      setInternalTargets([]);
    }
  }

  function applyLink() {
    const cleanUrl = linkUrl.trim();
    if (!cleanUrl) return;
    if (!/^(https?:\/\/|\/|mailto:|tel:|#)/i.test(cleanUrl)) return;
    const safeTitle = linkTitle ? ` title="${linkTitle.replace(/"/g, "&quot;")}"` : "";
    const targetAttr = linkNewTab ? ` target="_blank" rel="noopener noreferrer"` : "";
    const label = (linkText.trim() || cleanUrl).replace(/</g, "&lt;");
    insertHtmlAtCursor(`<a href="${cleanUrl.replace(/"/g, "&quot;")}"${safeTitle}${targetAttr}>${label}</a>`);
    setLinkOpen(false);
  }

  async function openMediaModal(mode: "insert" | "replace") {
    if (mode === "insert") {
      saveSelection();
      setGallerySelected([]);
    }
    setMediaMode(mode);
    try {
      const res = await adminFetch<{ items: MediaItem[] }>("/api/admin/media?type=image");
      setMediaItems(res.items ?? []);
    } catch {
      setMediaItems([]);
    }
  }

  async function handleMediaUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setMediaUploading(true);
    try {
      const uploaded: MediaItem[] = [];
      for (const file of Array.from(files)) {
        const res = await uploadAdminMedia<MediaItem>(file, { folder: "Editor", alt_text: file.name.replace(/\.[^.]+$/, "") });
        uploaded.push(res.media);
      }
      setMediaItems((prev) => [...uploaded, ...prev]);
      if (mediaTab === "single" && uploaded[0]) {
        insertSingleImage(uploaded[0]);
        setMediaMode(null);
      }
    } finally {
      setMediaUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function insertSingleImage(item: MediaItem) {
    const alt = escapeHtml(item.alt_text || item.name);
    insertHtmlAtCursor(`<figure><img src="${safeMediaUrl(item.url)}" alt="${alt}" style="max-width:100%;height:auto;border-radius:8px;" /></figure>`);
  }

  function insertGallery() {
    if (gallerySelected.length === 0) return;
    const figs = gallerySelected
      .map((item) => `<figure><img src="${safeMediaUrl(item.url)}" alt="${escapeHtml(item.alt_text || item.name)}" /><figcaption>${escapeHtml(item.name)}</figcaption></figure>`)
      .join("");
    insertHtmlAtCursor(`<div class="cf-content-gallery" style="grid-template-columns:repeat(${galleryCols}, minmax(0, 1fr));">${figs}</div><p></p>`);
    setMediaMode(null);
  }

  function openImageSettings(img: HTMLImageElement) {
    setSelectedImg(img);
    setReplacementImage(null);
    setImgWidth(img.style.width || (img.width ? `${img.width}px` : ""));
    setImgHeight(img.style.height && img.style.height !== "auto" ? img.style.height : "");
    setImgAlt(img.alt || "");
    setImgTitle(img.title || "");
    setImgRadius(img.style.borderRadius || "");
    setImgClass(img.className || "");
    const figCap = img.closest("figure")?.querySelector("figcaption");
    setImgCaption(figCap?.textContent || "");
    setImgAlign(
      img.style.marginLeft === "auto" && img.style.marginRight === "auto"
        ? "center"
        : img.style.cssFloat === "left"
          ? "left"
          : img.style.cssFloat === "right"
            ? "right"
            : "none"
    );
    setImgEditOpen(true);
  }

  function saveImageSettings() {
    if (!selectedImg || !editorRef.current?.contains(selectedImg)) return;
    if (replacementImage && replacementImage.url !== selectedImg.getAttribute("src")) {
      selectedImg.removeAttribute("srcset");
      selectedImg.removeAttribute("sizes");
      selectedImg.src = replacementImage.url;
    }
    selectedImg.alt = imgAlt;
    selectedImg.title = imgTitle;
    if (imgWidth) selectedImg.style.width = imgWidth;
    selectedImg.style.height = imgLockRatio ? "auto" : imgHeight || "auto";
    if (imgRadius) selectedImg.style.borderRadius = imgRadius;
    selectedImg.className = imgClass;
    if (imgAlign === "center") {
      selectedImg.style.display = "block";
      selectedImg.style.marginLeft = "auto";
      selectedImg.style.marginRight = "auto";
      selectedImg.style.cssFloat = "";
    } else if (imgAlign === "left") {
      selectedImg.style.cssFloat = "left";
      selectedImg.style.marginRight = "16px";
    } else if (imgAlign === "right") {
      selectedImg.style.cssFloat = "right";
      selectedImg.style.marginLeft = "16px";
    } else {
      selectedImg.style.cssFloat = "";
      selectedImg.style.marginLeft = "";
      selectedImg.style.marginRight = "";
    }
    const fig = selectedImg.closest("figure");
    if (fig) {
      let cap = fig.querySelector("figcaption");
      if (imgCaption.trim()) {
        if (!cap) {
          cap = document.createElement("figcaption");
          fig.appendChild(cap);
        }
        cap.textContent = imgCaption.trim();
      } else if (cap) {
        cap.remove();
      }
    }
    emitVisualChange();
    setImgEditOpen(false);
  }

  function insertTable() {
    const r = Math.min(20, Math.max(1, tblRows));
    const c = Math.min(10, Math.max(1, tblCols));
    let html = `<table>`;
    if (tblHeader) {
      html += `<thead><tr>${Array.from({ length: c }).map((_, i) => `<th>Header ${i + 1}</th>`).join("")}</tr></thead>`;
    }
    html += `<tbody>`;
    for (let i = 0; i < r; i++) {
      html += `<tr>${Array.from({ length: c }).map(() => `<td>Cell</td>`).join("")}</tr>`;
    }
    html += `</tbody></table><p></p>`;
    insertHtmlAtCursor(html);
    setTableOpen(false);
  }

  function mutateTable(action: "rowAbove" | "rowBelow" | "colBefore" | "colAfter" | "delRow" | "delCol" | "mergeRight" | "splitCell" | "delTable") {
    if (!activeCell) return;
    const row = activeCell.parentElement as HTMLTableRowElement | null;
    const table = activeCell.closest("table");
    if (!row || !table) return;
    const colIdx = activeCell.cellIndex;

    if (action === "delTable") {
      table.remove();
      setActiveCell(null);
      emitVisualChange();
      return;
    }
    if (action === "rowAbove" || action === "rowBelow") {
      const newRow = row.cloneNode(true) as HTMLTableRowElement;
      Array.from(newRow.cells).forEach((cell) => (cell.textContent = "Cell"));
      row.parentElement?.insertBefore(newRow, action === "rowAbove" ? row : row.nextSibling);
    } else if (action === "delRow") {
      row.remove();
      setActiveCell(null);
    } else if (action === "colBefore" || action === "colAfter") {
      Array.from(table.rows).forEach((tr) => {
        const tag = tr.parentElement?.tagName === "THEAD" ? "th" : "td";
        const newCell = document.createElement(tag);
        newCell.textContent = tag === "th" ? "Header" : "Cell";
        const ref = tr.cells[colIdx] ?? null;
        tr.insertBefore(newCell, action === "colBefore" ? ref : ref?.nextSibling ?? null);
      });
    } else if (action === "delCol") {
      Array.from(table.rows).forEach((tr) => tr.cells[colIdx]?.remove());
      setActiveCell(null);
    } else if (action === "mergeRight" && activeCell.nextElementSibling) {
      const next = activeCell.nextElementSibling as HTMLTableCellElement;
      activeCell.colSpan = (activeCell.colSpan || 1) + (next.colSpan || 1);
      activeCell.innerHTML += ` ${next.innerHTML}`;
      next.remove();
    } else if (action === "splitCell" && (activeCell.colSpan || 1) > 1) {
      activeCell.colSpan = 1;
      const extra = document.createElement(activeCell.tagName.toLowerCase());
      extra.textContent = "Cell";
      activeCell.after(extra);
    }
    emitVisualChange();
  }

  function insertEmbed() {
    if (embedHtml.trim()) {
      const safe = sanitizeRichContent(embedHtml);
      insertHtmlAtCursor(safe);
      setEmbedOpen(false);
      setEmbedHtml("");
      return;
    }
    const parsed = toEmbedUrl(embedInput);
    if (!parsed) return;
    if (parsed.type === "iframe") {
      insertHtmlAtCursor(`<div class="cf-content-embed"><iframe src="${parsed.src}" allowfullscreen title="Embedded video"></iframe></div><p></p>`);
    } else if (parsed.type === "video") {
      insertHtmlAtCursor(`<div class="cf-content-embed"><video src="${parsed.src}" controls></video></div><p></p>`);
    } else {
      insertHtmlAtCursor(`<p><audio src="${parsed.src}" controls></audio></p>`);
    }
    setEmbedOpen(false);
    setEmbedInput("");
  }

  function handleFindReplace() {
    if (!findText) return;
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const next = value.replace(new RegExp(escaped, "g"), replaceText);
    setDirty(true);
    onChange(next);
  }

  const stats = useMemo(() => {
    const plain = value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const words = plain ? plain.split(/\s+/).length : 0;
    const chars = plain.length;
    const readMin = Math.max(1, Math.ceil(words / 200));
    return { words, chars, readMin };
  }, [value]);

  return (
    <div className={`cf-re-shell ${fullscreen ? "cf-re-fullscreen" : ""}`}>
      {recoverableDraft && (
        <div className="cf-re-recovery">
          <span>An unsaved local draft was found for this editor.</span>
          <div className="cf-row-actions">
            <button
              type="button"
              className="cf-button cf-button-small cf-button-primary"
              onClick={() => {
                onChange(recoverableDraft);
                setRecoverableDraft(null);
                setDirty(true);
              }}
            >
              Restore Draft
            </button>
            <button type="button" className="cf-button cf-button-small" onClick={() => setRecoverableDraft(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Two-Row Organized Toolbar */}
      <div className="cf-re-toolbar" role="toolbar" aria-label="Content formatting toolbar">
        <div className="cf-re-row">
          <div className="cf-re-group">
            <select
              aria-label="Block format"
              className="cf-input cf-re-select"
              value={blockType}
              disabled={mode !== "visual"}
              onChange={(e) => {
                const tag = e.target.value;
                setBlockType(tag);
                if (tag === "code") {
                  insertHtmlAtCursor("<pre><code>// code here</code></pre><p></p>");
                } else {
                  exec("formatBlock", tag);
                }
              }}
            >
              <option value="p">Paragraph</option>
              <option value="h1">Heading 1</option>
              <option value="h2">Heading 2</option>
              <option value="h3">Heading 3</option>
              <option value="h4">Heading 4</option>
              <option value="h5">Heading 5</option>
              <option value="h6">Heading 6</option>
              <option value="blockquote">Blockquote</option>
              <option value="pre">Preformatted</option>
              <option value="code">Code Block</option>
            </select>
          </div>

          <div className="cf-re-group">
            <button type="button" className="cf-re-btn" title="Bold (Ctrl+B)" onClick={() => exec("bold")}><strong>B</strong></button>
            <button type="button" className="cf-re-btn" title="Italic (Ctrl+I)" onClick={() => exec("italic")}><em>I</em></button>
            <button type="button" className="cf-re-btn" title="Underline (Ctrl+U)" onClick={() => exec("underline")}><u>U</u></button>
            <button type="button" className="cf-re-btn" title="Strikethrough" onClick={() => exec("strikeThrough")}><s>S</s></button>
            <button type="button" className="cf-re-btn" title="Superscript" onClick={() => exec("superscript")}>x²</button>
            <button type="button" className="cf-re-btn" title="Subscript" onClick={() => exec("subscript")}>x₂</button>
            <button type="button" className="cf-re-btn" title="Clear Formatting" onClick={() => exec("removeFormat")}>Tx</button>
          </div>

          <div className="cf-re-group">
            <label className="cf-re-color-btn" title="Text Color">
              <span>A</span>
              <input type="color" defaultValue="#141831" onChange={(e) => exec("foreColor", e.target.value)} />
            </label>
            <label className="cf-re-color-btn" title="Highlight Color">
              <span>H</span>
              <input type="color" defaultValue="#fef08a" onChange={(e) => exec("hiliteColor", e.target.value)} />
            </label>
          </div>

          <div className="cf-re-group">
            <button type="button" className="cf-re-btn" title="Align Left" onClick={() => exec("justifyLeft")}>Left</button>
            <button type="button" className="cf-re-btn" title="Align Center" onClick={() => exec("justifyCenter")}>Center</button>
            <button type="button" className="cf-re-btn" title="Align Right" onClick={() => exec("justifyRight")}>Right</button>
            <button type="button" className="cf-re-btn" title="Justify" onClick={() => exec("justifyFull")}>Justify</button>
          </div>

          <div className="cf-re-group">
            <button type="button" className="cf-re-btn" title="Bullet List" onClick={() => exec("insertUnorderedList")}>• List</button>
            <button type="button" className="cf-re-btn" title="Numbered List" onClick={() => exec("insertOrderedList")}>1. List</button>
            <button type="button" className="cf-re-btn" title="Decrease Indent" onClick={() => exec("outdent")}>←</button>
            <button type="button" className="cf-re-btn" title="Increase Indent" onClick={() => exec("indent")}>→</button>
          </div>
        </div>

        <div className="cf-re-row">
          <div className="cf-re-group">
            <button type="button" className="cf-re-btn" onClick={() => { saveSelection(); setStyleOpen((p) => !p); }}>Style</button>
            <button type="button" className="cf-re-btn" title="Insert Link (Ctrl+K)" onClick={() => void openLinkModal()}>Link</button>
            <button type="button" className="cf-re-btn" title="Insert Image or Gallery" onClick={() => void openMediaModal("insert")}>Media</button>
            <button type="button" className="cf-re-btn" title="Insert Video / Audio / Embed" onClick={() => { saveSelection(); setEmbedOpen(true); }}>Embed</button>
            <button type="button" className="cf-re-btn" title="Insert Table" onClick={() => { saveSelection(); setTableOpen(true); }}>Table</button>
          </div>

          <div className="cf-re-group">
            <button type="button" className="cf-re-btn" title="Horizontal Divider" onClick={() => insertHtmlAtCursor("<hr /><p></p>")}>Divider</button>
            <button type="button" className="cf-re-btn" title="Special Characters" onClick={() => { saveSelection(); setCharsOpen((p) => !p); }}>Ω</button>
            <button type="button" className="cf-re-btn" title="Insert Read More" onClick={() => insertHtmlAtCursor('<hr class="cf-read-more-divider" /><p></p>')}>Read More</button>
            <button type="button" className="cf-re-btn" title="Insert Page Break" onClick={() => insertHtmlAtCursor('<hr class="cf-page-break-divider" /><p></p>')}>Page Break</button>
          </div>

          <div className="cf-re-group">
            <button type="button" className="cf-re-btn" title="Undo (Ctrl+Z)" onClick={() => exec("undo")}>Undo</button>
            <button type="button" className="cf-re-btn" title="Redo (Ctrl+Y)" onClick={() => exec("redo")}>Redo</button>
            <button type="button" className="cf-re-btn" data-active={findOpen} onClick={() => setFindOpen((p) => !p)}>Find</button>
            <button type="button" className="cf-re-btn" data-active={cleanPaste} aria-pressed={cleanPaste} title="Paste without formatting" onClick={() => setCleanPaste((p) => !p)}>Clean Paste</button>
          </div>

          <div className="cf-re-group cf-re-mode-actions">
            <button
              type="button"
              className="cf-re-btn"
              data-active={mode === "visual"}
              onClick={() => setMode("visual")}
            >
              Visual
            </button>
            <button
              type="button"
              className="cf-re-btn"
              data-active={mode === "html"}
              onClick={() => {
                if (mode === "visual") onChange(formatHtmlPretty(value));
                setMode("html");
              }}
            >
              HTML
            </button>
            <button type="button" className="cf-re-btn" data-active={fullscreen} onClick={() => setFullscreen((p) => !p)}>
              {fullscreen ? "Exit Full" : "Fullscreen"}
            </button>
            <button type="button" className="cf-re-btn" onClick={() => setPreviewOpen(true)}>Preview</button>
          </div>
        </div>

        {/* Contextual Table Bar */}
        {mode === "visual" && activeCell && (
          <div className="cf-re-context-bar">
            <strong>Table:</strong>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("rowAbove")}>+ Row Above</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("rowBelow")}>+ Row Below</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("colBefore")}>+ Col Before</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("colAfter")}>+ Col After</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("mergeRight")}>Merge Right</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("splitCell")}>Split</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("delRow")}>Del Row</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("delCol")}>Del Col</button>
            <button type="button" className="cf-re-btn" onClick={() => mutateTable("delTable")}>Del Table</button>
          </div>
        )}

        {/* Find & Replace Bar */}
        {findOpen && (
          <div className="cf-re-context-bar">
            <input className="cf-input" style={{ maxWidth: 180 }} placeholder="Find..." value={findText} onChange={(e) => setFindText(e.target.value)} />
            <input className="cf-input" style={{ maxWidth: 180 }} placeholder="Replace with..." value={replaceText} onChange={(e) => setReplaceText(e.target.value)} />
            <button type="button" className="cf-button cf-button-small cf-button-primary" onClick={handleFindReplace}>Replace All</button>
          </div>
        )}

        {/* Special Characters Bar */}
        {charsOpen && (
          <div className="cf-re-context-bar">
            {SPECIAL_CHARS.map((ch) => (
              <button
                key={ch}
                type="button"
                className="cf-re-btn"
                onClick={() => {
                  insertHtmlAtCursor(ch);
                  setCharsOpen(false);
                }}
              >
                {ch}
              </button>
            ))}
          </div>
        )}

        {/* Heading / Paragraph Style Bar */}
        {styleOpen && (
          <div className="cf-re-context-bar">
            <input className="cf-input" style={{ maxWidth: 100 }} placeholder="Size (18px)" value={blkFontSize} onChange={(e) => setBlkFontSize(e.target.value)} />
            <select className="cf-input" style={{ maxWidth: 120 }} value={blkFontWeight} onChange={(e) => setBlkFontWeight(e.target.value)}>
              <option value="">Weight</option>
              <option value="400">Normal</option>
              <option value="600">SemiBold</option>
              <option value="700">Bold</option>
            </select>
            <input className="cf-input" style={{ maxWidth: 110 }} placeholder="Line-H (1.6)" value={blkLineHeight} onChange={(e) => setBlkLineHeight(e.target.value)} />
            <input className="cf-input" style={{ maxWidth: 110 }} placeholder="Track (0.02em)" value={blkLetterSpacing} onChange={(e) => setBlkLetterSpacing(e.target.value)} />
            <select className="cf-input" style={{ maxWidth: 120 }} value={blkTransform} onChange={(e) => setBlkTransform(e.target.value)}>
              <option value="">Transform</option>
              <option value="uppercase">UPPERCASE</option>
              <option value="lowercase">lowercase</option>
              <option value="capitalize">Capitalize</option>
            </select>
            <input className="cf-input" style={{ maxWidth: 120 }} placeholder="CSS class" value={blkClass} onChange={(e) => setBlkClass(e.target.value)} />
            <button type="button" className="cf-button cf-button-small cf-button-primary" onClick={applyBlockTypography}>Apply</button>
          </div>
        )}
      </div>

      <div className="cf-re-editing">
        {mode === "visual" ? (
          <div
            id={id}
            ref={editorRef}
            className="cf-re-canvas"
            contentEditable
            suppressContentEditableWarning
            style={{ minHeight: fullscreen ? 0 : minHeight }}
            onInput={emitVisualChange}
            onKeyUp={handleSelectionInspect}
            onMouseUp={handleSelectionInspect}
            onClick={(e) => {
              const target = e.target as HTMLElement;
              if (target.tagName === "IMG") {
                openImageSettings(target as HTMLImageElement);
              }
            }}
            onPaste={(e) => {
              e.preventDefault();
              const rich = cleanPaste ? "" : e.clipboardData.getData("text/html");
              const html = rich ? formatEditorClipboard(rich).trim() : "";
              const text = html ? "" : e.clipboardData.getData("text/plain");
              if (!html && !text) return;
              document.execCommand(html ? "insertHTML" : "insertText", false, html || text);
              saveSelection();
              emitVisualChange();
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
                e.preventDefault();
                void openLinkModal();
              } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                onSaveShortcut?.();
              }
            }}
          />
        ) : (
          <AdminMonacoEditor id={id} label="HTML source editor" language="html" value={value}
            height={fullscreen ? "max(220px, calc(100dvh - 235px))" : minHeight}
            onChange={(next) => { setDirty(true); onChange(next); }} />
        )}

      </div>
      {/* Footer Status Bar */}
      <div className="cf-re-footer">
        <div className="cf-re-stats">
          <span>{stats.words} words</span>
          <span>·</span>
          <span>{stats.chars} characters</span>
          <span>·</span>
          <span>~{stats.readMin} min read</span>
        </div>
        <div className="cf-muted" style={{ fontSize: 12 }}>
          {autoSaveTime ? `Draft auto-saved at ${autoSaveTime}` : dirty ? "Unsaved changes" : "Synced"}
        </div>
      </div>

      {/* Link Modal */}
      {linkOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Insert Link">
          <div className="cf-menu-modal" style={{ maxWidth: 520 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2>Insert / Edit Link</h2>
                <p>Enter a URL, email/phone link, or pick an internal post/page.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setLinkOpen(false)}>Close</button>
            </header>
            <div className="cf-menu-modal-body cf-stack">
              <div className="cf-field"><label>URL (https://, /, mailto:, tel:)</label><input className="cf-input" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://example.com" /></div>
              <div className="cf-menu-item-form-grid">
                <div className="cf-field"><label>Link Text</label><input className="cf-input" value={linkText} onChange={(e) => setLinkText(e.target.value)} /></div>
                <div className="cf-field"><label>Title Attribute</label><input className="cf-input" value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} /></div>
              </div>
              <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={linkNewTab} onChange={(e) => setLinkNewTab(e.target.checked)} /> Open in new tab</label>
              <div className="cf-field">
                <label>Or Select Internal Post / Page</label>
                <AdminSearchInput placeholder="Search posts or pages..." value={linkSearch} onChange={setLinkSearch} />
                <div className="cf-menu-checklist" style={{ marginTop: 6 }}>
                  {internalTargets
                    .filter((t) => t.title.toLowerCase().includes(linkSearch.toLowerCase()))
                    .map((t) => (
                      <button
                        key={t.url}
                        type="button"
                        className="cf-popover-item"
                        onClick={() => {
                          setLinkUrl(t.url);
                          if (!linkText) setLinkText(t.title);
                        }}
                      >
                        <strong>{t.kind}:</strong> {t.title} <span className="cf-muted">({t.url})</span>
                      </button>
                    ))}
                </div>
              </div>
              <footer className="cf-menu-modal-footer">
                <button type="button" className="cf-button" onClick={() => { exec("unlink"); setLinkOpen(false); }}>Remove Link</button>
                <button type="button" className="cf-button cf-button-primary" onClick={applyLink}>Insert Link</button>
              </footer>
            </div>
          </div>
        </div>
      )}

      {/* Media / Gallery Modal */}
      {mediaMode && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label={replacingImage ? "Choose a Replacement Image" : "Insert Media or Gallery"}>
          <div className="cf-menu-modal cf-media-picker-modal">
            <header className="cf-menu-modal-header">
              <div>
                <h2>{replacingImage ? "Choose a Replacement Image" : "Insert Image or Gallery"}</h2>
                <p>{replacingImage ? "Select an image from your Media Library." : "Upload new images or choose from your Media Library."}</p>
              </div>
              <div className="cf-row-actions">
                {!replacingImage && (
                  <>
                    <input ref={fileInputRef} type="file" multiple accept="image/*" className="cf-visually-hidden" onChange={(e) => void handleMediaUpload(e.target.files)} />
                    <button type="button" className="cf-button cf-button-small cf-button-primary" disabled={mediaUploading} onClick={() => fileInputRef.current?.click()}>
                      <AdminOutlineIcon name="plus" size={14} /> {mediaUploading ? "Uploading…" : "Upload Image"}
                    </button>
                  </>
                )}
                <button type="button" className="cf-button cf-button-small" onClick={() => setMediaMode(null)}>{replacingImage ? "Back" : "Close"}</button>
              </div>
            </header>
            <div className="cf-menu-modal-body cf-stack">
              {!replacingImage && (
                <div className="cf-row-actions" style={{ justifyContent: "space-between" }}>
                  <div className="cf-row-actions">
                    <button type="button" className={`cf-button cf-button-small ${mediaTab === "single" ? "cf-button-primary" : ""}`} onClick={() => setMediaTab("single")}>Single Image</button>
                    <button type="button" className={`cf-button cf-button-small ${mediaTab === "gallery" ? "cf-button-primary" : ""}`} onClick={() => setMediaTab("gallery")}>Image Gallery</button>
                  </div>
                  {mediaTab === "gallery" && (
                    <select className="cf-input" style={{ width: "auto" }} value={galleryCols} onChange={(e) => setGalleryCols(Number(e.target.value) as 2 | 3 | 4)}>
                      <option value={2}>2 Columns</option>
                      <option value={3}>3 Columns</option>
                      <option value={4}>4 Columns</option>
                    </select>
                  )}
                </div>
              )}
              <div className="cf-media-picker-grid">
                {mediaItems.map((item) => {
                  const selected = replacingImage ? replacementImage?.id === item.id : gallerySelected.some((g) => g.id === item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="cf-media-picker-card"
                      data-selected={selected}
                      onClick={() => {
                        if (replacingImage) {
                          setReplacementImage(item);
                          setMediaMode(null);
                        } else if (mediaTab === "single") {
                          insertSingleImage(item);
                          setMediaMode(null);
                        } else {
                          setGallerySelected((prev) =>
                            prev.some((g) => g.id === item.id) ? prev.filter((g) => g.id !== item.id) : [...prev, item]
                          );
                        }
                      }}
                    >
                      <div className="cf-media-picker-thumb"><img src={item.url} alt={item.alt_text || item.name} /></div>
                      <span className="cf-media-picker-name">{item.name}</span>
                    </button>
                  );
                })}
              </div>
              {!replacingImage && mediaTab === "gallery" && (
                <footer className="cf-menu-modal-footer">
                  <button type="button" className="cf-button cf-button-primary" disabled={gallerySelected.length === 0} onClick={insertGallery}>
                    Insert Gallery ({gallerySelected.length} selected)
                  </button>
                </footer>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Selected Image Settings Modal */}
      {imgEditOpen && selectedImg && !mediaMode && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Image Settings">
          <div className="cf-menu-modal" style={{ maxWidth: 520 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2>Image Settings</h2>
                <p>Customize dimensions, alignment, alt text, and caption.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setImgEditOpen(false)}>Close</button>
            </header>
            <div className="cf-menu-modal-body cf-stack">
              {allowImageReplacement && (
                <div className="cf-row-actions" style={{ justifyContent: "flex-start" }}>
                  <button type="button" className="cf-button cf-button-small" disabled={mediaUploading} onClick={() => void openMediaModal("replace")}>
                    Replace Image
                  </button>
                  {replacementImage && <span role="status" className="cf-media-picker-name" title={replacementImage.name}>{replacementImage.name}</span>}
                </div>
              )}
              <div className="cf-menu-item-form-grid">
                <div className="cf-field"><label>Width</label><input className="cf-input" placeholder="e.g. 100% or 400px" value={imgWidth} onChange={(e) => setImgWidth(e.target.value)} /></div>
                <div className="cf-field"><label>Height</label><input className="cf-input" placeholder="auto" disabled={imgLockRatio} value={imgHeight} onChange={(e) => setImgHeight(e.target.value)} /></div>
                <div className="cf-field"><label>Alignment</label><select className="cf-input" value={imgAlign} onChange={(e) => setImgAlign(e.target.value as "none" | "left" | "center" | "right")}><option value="none">None</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div>
                <div className="cf-field"><label>Border Radius</label><input className="cf-input" placeholder="8px" value={imgRadius} onChange={(e) => setImgRadius(e.target.value)} /></div>
                <div className="cf-field"><label>Alt Text</label><input className="cf-input" value={imgAlt} onChange={(e) => setImgAlt(e.target.value)} /></div>
                <div className="cf-field"><label>Caption</label><input className="cf-input" value={imgCaption} onChange={(e) => setImgCaption(e.target.value)} /></div>
                <div className="cf-field"><label>Title</label><input className="cf-input" value={imgTitle} onChange={(e) => setImgTitle(e.target.value)} /></div>
                <div className="cf-field"><label>CSS Class</label><input className="cf-input" value={imgClass} onChange={(e) => setImgClass(e.target.value)} /></div>
              </div>
              <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={imgLockRatio} onChange={(e) => setImgLockRatio(e.target.checked)} /> Preserve Aspect Ratio</label>
              <footer className="cf-menu-modal-footer">
                <button
                  type="button"
                  className="cf-button cf-button-danger"
                  onClick={() => {
                    (selectedImg.closest("figure") ?? selectedImg).remove();
                    emitVisualChange();
                    setImgEditOpen(false);
                  }}
                >
                  Remove Image
                </button>
                <button type="button" className="cf-button cf-button-primary" onClick={saveImageSettings}>Apply</button>
              </footer>
            </div>
          </div>
        </div>
      )}

      {/* Video / Audio / Embed Modal */}
      {embedOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Insert Embed">
          <div className="cf-menu-modal" style={{ maxWidth: 500 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2>Insert Video, Audio or Embed</h2>
                <p>Supports YouTube, Vimeo, MP4/WebM, MP3/WAV, or safe HTML.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setEmbedOpen(false)}>Close</button>
            </header>
            <div className="cf-menu-modal-body cf-stack">
              <div className="cf-field"><label>Media URL (YouTube, Vimeo, MP4, MP3)</label><input className="cf-input" placeholder="https://www.youtube.com/watch?v=..." value={embedInput} onChange={(e) => setEmbedInput(e.target.value)} /></div>
              <div className="cf-field"><label htmlFor={id + "-embed-html"}>Or Custom Safe HTML</label><AdminMonacoEditor id={id + "-embed-html"} label="Or Custom Safe HTML" language="html" rows={3} value={embedHtml} onChange={setEmbedHtml} /></div>
              <footer className="cf-menu-modal-footer">
                <button type="button" className="cf-button" onClick={() => setEmbedOpen(false)}>Cancel</button>
                <button type="button" className="cf-button cf-button-primary" onClick={insertEmbed}>Insert Embed</button>
              </footer>
            </div>
          </div>
        </div>
      )}

      {/* Table Insert Modal */}
      {tableOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Insert Table">
          <div className="cf-menu-modal" style={{ maxWidth: 400 }}>
            <header className="cf-menu-modal-header">
              <div><h2>Insert Table</h2><p>Choose rows, columns, and header row.</p></div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setTableOpen(false)}>Close</button>
            </header>
            <div className="cf-menu-modal-body cf-stack">
              <div className="cf-menu-item-form-grid">
                <div className="cf-field"><label>Rows</label><input type="number" min={1} max={20} className="cf-input" value={tblRows} onChange={(e) => setTblRows(Number(e.target.value))} /></div>
                <div className="cf-field"><label>Columns</label><input type="number" min={1} max={10} className="cf-input" value={tblCols} onChange={(e) => setTblCols(Number(e.target.value))} /></div>
              </div>
              <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={tblHeader} onChange={(e) => setTblHeader(e.target.checked)} /> Include Header Row</label>
              <footer className="cf-menu-modal-footer">
                <button type="button" className="cf-button" onClick={() => setTableOpen(false)}>Cancel</button>
                <button type="button" className="cf-button cf-button-primary" onClick={insertTable}>Insert Table</button>
              </footer>
            </div>
          </div>
        </div>
      )}

      {/* Responsive Preview Modal */}
      {previewOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Content Preview">
          <div className="cf-menu-modal" style={{ maxWidth: 960 }}>
            <header className="cf-menu-modal-header">
              <div><h2>Live Content Preview</h2><p>Rendered using sanitized frontend HTML for {previewViewport}.</p></div>
              <div className="cf-row-actions">
                {(["desktop", "tablet", "mobile"] as const).map((vp) => (
                  <button key={vp} type="button" className={`cf-button cf-button-small ${previewViewport === vp ? "cf-button-primary" : ""}`} onClick={() => setPreviewViewport(vp)}>
                    {vp.charAt(0).toUpperCase() + vp.slice(1)}
                  </button>
                ))}
                <button type="button" className="cf-button cf-button-small" onClick={() => setPreviewOpen(false)}>Close</button>
              </div>
            </header>
            <div className="cf-menu-modal-body">
              <div
                className="cf-re-preview-frame"
                style={{ inlineSize: previewViewport === "desktop" ? "100%" : previewViewport === "tablet" ? 700 : 360 }}
                dangerouslySetInnerHTML={{ __html: sanitizeRichContent(value) }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
