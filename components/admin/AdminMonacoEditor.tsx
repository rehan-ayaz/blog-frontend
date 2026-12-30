"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadMonacoRuntime } from "./monacoLoader";
import type { editor } from "monaco-editor";

export type CodeLanguage = "html" | "css" | "javascript" | "json" | "robots" | "adstxt";
const ext: Record<CodeLanguage, string> = { html: "html", css: "css", javascript: "js", json: "json", robots: "txt", adstxt: "txt" };
let nextModel = 0;

type Props = {
  id?: string;
  label: string;
  language: CodeLanguage;
  value: string;
  onChange(next: string): void;
  rows?: number;
  height?: number | string;
  placeholder?: string;
  describedBy?: string;
  readOnly?: boolean;
  maxLength?: number;
};

function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "vs-dark" : "vs";
}

export function AdminMonacoEditor(props: Props) {
  const { id, label, language, value, onChange, rows = 5, height, placeholder, describedBy, readOnly, maxLength } = props;
  const settings = useRef(props);
  settings.current = props;
  const mount = useRef<HTMLDivElement>(null);
  const fallback = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const restoreFocus = useRef(false);
  const view = useRef<editor.IStandaloneCodeEditor>(null);
  const syncing = useRef(false);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [problems, setProblems] = useState(0);
  const [notice, setNotice] = useState("");
  const size = height ?? Math.max(92, rows * 20);

  useEffect(() => {
    let unmounted = false;
    let dispose: (() => void) | undefined;
    setReady(false);
    setUnavailable(false);
    setProblems(0);
    let visibilityObserver: IntersectionObserver | undefined;
    let sizeObserver: ResizeObserver | undefined;
    let stopPanelListeners: (() => void) | undefined;
    let composingInput: HTMLTextAreaElement | undefined;
    let compositionEnd: (() => void) | undefined;
    let started = false;
    const begin = () => {
      if (started || unmounted) return;
      started = true;
      visibilityObserver?.disconnect();
      sizeObserver?.disconnect();
      stopPanelListeners?.();
      void loadMonacoRuntime().then((loaded) => {
        const initialize = () => {
          const el = mount.current;
          if (unmounted || !el) return;
          const { monaco, closingHtmlTag, refreshFieldMarkers } = loaded;
          const input = fallback.current;
          const focused = input !== null && document.activeElement === input;
          const selection = focused ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection, scrollTop: input.scrollTop, scrollLeft: input.scrollLeft } : undefined;
          const model = monaco.editor.createModel(input?.value ?? settings.current.value, language,
            monaco.Uri.parse("inmemory://contentflow/editor-" + (++nextModel) + "." + ext[language]));
          let ed: editor.IStandaloneCodeEditor;
          try {
            ed = monaco.editor.create(el, {
              model, ariaLabel: settings.current.label, placeholder: settings.current.placeholder,
              theme: currentTheme(), autoDetectHighContrast: false,
              automaticLayout: true, tabSize: 2, insertSpaces: true, minimap: { enabled: false },
              lineHeight: 20, fontSize: 13, fontFamily: "Consolas, 'Courier New', monospace", scrollBeyondLastLine: false, wordWrap: "on",
              padding: { top: 0, bottom: 0 }, renderLineHighlight: "line", renderLineHighlightOnlyWhenFocus: true, renderValidationDecorations: "on",
              folding: true, glyphMargin: false, lineNumbersMinChars: 3,
              overviewRulerLanes: 0, overviewRulerBorder: false, hideCursorInOverviewRuler: true,
              bracketPairColorization: { enabled: true }, autoClosingBrackets: "always", autoClosingQuotes: "always",
              autoClosingOvertype: "always", autoSurround: "languageDefined", autoIndent: "full",
              suggestOnTriggerCharacters: true, quickSuggestions: { other: "on", comments: "off", strings: "on" },
              tabCompletion: "on", accessibilitySupport: "auto", ariaRequired: false,
              scrollbar: { vertical: "auto", horizontal: "auto", verticalScrollbarSize: 9, horizontalScrollbarSize: 9, useShadows: false, alwaysConsumeMouseWheel: false }
            });
          } catch (error) {
            model.dispose();
            throw error;
          }
          view.current = ed;
          if (selection) {
            const anchor = model.getPositionAt(selection.direction === "backward" ? selection.end : selection.start);
            const cursor = model.getPositionAt(selection.direction === "backward" ? selection.start : selection.end);
            ed.setSelection(new monaco.Selection(anchor.lineNumber, anchor.column, cursor.lineNumber, cursor.column));
            ed.setScrollTop(selection.scrollTop);
            ed.setScrollLeft(selection.scrollLeft);
            restoreFocus.current = true;
          }
          const themeObserver = new MutationObserver(() => monaco.editor.setTheme(currentTheme()));
          themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
          const editInput = () => el.querySelector<HTMLElement>("textarea.inputarea, [contenteditable][role=textbox]");
          const decorateInput = () => {
            const input = editInput();
            if (settings.current.id && input) input.id = settings.current.id;
            if (settings.current.describedBy && input) input.setAttribute("aria-describedby", settings.current.describedBy);
          };
          decorateInput();
          const checkLocked = () => {
            const disabled = !!settings.current.readOnly || !!el.closest("fieldset[disabled]");
            ed.updateOptions({ readOnly: disabled });
          };
          const observer = new MutationObserver(checkLocked);
          for (let parent = el.parentElement; parent; parent = parent.parentElement) {
            if (parent.tagName === "FIELDSET") observer.observe(parent, { attributes: true, attributeFilter: ["disabled"] });
          }
          checkLocked();
          let timer: ReturnType<typeof setTimeout> | undefined;
          const checkMarkers = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => refreshFieldMarkers(model), 220);
          };
          const mark = monaco.editor.onDidChangeMarkers((uris) => {
            if (uris.some((uri) => uri.toString() === model.uri.toString())) {
              setProblems(monaco.editor.getModelMarkers({ resource: model.uri }).filter((marker) => marker.severity === monaco.MarkerSeverity.Error).length);
            }
          });
          const change = ed.onDidChangeModelContent((event) => {
            checkMarkers();
            if (syncing.current) return;
            let next = model.getValue();
            const limit = settings.current.maxLength;
            if (limit !== undefined && next.length > limit && next.length > settings.current.value.length) {
              syncing.current = true;
              model.setValue(settings.current.value);
              syncing.current = false;
              setNotice("This field allows up to " + limit + " characters.");
              return;
            }
            setNotice("");
            if (language === "html" && event.changes.length === 1 && event.changes[0]?.text === ">" && !event.isUndoing && !event.isRedoing && !event.isFlush) {
              const typed = event.changes[0];
              const cursor = model.getPositionAt(typed.rangeOffset + 1);
              const prefix = next.slice(Math.max(0, typed.rangeOffset - 8192), typed.rangeOffset + 1);
              const close = closingHtmlTag(prefix, next.slice(typed.rangeOffset + 1, typed.rangeOffset + 82));
              if (close && (limit === undefined || next.length + close.length <= limit)) {
                syncing.current = true;
                ed.executeEdits("contentflow-close-tag", [{ range: new monaco.Range(cursor.lineNumber, cursor.column, cursor.lineNumber, cursor.column), text: close }]);
                ed.setPosition(cursor);
                syncing.current = false;
                next = model.getValue();
              }
            }
            settings.current.onChange(next);
          });
          checkMarkers();
          setReady(true);
          dispose = () => {
            observer.disconnect();
            themeObserver.disconnect();
            if (timer) clearTimeout(timer);
            change.dispose();
            mark.dispose();
            ed.dispose();
            model.dispose();
            view.current = null;
          };
        };
        // Do not interrupt an in-progress input-method composition when upgrading.
        if (composing.current && fallback.current) {
          composingInput = fallback.current;
          compositionEnd = () => { queueMicrotask(() => { if (!unmounted) { try { initialize(); } catch { setUnavailable(true); } } }); };
          composingInput.addEventListener("compositionend", compositionEnd, { once: true });
        } else initialize();
      }).catch(() => { if (!unmounted) setUnavailable(true); });
    };
    const el = mount.current;
    if (!el || typeof IntersectionObserver === "undefined") begin();
    else {
      // An unopened details/hidden tab can report a zero-area intersection.
      const nearViewport = () => {
        const rect = el.getBoundingClientRect();
        return !el.closest("details:not([open]), [hidden]") && rect.width > 0 && rect.height > 0 && rect.bottom >= -240 && rect.top <= window.innerHeight + 240;
      };
      if (nearViewport()) begin();
      else {
        visibilityObserver = new IntersectionObserver(entries => {
          if (entries.some(entry => entry.isIntersecting) && nearViewport()) begin();
        }, { rootMargin: "240px" });
        visibilityObserver.observe(el);
        const panels: HTMLDetailsElement[] = [];
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          if (parent instanceof HTMLDetailsElement) panels.push(parent);
        }
        const onToggle = () => { if (nearViewport()) begin(); };
        panels.forEach(panel => panel.addEventListener("toggle", onToggle));
        stopPanelListeners = () => panels.forEach(panel => panel.removeEventListener("toggle", onToggle));
        // Opening a collapsed panel may change its size without crossing an intersection threshold.
        if (typeof ResizeObserver !== "undefined") {
          sizeObserver = new ResizeObserver(() => { if (nearViewport()) begin(); });
          sizeObserver.observe(el);
        }
      }
    }
    return () => {
      unmounted = true;
      visibilityObserver?.disconnect();
      sizeObserver?.disconnect();
      stopPanelListeners?.();
      if (compositionEnd) composingInput?.removeEventListener("compositionend", compositionEnd);
      restoreFocus.current = false;
      dispose?.();
    };
  }, [language]);

  useLayoutEffect(() => {
    if (!ready || !restoreFocus.current) return;
    restoreFocus.current = false;
    // Only return focus if the old textarea was removed and the user has not focused another field.
    if (document.activeElement === document.body) view.current?.focus();
  }, [ready]);

  useEffect(() => {
    const ed = view.current;
    if (!ed) return;
    ed.updateOptions({ ariaLabel: label, placeholder, readOnly: !!readOnly || !!mount.current?.closest("fieldset[disabled]") });
    const model = ed.getModel();
    if (model && model.getValue() !== value) {
      syncing.current = true;
      model.setValue(value);
      syncing.current = false;
    }
  }, [label, placeholder, readOnly, value]);

  return (
    <div className="cf-monaco" data-language={language} data-editor-state={ready ? "ready" : unavailable ? "fallback" : "loading"} aria-label={label}>
      <span className="cf-field-hint cf-monaco-status" aria-live="polite">{notice || (unavailable ? "Code editor unavailable. Plain text editing is still available." : problems ? problems + (problems === 1 ? " error" : " errors") : "")}</span>
      <div className="cf-monaco-resizable" style={{ height: size }}>
        <div style={{ position: "relative", height: "100%" }}>
          <div ref={mount} style={{ width: "100%", height: "100%", visibility: ready ? "visible" : "hidden" }} />
          {!ready && <textarea ref={fallback} id={id} aria-label={label} aria-describedby={describedBy} className="cf-input cf-input-code"
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            value={value} onChange={(event) => onChange(event.target.value)} readOnly={readOnly} maxLength={maxLength}
            placeholder={placeholder} spellCheck={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", resize: "none" }} />}
        </div>
      </div>
    </div>
  );
}
