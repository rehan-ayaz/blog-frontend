export type ConnectionState = {
  phase?: "load" | "test" | "save" | "migration";
  tested: boolean;
  failed: boolean;
  dirty: boolean;
  saved: { configured: boolean; enabled: boolean; testedAt: string | null } | null;
};

export function cloudinaryConnectionStatus({ phase, tested, failed, dirty, saved }: ConnectionState) {
  if (phase === "load") return { tone: "checking", label: "Loading", detail: "Loading your saved Cloudinary configuration.", icon: "refresh" } as const;
  if (phase === "test" || phase === "save") return { tone: "checking", label: phase === "test" ? "Testing connection" : "Saving settings", detail: "Verifying your connection securely on the server.", icon: "refresh" } as const;
  if (failed) return { tone: "error", label: "Connection issue", detail: "Check your credentials and try Test Connection again.", icon: "alert" } as const;
  if (tested) return { tone: "connected", label: dirty ? "Verified · unsaved" : "Connection verified", detail: dirty ? "Connection test passed. Save Settings to apply your changes." : "Your credentials passed the connection test.", icon: "check" } as const;
  if (dirty) return { tone: "pending", label: "Unsaved changes", detail: "Test and save your configuration to apply the changes.", icon: "alert" } as const;
  if (saved?.configured && saved.enabled && saved.testedAt) return { tone: "connected", label: "Connected", detail: "Cloudinary is enabled. New verified images use Cloudinary.", icon: "check" } as const;
  if (saved?.configured && !saved.enabled) return { tone: "neutral", label: "Disabled", detail: "Credentials are saved securely. Images continue to use local storage.", icon: "media" } as const;
  if (saved?.configured) return { tone: "pending", label: "Verification needed", detail: "Test the connection before using Cloudinary.", icon: "alert" } as const;
  return { tone: "neutral", label: "Not configured", detail: "Connect your Cloudinary account to enable cloud image delivery.", icon: "media" } as const;
}
