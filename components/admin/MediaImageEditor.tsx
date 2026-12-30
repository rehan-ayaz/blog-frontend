"use client";

import { useEffect, useRef, useState } from "react";
import { mediaHref, type MediaAsset } from "@/lib/media-library";

const maxOutput = 4096;
type Edit = { x: number; y: number; cropWidth: number; cropHeight: number; width: number; height: number; angle: number; flipX: boolean; flipY: boolean };
type NumberField = "x" | "y" | "cropWidth" | "cropHeight" | "width" | "height";
type ImageSource = HTMLImageElement;

function defaultEdit(image: ImageSource): Edit {
  const scale = Math.min(1, maxOutput / Math.max(image.naturalWidth, image.naturalHeight));
  return { x: 0, y: 0, cropWidth: image.naturalWidth, cropHeight: image.naturalHeight,
    width: Math.max(1, Math.round(image.naturalWidth * scale)), height: Math.max(1, Math.round(image.naturalHeight * scale)),
    angle: 0, flipX: false, flipY: false };
}

function draw(canvas: HTMLCanvasElement, image: ImageSource, edit: Edit, preview: boolean) {
  const { x, y, cropWidth, cropHeight, width, height, angle } = edit;
  if (![x,y,cropWidth,cropHeight,width,height].every(Number.isInteger) || x < 0 || y < 0 || cropWidth < 1 || cropHeight < 1 ||
      x + cropWidth > image.naturalWidth || y + cropHeight > image.naturalHeight || width < 1 || height < 1 || width > maxOutput || height > maxOutput) {
    return false;
  }
  const scale = preview ? Math.min(1, 800 / Math.max(width, height)) : 1;
  const rotated = angle % 180 !== 0;
  canvas.width = Math.max(1, Math.round((rotated ? height : width) * scale));
  canvas.height = Math.max(1, Math.round((rotated ? width : height) * scale));
  const context = canvas.getContext("2d");
  if (!context) return false;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(angle * Math.PI / 180);
  context.scale(edit.flipX ? -scale : scale, edit.flipY ? -scale : scale);
  context.drawImage(image, x, y, cropWidth, cropHeight, -width / 2, -height / 2, width, height);
  return true;
}

