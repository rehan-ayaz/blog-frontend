import type { ReactNode } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";

export function AdminPageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="cf-page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="cf-page-actions">{actions}</div>}
    </header>
  );
}

export function AdminPanelHeader({ title, description, icon, action }: { title: string; description?: string; icon?: string; action?: ReactNode }) {
  return (
    <header className="cf-panel-header">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action ?? (icon && <span className="cf-panel-icon"><AdminOutlineIcon name={icon} size={18} /></span>)}
    </header>
  );
}

export interface AdminMessage {
  text: string;
  error?: boolean;
}

export function AdminFeedback({ message }: { message: AdminMessage }) {
  return (
    <div className={`cf-feedback${message.error ? " cf-feedback-error" : ""}`} role={message.error ? "alert" : "status"}>
      <AdminOutlineIcon name={message.error ? "alert" : "check"} size={18} />
      <span>{message.text}</span>
    </div>
  );
}

export function AdminEmptyState({ title, description, icon, action, role = "status" }: { title: string; description?: string; icon: string; action?: ReactNode; role?: "status" | "alert" | "group" }) {
  return (
    <div className="cf-section-state" role={role}>
      <span className="cf-panel-icon"><AdminOutlineIcon name={icon} size={20} /></span>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action && <div className="cf-state-actions">{action}</div>}
    </div>
  );
}

export function AdminResult({ loading, error, reload, empty, description, icon, children }: { loading: boolean; error?: string; reload: () => void; empty: string; description?: string; icon: string; children: ReactNode }) {
  if (loading) return <AdminEmptyState title="Loading…" icon="refresh" />;
  if (error) {
    return (
      <AdminEmptyState title="Could not load this section" description={error} icon="alert" role="alert"
        action={<button type="button" className="cf-button cf-button-small" onClick={reload}><AdminOutlineIcon name="refresh" size={15} /> Retry</button>} />
    );
  }
  return children || <AdminEmptyState title={empty} description={description} icon={icon} />;
}

export function AdminStatus({ value, label }: { value: string; label?: string }) {
  return <span className="cf-badge" data-status={value.toLowerCase()}>{label ?? value.replace(/[_-]/g, " ")}</span>;
}

export { AdminTable } from "@/components/admin/AdminTable";
