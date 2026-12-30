// Load the editor API and only the languages and editing features ContentFlow uses.
import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/languages/definitions/css/register.js";
import "monaco-editor/languages/definitions/html/register.js";
import "monaco-editor/languages/definitions/javascript/register.js";
import "monaco-editor/languages/features/css/register.js";
import "monaco-editor/languages/features/html/register.js";
import "monaco-editor/languages/features/json/register.js";
import "monaco-editor/languages/features/typescript/register.js";
import "monaco-editor/editor/browser/coreCommands.js";
import "monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js";
import "monaco-editor/editor/contrib/clipboard/browser/clipboard.js";
import "monaco-editor/editor/contrib/comment/browser/comment.js";
import "monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js";
import "monaco-editor/editor/contrib/codeAction/browser/codeActionContributions.js";
import "monaco-editor/editor/contrib/colorPicker/browser/colorPickerContribution.js";
import "monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo.js";
import "monaco-editor/editor/contrib/dnd/browser/dnd.js";
import "monaco-editor/editor/contrib/dropOrPasteInto/browser/copyPasteContribution.js";
import "monaco-editor/editor/contrib/documentSymbols/browser/documentSymbols.js";
import "monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands.js";
import "monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition.js";
import "monaco-editor/editor/contrib/rename/browser/rename.js";
import "monaco-editor/editor/contrib/smartSelect/browser/smartSelect.js";
import "monaco-editor/editor/contrib/inlayHints/browser/inlayHintsContribution.js";
import "monaco-editor/editor/contrib/semanticTokens/browser/documentSemanticTokens.js";
import "monaco-editor/features/find/register.js";
import "monaco-editor/editor/contrib/find/browser/findController.js";
import "monaco-editor/editor/contrib/folding/browser/folding.js";
import "monaco-editor/editor/contrib/fontZoom/browser/fontZoom.js";
import "monaco-editor/editor/contrib/format/browser/formatActions.js";
import "monaco-editor/editor/contrib/gotoError/browser/gotoError.js";
import "monaco-editor/editor/contrib/hover/browser/hoverContribution.js";
import "monaco-editor/editor/contrib/indentation/browser/indentation.js";
import "monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js";
import "monaco-editor/editor/contrib/linkedEditing/browser/linkedEditing.js";
import "monaco-editor/editor/contrib/links/browser/links.js";
import "monaco-editor/editor/contrib/multicursor/browser/multicursor.js";
import "monaco-editor/editor/contrib/parameterHints/browser/parameterHints.js";
import "monaco-editor/editor/contrib/placeholderText/browser/placeholderText.contribution.js";
import "monaco-editor/editor/contrib/readOnlyMessage/browser/contribution.js";
import "monaco-editor/editor/contrib/snippet/browser/snippetController2.js";
import "monaco-editor/editor/contrib/suggest/browser/suggestController.js";
import "monaco-editor/editor/contrib/suggest/browser/suggestInlineCompletions.js";
import "monaco-editor/editor/contrib/toggleTabFocusMode/browser/toggleTabFocusMode.js";
import "monaco-editor/editor/contrib/tokenization/browser/tokenization.js";
import "monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter.js";
import "monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js";
import "monaco-editor/editor/standalone/browser/quickAccess/standaloneCommandsQuickAccess.js";
import "monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess.js";
import "monaco-editor/editor/common/standaloneStrings.js";
import "../../node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css";
import "../../node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon-modifiers.css";
import type { Environment } from "monaco-editor";
import { parseFragment } from "parse5";

const host = globalThis as typeof globalThis & { MonacoEnvironment?: Environment };
host.MonacoEnvironment = {
  getWorker(_name, label) {
    switch (label) {
      case "json":
        return new Worker(new URL("monaco-editor/language/json/json.worker.js", import.meta.url));
      case "css":
      case "less":
      case "scss":
        return new Worker(new URL("monaco-editor/language/css/css.worker.js", import.meta.url));
      case "html":
      case "handlebars":
      case "razor":
        return new Worker(new URL("monaco-editor/language/html/html.worker.js", import.meta.url));
      case "typescript":
      case "javascript":
        return new Worker(new URL("monaco-editor/language/typescript/ts.worker.js", import.meta.url));
      default:
        return new Worker(new URL("monaco-editor/editor/editor.worker.js", import.meta.url));
    }
  }
};

