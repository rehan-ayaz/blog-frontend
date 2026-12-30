"use client";

import Link from "next/link";
import { AdminPanelHeader, AdminResult } from "@/components/admin/AdminPage";
import { useSmtpAdminResource } from "./smtp-admin-request";
import { smtpProviderCatalog, smtpProviderGroups } from "./smtp-provider-catalog";
import styles from "./AdminSmtpProviders.module.css";

type State = { id: string; configured: boolean; verified: boolean; saved?: boolean; needsAttention?: boolean; available?: boolean };
type Providers = { activeProvider: string | null; providers: State[] };
type Delivery = { form_name: string; status: string; created_at: string; provider?: string; attempts?: number };
const deliveryLabels: Record<string, string> = {
  smtp_pending: "Pending", smtp_sent: "Accepted", smtp_failed: "Failed", smtp_off: "SMTP disabled",
  queued: "Queued", accepted: "Accepted", delivered: "Delivered", bounced: "Bounced", deferred: "Deferred",
  failed: "Failed", needs_review: "Needs review", review: "Needs review", smtp_review: "Needs review", disabled: "SMTP disabled", processing: "Processing", sending: "Processing"
};
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function DeliveryItems({ items }: { items: Delivery[] }) {
  return <ul className="cf-form-stack list-unstyled mb-0">
    {items.map((item, index) => <li key={item.created_at + ":" + index} className="d-flex justify-content-between flex-wrap gap-2">
      <strong>{item.form_name}</strong><span>{deliveryLabels[item.status] ?? item.status}</span>
      <time dateTime={item.created_at}>{time.format(new Date(item.created_at))}</time>
    </li>)}
  </ul>;
}

function SmtpDeliveryHistory() {
  const queue = useSmtpAdminResource<{ installed: boolean; items: Delivery[] }>("/api/admin/settings/smtp/delivery");
  const previous = useSmtpAdminResource<{ history: Delivery[] }>("/api/admin/settings/smtp");
  const current = queue.data?.items ?? [];
  const history = previous.data?.history ?? [];
  return <section className="cf-panel" aria-label="Recent form email delivery">
    <AdminPanelHeader title="Recent Form Email Delivery" icon="zap" action={
      <button type="button" className="cf-button cf-button-small" onClick={() => { queue.reload(); previous.reload(); }}>Refresh history</button>
    } />
    <div className="cf-panel-body cf-form-stack">
      <p className="cf-field-hint">Acceptance means the provider accepted the message, not that it arrived in the recipient’s inbox. Messages marked Needs review are not automatically resent. Form submissions remain in the inbox.</p>
      {queue.loading || previous.loading ? <p className="cf-field-hint" role="status">Loading email delivery history…</p> : null}
      {queue.error && previous.error && <p className="cf-field-hint">Delivery history could not be loaded.</p>}
      {!queue.loading && !previous.loading && !(queue.error && previous.error) && !current.length && !history.length &&
        <p className="cf-field-hint">No recent form email activity.</p>}
      {current.length > 0 && <DeliveryItems items={current} />}
      {history.length > 0 && <details><summary>Previous notification log</summary><DeliveryItems items={history} /></details>}
    </div>
  </section>;
}

const groupHelp = {
  Transactional: "Services for automated form emails. Saving a provider does not change the active sender.",
  Mailbox: "Use a supported mailbox for form email notifications.",
  Generic: "Use a custom SMTP relay if your provider is not listed above."
};

function providerStatus(id: string, data: Providers | undefined, state: State | undefined) {
  if (!data) return "Status unavailable";
  if (state?.needsAttention) return "Needs attention";
  if (data.activeProvider === id) return "Active";
  if (!state || state.available === false) return "Unavailable";
  return state.verified ? "Verified" : (state.saved || state.configured) ? "Saved" : "Not set up";
}

export function AdminSmtpProviders() {
  const providers = useSmtpAdminResource<Providers>("/api/admin/settings/smtp/providers");

  return <>
    {(providers.loading || providers.error) && <section className="cf-panel" aria-label="SMTP status">
      <AdminResult loading={providers.loading} error={providers.error} reload={providers.reload} empty="Provider status unavailable." icon="gear">{null}</AdminResult>
    </section>}
    {smtpProviderGroups.map((group) => <section key={group} className="cf-panel" aria-label={group + " email providers"}>
      <AdminPanelHeader title={group + " email providers"} icon="gear" />
      <div className="cf-panel-body cf-form-stack">
        <p className={styles.groupHint}>{groupHelp[group]}{group === "Transactional" && " Form submissions stay in the inbox even when email is off or delivery fails."}</p>
        <div className={styles.grid}>
          {smtpProviderCatalog.filter((provider) => provider.group === group).map((provider) => {
            const state = providers.data?.providers.find(({ id }) => id === provider.id);
            const status = providerStatus(provider.id, providers.data, state);
            const tone = status === "Active" || status === "Verified" ? "positive" : status === "Needs attention" ? "warning" : status === "Saved" ? "saved" : "neutral";
            return <Link key={provider.id} className={styles.card} href={"/admin/setting/smtp/" + provider.id} prefetch={false}>
              <span className={styles.brand} aria-hidden="true">
                {provider.logo ? <img src={"/admin-assets/smtp/" + provider.logo} alt="" /> : <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>}
              </span>
              <span className={styles.info}>
                <strong className={styles.name}>{provider.name}</strong>
                <small className={styles.status} data-tone={tone}>{status}</small>
              </span>
            </Link>;
          })}
        </div>
      </div>
    </section>)}
    <SmtpDeliveryHistory />
  </>;
}