export function MediaImageEditor({ asset, onSave }: {
  asset: MediaAsset;
  onSave: (file: File, width: number, height: number) => Promise<void>;
}) {
  const [image, setImage] = useState<ImageSource>();
  const [edit, setEdit] = useState<Edit>();
  const [error, setError] = useState("");
  const [valid, setValid] = useState(false);
  const [saving, setSaving] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const baseHref = mediaHref(asset.url);
  // Canvas editing must use the original same-origin copy, not a cross-origin CDN redirect.
  const href = asset.stored_in_database && baseHref ? baseHref + (baseHref.includes("?") ? "&" : "?") + "local=1" : baseHref;

  useEffect(() => {
    let done = false;
    const source = new Image();
    const url = href ? new URL(href, window.location.origin) : null;
    if (!url) return;
    if (url.origin !== window.location.origin) source.crossOrigin = "anonymous";
    source.referrerPolicy = "no-referrer";
    source.onload = () => {
      if (done) return;
      if (!source.naturalWidth || !source.naturalHeight || source.naturalWidth * source.naturalHeight > 40_000_000) {
        setError("This image is too large to edit in the browser."); return;
      }
      setImage(source); setEdit(defaultEdit(source));
    };
    source.onerror = () => { if (!done) setError("The image could not be read. For remote images, download and upload a local copy before editing."); };
    source.src = url.href;
    return () => { done = true; source.onload = null; source.onerror = null; };
  }, [href]);

  useEffect(() => {
    if (!canvas.current || !image || !edit) return;
    setValid(draw(canvas.current, image, edit, true));
  }, [image, edit]);

  async function save(format: "png" | "webp" = "png") {
    if (!image || !edit) return;
    setSaving(true); setError("");
    try {
      const output = document.createElement("canvas");
      if (!draw(output, image, edit, false)) throw new Error("Enter a crop inside the source image and a valid output size.");
      const mime = format === "webp" ? "image/webp" : "image/png";
      const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, mime, format === "webp" ? 0.82 : undefined));
      if (blob && blob.type !== mime) throw new Error("This browser does not support that image format.");
      if (!blob || blob.size > 10 * 1024 * 1024) throw new Error("The edited file exceeds 10 MB. Reduce its output size.");
      const name = asset.name.replace(/\.[^.]+$/, "").slice(0, 170) || "image";
      const suffix = format === "webp" ? "-optimized.webp" : "-edited.png";
      await onSave(new File([blob], name + suffix, { type: mime }), output.width, output.height);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the edited image.");
    } finally { setSaving(false); }
  }

  function update(key: NumberField, value: number) {
    setEdit((state) => {
      if (!state) return state;
      if (key === "cropWidth" && state.width === Math.min(maxOutput, state.cropWidth)) {
        return { ...state, cropWidth: value, width: Math.min(maxOutput, value) };
      }
      if (key === "cropHeight" && state.height === Math.min(maxOutput, state.cropHeight)) {
        return { ...state, cropHeight: value, height: Math.min(maxOutput, value) };
      }
      return { ...state, [key]: value };
    });
  }

  return <section className="cf-panel cf-panel-body cf-stack" aria-label="Image editor" style={{ paddingTop: 16 }}>
    <h2 className="cf-cell-title">Edit Image</h2>
    {error && <p role="alert">{error}</p>}
    {!image && !error && <p role="status">Loading image…</p>}
    {image && edit && <>
      <p className="cf-muted">Original: {image.naturalWidth} × {image.naturalHeight}. Crop coordinates are measured from the original image’s top left. Saving creates a copy.</p>
      <div className="cf-profile-details">
        {([["x", "Crop X", 0, image.naturalWidth - 1], ["y", "Crop Y", 0, image.naturalHeight - 1],
          ["cropWidth", "Crop width", 1, image.naturalWidth], ["cropHeight", "Crop height", 1, image.naturalHeight],
          ["width", "Output width", 1, maxOutput], ["height", "Output height", 1, maxOutput]] as const).map(([key, label, min, max]) => (
          <div className="cf-field" key={key}><label htmlFor={"image-" + key}>{label} (px)</label>
            <input id={"image-" + key} className="cf-input" type="number" min={min} max={max} step={1}
              disabled={saving} value={Number.isFinite(edit[key]) ? edit[key] : ""} onChange={(event) => update(key, event.target.valueAsNumber)} /></div>
        ))}
      </div>
      <div className="cf-actions">
        <button type="button" className="cf-button cf-button-small" disabled={saving} onClick={() => setEdit({ ...edit, angle: (edit.angle + 270) % 360 })}>Rotate Left</button>
        <button type="button" className="cf-button cf-button-small" disabled={saving} onClick={() => setEdit({ ...edit, angle: (edit.angle + 90) % 360 })}>Rotate Right</button>
        <button type="button" className="cf-button cf-button-small" disabled={saving} aria-pressed={edit.flipX} onClick={() => setEdit({ ...edit, flipX: !edit.flipX })}>Flip Horizontal</button>
        <button type="button" className="cf-button cf-button-small" disabled={saving} aria-pressed={edit.flipY} onClick={() => setEdit({ ...edit, flipY: !edit.flipY })}>Flip Vertical</button>
        <button type="button" className="cf-button cf-button-small" disabled={saving} onClick={() => { setEdit(defaultEdit(image)); setError(""); }}>Reset</button>
      </div>
      {!valid && <p role="status">Enter a crop that fits the original image and an output size up to 4096 px.</p>}
      <canvas ref={canvas} aria-label="Edited image preview" style={{ display: valid ? "block" : "none", maxWidth: "100%", maxHeight: "min(54vh, 32rem)", objectFit: "contain" }} />
      <div className="cf-actions">
        <button type="button" className="cf-button cf-button-primary" disabled={!valid || saving}
          onClick={() => void save()}>{saving ? "Saving copy…" : "Save as New Image"}</button>
        <button type="button" className="cf-button" disabled={!valid || saving} onClick={() => void save("webp")}>Save Optimized WebP Copy</button>
      </div>
    </>}
  </section>;
}
