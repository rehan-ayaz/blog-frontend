import type { CodeTargetRules } from "@/lib/code-manager";

export interface ValidationMessage {
  level: "error" | "warning";
  text: string;
}

export interface CodeSnippetRow {
  id: number;
  name: string;
  description: string;
  code_type: "html" | "css" | "js";
  code_content: string;
  placement: "head" | "body_start" | "body_end";
  target_scope: "entire_site" | "public_only" | "selected_pages";
  target_rules: CodeTargetRules;
  loading_strategy: "normal" | "async" | "defer";
  status: "draft" | "active" | "disabled";
  validation_status: "valid" | "warning" | "error";
  validation_messages: ValidationMessage[];
  created_by: number | null;
  updated_by: number | null;
  created_by_name?: string | null;
  updated_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SnippetRevisionRow {
  id: number;
  snippet_id: number;
  snippet_name?: string;
  code_type?: string;
  placement?: string;
  current_status?: string;
  version: number;
  code_content: string;
  configuration_snapshot: Record<string, unknown>;
  change_type: string;
  changed_by: number | null;
  changed_by_name: string;
  created_at: string;
}

export interface CodeIntegrationRow {
  id: number;
  provider: "google_analytics" | "google_tag_manager" | "meta_pixel" | "google_search_console" | "chat_widget" | "custom";
  display_name: string;
  description: string;
  configuration: Record<string, unknown>;
  enabled: boolean;
  verification_status: "not_configured" | "configured" | "enabled" | "verification_required";
  duplicateWarning?: string;
  updated_at: string;
}

export interface ActivityLogRow {
  id: number;
  user_id: number | null;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  ip_address: string;
  created_at: string;
}

export interface CodeManagerRolePermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  toggle: boolean;
  delete: boolean;
  integrations: boolean;
  restore: boolean;
  settings: boolean;
}

export interface CodeManagerSettings {
  enabled: boolean;
  defaultStatus: "draft" | "active" | "disabled";
  defaultScope: "entire_site" | "public_only" | "selected_pages";
  maxSnippetSize: number;
  allowedCodeTypes: Array<"html" | "css" | "js">;
  revisionRetention: number;
  defaultJsStrategy: "normal" | "async" | "defer";
  autoInvalidateCache: boolean;
  duplicateIntegrationCheck: boolean;
  loadingDiagnostics: boolean;
  permissions: Record<string, CodeManagerRolePermissions>;
}

export interface TargetsResponse {
  contentTypes: Array<{ value: string; label: string }>;
  pages: Array<{ id: number; title: string; slug: string }>;
  posts: Array<{ id: number; title: string; slug: string }>;
  categories: Array<{ id: number; name: string; slug: string }>;
}
