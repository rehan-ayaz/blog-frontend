import { AdminPanelHeader, AdminStatus } from "./AdminPage";

type Service = "search_console" | "ga4";

export function GoogleConnectionSetup({ service, onRefresh }: { service: Service; onRefresh: () => void }) {
  const searchConsole = service === "search_console";
  const apiName = searchConsole ? "Search Console API" : "Google Analytics Admin API";
  const apiId = searchConsole ? "searchconsole.googleapis.com" : "analyticsadmin.googleapis.com";
  const flag = searchConsole ? "GOOGLE_SEARCH_CONSOLE_API_ENABLED=true" : "GA4_API_ENABLED=true";
  return <section className="cf-panel" aria-label="Google connection setup">
    <AdminPanelHeader title="Google Account Setup" icon="integrations" />
    <div className="cf-panel-body cf-form-stack">
      <div><AdminStatus value="not configured" label="OAuth setup required" /></div>
      <p>Set up Google sign-in to connect an account. Website setup below can be used independently.</p>
      <details className="cf-google-setup-options">
        <summary className="cf-cell-title">Set up Google sign-in</summary>
        <div className="cf-form-stack">
          <ol>
            <li>In Google Cloud, enable the {apiName} and create a Web application OAuth client.</li>
            <li>Register the backend&apos;s exact redirect URL, ending in <code>/api/admin/google/oauth/callback</code>.</li>
            <li>Set <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>GOOGLE_REDIRECT_URI</code>, and <code>{flag}</code> on the backend, then restart or redeploy it.</li>
          </ol>
          <p>Keep the OAuth client secret on the server. A regular API key does not connect a Google account.</p>
          <div className="cf-actions">
            <a className="cf-button cf-button-small" href={`https://console.cloud.google.com/apis/library/${apiId}`} target="_blank" rel="noopener noreferrer">Open {apiName} setup</a>
            <button type="button" className="cf-button cf-button-small" onClick={onRefresh}>Recheck availability</button>
          </div>
        </div>
      </details>
    </div>
  </section>;
}

export function GoogleConnectionStatus({ name, enabled, busy, available, onToggle, onDisconnect }: {
  name: string; enabled: boolean; busy: boolean; available: boolean; onToggle: (enabled: boolean) => void; onDisconnect: () => void;
}) {
  return <section className="cf-panel" aria-label={`${name} connection`}>
    <AdminPanelHeader title="Google Account" icon="integrations" />
    <div className="cf-panel-body cf-form-stack">
      <div><AdminStatus value="connected" label={enabled ? "Connected" : "Connected · Paused"} /></div>
      <div className="cf-actions">
        <label className="cf-check">
          <input className="cf-check-input" type="checkbox" role="switch" checked={enabled} disabled={busy || (!available && !enabled)}
            onChange={(event) => onToggle(event.currentTarget.checked)} />
          Enable {name}
        </label>
        <button type="button" className="cf-button cf-button-danger" disabled={busy} onClick={onDisconnect}>Disconnect account</button>
      </div>
      {!available && <p className="cf-list-count">Google sign-in configuration is unavailable on the server.</p>}
    </div>
  </section>;
}