const directives = {
  robots: ["User-agent:", "Disallow:", "Allow:", "Sitemap:", "Crawl-delay:"],
  adstxt: ["DIRECT", "RESELLER", "OWNERDOMAIN=", "MANAGERDOMAIN=", "CONTACT=", "SUBDOMAIN=", "INVENTORYPARTNERDOMAIN="]
};
for (const lang of ["robots", "adstxt"] as const) {
  monaco.languages.register({ id: lang, extensions: [], aliases: [lang === "robots" ? "robots.txt" : "ads.txt"] });
  monaco.languages.setMonarchTokensProvider(lang, {
    tokenizer: { root: [[/#.*$/, "comment"], [/^[\w-]+(?=\s*[:=])/, "keyword"], [/\b(?:DIRECT|RESELLER)\b/, "keyword"], [/https?:\/\/[^\s#]+/, "string"], [/\b\d+(?:\.\d+)?\b/, "number"]] }
  });
  monaco.languages.setLanguageConfiguration(lang, { comments: { lineComment: "#" } });
  monaco.languages.registerCompletionItemProvider(lang, {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      return { suggestions: directives[lang].map((entry) => ({
        label: entry, insertText: entry + (entry.endsWith(":") ? " " : ""),
        kind: monaco.languages.CompletionItemKind.Keyword,
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
      })) };
    }
  });
}

export function refreshFieldMarkers(model: monaco.editor.ITextModel) {
  const lang = model.getLanguageId();
  const markers: monaco.editor.IMarkerData[] = [];
  if (lang === "html") {
    parseFragment(model.getValue(), { onParseError(error) {
      if (markers.length >= 40) return;
      const start = model.validatePosition({ lineNumber: Math.max(1, error.startLine), column: Math.max(1, error.startCol) });
      const end = model.validatePosition({ lineNumber: Math.max(1, error.endLine), column: Math.max(1, error.endCol) });
      const previous = model.getPositionAt(Math.max(0, model.getOffsetAt(end) - 1));
      const first = start.equals(end) ? previous : start;
      markers.push({
        startLineNumber: first.lineNumber, startColumn: first.column, endLineNumber: end.lineNumber, endColumn: end.column,
        severity: monaco.MarkerSeverity.Error, message: error.code.replace(/-/g, " "), source: "HTML"
      });
    } });
  } else if (lang === "robots" || lang === "adstxt") {
    for (const [index, raw] of model.getLinesContent().entries()) {
      const line = raw.split("#", 1)[0]?.trim() ?? "";
      if (!line || markers.length >= 40) continue;
      const fields = line.split(",").map((field) => field.trim());
      const valid = lang === "robots" ? /^[\w-]+\s*:/.test(line) :
        /^[\w-]+\s*=\s*\S/.test(line) ||
        (fields.length >= 3 && fields.length <= 4 && Boolean(fields[0]) && Boolean(fields[1]) && /^(DIRECT|RESELLER)$/i.test(fields[2] ?? ""));
      if (!valid) markers.push({
        startLineNumber: index + 1, startColumn: 1, endLineNumber: index + 1, endColumn: raw.length + 1,
        severity: monaco.MarkerSeverity.Error,
        message: lang === "robots" ? "Expected a directive followed by a colon." : "Expected domain, publisher ID, and DIRECT or RESELLER.",
        source: lang === "robots" ? "robots.txt" : "ads.txt"
      });
    }
  }
  monaco.editor.setModelMarkers(model, "contentflow-code", markers);
}

const voidTags = new Set("area base br col embed hr img input keygen link meta param source track wbr".split(" "));
export function closingHtmlTag(prefix: string, following: string) {
  const match = /<([a-z][\w:.-]*)(?:\s+[^<>]*)?>$/i.exec(prefix);
  const tag = match?.[1];
  if (!tag || voidTags.has(tag.toLowerCase()) || /\/>$/.test(prefix) || following.toLowerCase().startsWith("</" + tag.toLowerCase() + ">")) return;
  const before = prefix.slice(0, match.index).toLowerCase();
  if (before.lastIndexOf("<!--") > before.lastIndexOf("-->")) return;
  for (const raw of ["script", "style", "textarea", "title"]) {
    if (before.lastIndexOf("<" + raw) > before.lastIndexOf("</" + raw)) return;
  }
  return "</" + tag + ">";
}

export { monaco };
