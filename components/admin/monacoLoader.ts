// Share one lazy import across every admin editor; retry after a failed request.
let runtimePromise: Promise<typeof import("./monacoRuntime")> | undefined;

export function loadMonacoRuntime() {
  return runtimePromise ??= import("./monacoRuntime").catch(error => {
    runtimePromise = undefined;
    throw error;
  });
}

const editorRoutes = new Set([
  "/admin/code-manager", "/admin/google-integrations", "/admin/newsletter",
  "/admin/pages", "/admin/post-editor", "/admin/seo"
]);

export function isAdminCodeEditorRoute(path: string) {
  return editorRoutes.has(path.split(/[?#]/, 1)[0]!.replace(/\/$/, ""));
}

export function preloadMonacoForRoute(path: string) {
  if (isAdminCodeEditorRoute(path)) void loadMonacoRuntime().catch(() => {
    // The editable fallback is still available; a mounted editor can retry.
  });
}

