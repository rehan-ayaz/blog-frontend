import type { PoolClient } from "pg";
import { env } from "../config/env.js";
import { pool, query } from "../db/pool.js";
import { GoogleClient, GoogleError, googleEnabled, newOAuthState, openGoogleToken, sealGoogleToken, stateDigest } from "./client.js";
import { emptyGoogleConfig, googleServices, googleSettings, publicGoogleConfig, type GoogleConnectionSummary, type GoogleIntegrationSummary, type GoogleResource, type GoogleService, type GoogleSettings, type PublicGoogleConfig } from "./contracts.js";
import { applyWebsiteSettings } from "./website.js";
import { websiteSettings } from "./website-contracts.js";

import type { ReportDays } from "./reporting.js";

type Connection = {
  id: number;
  google_account_id: string;
  encrypted_refresh_token: string | null;
  refresh_token_expires_at: Date | null;
  status: GoogleConnectionSummary["status"];
};

type Attempt = { service: GoogleService; connection_revision: number };
type Operation = "discover" | "verify" | "configure" | "report";

function requireAvailable(service: GoogleService) {
  if (!googleEnabled[service]) throw new GoogleError("api_disabled", 409, "This Google API is disabled in the backend environment.");
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function lockIntegration(client: PoolClient, service: GoogleService) {
  const row = (await client.query<{ connection_revision: number; enabled: boolean }>(
    "SELECT connection_revision, enabled FROM google_integrations WHERE service = $1 FOR UPDATE", [service]
  )).rows[0];
  if (!row) throw new GoogleError("migration_required", 503, "Apply the database migrations to use Google integrations.");
  return row;
}

const selectConnection = (client: PoolClient, service: GoogleService) => client.query<Connection>(
  "SELECT id, google_account_id, encrypted_refresh_token, refresh_token_expires_at, status FROM google_oauth_connections WHERE service = $1", [service]
).then(({ rows }) => rows[0]);

async function record(client: PoolClient, service: GoogleService, actor: number, action: string, result: string) {
  await client.query("INSERT INTO google_integration_logs (service, actor_id, action, result) VALUES ($1,$2,$3,$4)", [service, actor, action, result]);
  await client.query(
    "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1,$2,'google_integration',$3,$4::jsonb)",
    [actor, `google.${action}`, service, JSON.stringify({ result })]
  );
}

async function removeSelection(client: PoolClient, service: GoogleService) {
  await client.query("DELETE FROM google_integration_settings WHERE service = $1", [service]);
  await client.query("DELETE FROM google_ad_placements WHERE service = $1", [service]);
  // Selected provider records reference the old connection and are cleared when it is replaced.
  await client.query("DELETE FROM google_oauth_connections WHERE service = $1", [service]);
}

const expiry = (seconds: number | undefined) => seconds ? new Date(Date.now() + seconds * 1000) : null;

function choose(items: GoogleResource[], id: string, label: string) {
  const item = items.find((choice) => choice.id === id);
  if (!item) throw new GoogleError("resource_not_available", 422, `Select an accessible ${label} from the connected Google account.`);
  return item;
}

function belongsToSite(property: string, siteUrl: URL) {
  if (property.startsWith("sc-domain:")) {
    const domain = property.slice(10).toLowerCase();
    return siteUrl.hostname === domain || siteUrl.hostname.endsWith(`.${domain}`);
  }
  if (!URL.canParse(property)) return false;
  const url = new URL(property);
  return url.origin === siteUrl.origin && (siteUrl.pathname === url.pathname || siteUrl.pathname.startsWith(url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`));
}

const siteOrigin = new URL(env.NEXT_PUBLIC_SITE_URL);

export class GoogleIntegrations {
  constructor(private readonly google = new GoogleClient()) {}

  async overview(): Promise<GoogleIntegrationSummary[]> {
    const { rows } = await query<{
      service: GoogleService; enabled: boolean; last_sync_at: string | null; last_verified_at: string | null;
      connection: GoogleConnectionSummary | null; preferences: unknown; activity: GoogleIntegrationSummary["activity"];
      selection: GoogleIntegrationSummary["selection"];
      website_settings: unknown; website_updated_at: string | null; website_check: GoogleIntegrationSummary["websiteCheck"];
    }>(`SELECT i.service, i.enabled, i.last_sync_at, i.last_verified_at, s.preferences, i.website_settings, i.website_updated_at, i.website_check,
              CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object(
                'googleAccountId', c.google_account_id, 'email', c.email, 'status', c.status, 'grantedScopes', c.granted_scopes,
                'connectedAt', c.connected_at, 'accessTokenExpiresAt', c.access_token_expires_at, 'lastTokenRefreshAt', c.last_token_refresh_at
              ) END AS connection,
              CASE
                WHEN g.service IS NOT NULL THEN jsonb_build_object('propertyType', g.property_type, 'verificationStatus', g.verification_status)
                WHEN ga.service IS NOT NULL THEN jsonb_build_object('analyticsAccountId', ga.account_id)
                WHEN a.service IS NOT NULL THEN jsonb_build_object('websiteState', a.website_state, 'remoteAutoAds', a.remote_auto_ads)
                WHEN m.service IS NOT NULL THEN jsonb_build_object('networkName', m.display_name)
              END AS selection,
              COALESCE((SELECT jsonb_agg(recent ORDER BY recent.finished_at DESC) FROM (
                SELECT operation, result, finished_at FROM google_sync_history h WHERE h.service = i.service ORDER BY finished_at DESC, id DESC LIMIT 5
              ) recent), '[]'::jsonb) AS activity
         FROM google_integrations i LEFT JOIN google_oauth_connections c USING (service)
         LEFT JOIN google_integration_settings s USING (service)
         LEFT JOIN google_search_console_properties g USING (service)
         LEFT JOIN google_analytics_properties ga USING (service)
         LEFT JOIN google_adsense_accounts a USING (service)
         LEFT JOIN google_ad_manager_accounts m USING (service)`);
    return googleServices.map((service) => {
      const row = rows.find((item) => item.service === service);
      const settings = googleSettings.safeParse(row?.preferences);
      const website = websiteSettings.safeParse(row?.website_settings);
      return {
        service,
        available: googleEnabled[service],
        enabled: row?.enabled ?? false,
        lastSyncAt: row?.last_sync_at ?? null,
        lastVerifiedAt: row?.last_verified_at ?? null,
        connection: row?.connection ?? null,
        settings: settings.success ? { ...settings.data, enabled: row?.enabled ?? false } : null,
        websiteSettings: website.success ? website.data : null,
        websiteUpdatedAt: row?.website_updated_at ?? null,
        websiteCheck: row?.website_check ?? null,
        selection: row?.selection ?? null,
        activity: row?.activity ?? []
      };
    });
  }

  async start(service: GoogleService, actor: number): Promise<string> {
    requireAvailable(service);
    const state = newOAuthState();
    await transaction(async (client) => {
      const integration = await lockIntegration(client, service);
      await client.query("DELETE FROM google_oauth_attempts WHERE expires_at <= NOW() OR (actor_id = $1 AND service = $2)", [actor, service]);
      await client.query(
        "INSERT INTO google_oauth_attempts (state_digest, service, actor_id, connection_revision, expires_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '10 minutes')",
        [stateDigest(state), service, actor, integration.connection_revision]
      );
    });
    return state;
  }

  async pending(state: string, actor: number): Promise<GoogleService | undefined> {
    return (await query<{ service: GoogleService }>(
      "SELECT service FROM google_oauth_attempts WHERE state_digest = $1 AND actor_id = $2 AND expires_at > NOW()",
      [stateDigest(state), actor]
    )).rows[0]?.service;
  }

  async finish(state: string, actor: number, code?: string): Promise<{ service?: GoogleService; result: string }> {
    const { rows: [attempt] } = await query<Attempt>(
      "DELETE FROM google_oauth_attempts WHERE state_digest = $1 AND actor_id = $2 AND expires_at > NOW() RETURNING service, connection_revision",
      [stateDigest(state), actor]
    );
    if (!attempt) return { result: "expired" };
    const { service } = attempt;
    if (!code) {
      await transaction((client) => record(client, service, actor, "connect", "consent_denied"));
      return { service, result: "denied" };
    }

    const result = await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(641082473)");
      const integration = await lockIntegration(client, service);
      if (attempt.connection_revision !== integration.connection_revision || !googleEnabled[service]) return "expired";
      try {
        const credentials = await this.google.exchange(service, code, state);
        const previous = await selectConnection(client, service);
        if (previous && previous.google_account_id !== credentials.profile.sub) await removeSelection(client, service);
        await client.query(`INSERT INTO google_oauth_connections
          (service, google_account_id, email, encrypted_refresh_token, access_token_expires_at, refresh_token_expires_at, granted_scopes, status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,'connected') ON CONFLICT (service) DO UPDATE SET
          google_account_id=EXCLUDED.google_account_id, email=EXCLUDED.email, encrypted_refresh_token=EXCLUDED.encrypted_refresh_token,
          access_token_expires_at=EXCLUDED.access_token_expires_at, refresh_token_expires_at=EXCLUDED.refresh_token_expires_at,
          granted_scopes=EXCLUDED.granted_scopes, status='connected', connected_at=NOW(), disconnected_at=NULL, last_token_refresh_at=NULL`, [
          service, credentials.profile.sub, credentials.profile.email, sealGoogleToken(credentials.refreshToken, service, credentials.profile.sub),
          expiry(credentials.token.expires_in), expiry(credentials.token.refresh_token_expires_in), credentials.grantedScopes
        ]);
        await client.query("UPDATE google_integrations SET enabled=FALSE, connection_revision=connection_revision+1, last_sync_at=NULL, last_verified_at=NULL, updated_at=NOW() WHERE service=$1", [service]);
        await record(client, service, actor, "connect", "success");
        return "connected";
      } catch (error) {
        if (!(error instanceof GoogleError)) throw error;
        await record(client, service, actor, "connect", error.code);
        return error.code === "consent_required" ? "consent_required" : "failed";
      }
    });
    return { service, result };
  }

  async disconnect(service: GoogleService, actor: number): Promise<void> {
    await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(641082473)");
      await lockIntegration(client, service);
      const connection = await selectConnection(client, service);
      await client.query("DELETE FROM google_oauth_attempts WHERE service = $1", [service]);
      await client.query("UPDATE google_integrations SET enabled=FALSE, connection_revision=connection_revision+1, last_verified_at=NULL, updated_at=NOW() WHERE service=$1", [service]);
      await client.query(`UPDATE google_oauth_connections SET status='disconnected', encrypted_refresh_token=NULL,
        access_token_expires_at=NULL, refresh_token_expires_at=NULL, disconnected_at=NOW() WHERE service=$1`, [service]);

      let result = "disconnected";
      if (connection?.encrypted_refresh_token) {
        const sibling = await client.query("SELECT 1 FROM google_oauth_connections WHERE google_account_id=$1 AND service<>$2 AND status='connected' LIMIT 1", [connection.google_account_id, service]);
        if (sibling.rowCount) result = "shared_google_grant_retained";
        else {
          const token = this.decrypt(connection, service);
          if (!token || !await this.google.revoke(token)) result = "google_revocation_unconfirmed";
        }
      }
      await record(client, service, actor, "disconnect", result);
    });
  }

  private decrypt(connection: Connection, service: GoogleService) {
    try { return openGoogleToken(connection.encrypted_refresh_token ?? "", service, connection.google_account_id); }
    catch { return null; }
  }

  private async withConnected<T>(service: GoogleService, actor: number, operation: Operation, work: (client: PoolClient, token: string, connection: Connection) => Promise<T>) {
    requireAvailable(service);
    const outcome = await transaction(async (client) => {
      await lockIntegration(client, service);
      const connection = await selectConnection(client, service);
      if (!connection || connection.status !== "connected") throw new GoogleError("not_connected", 409, "Connect a Google account to continue.");
      try {
        const refreshToken = this.decrypt(connection, service);
        if (!refreshToken || (connection.refresh_token_expires_at && connection.refresh_token_expires_at.getTime() <= Date.now())) {
          throw new GoogleError("invalid_grant", 409, "The stored Google authorization is unavailable. Reconnect the account.");
        }
        const token = await this.google.refresh(refreshToken);
        await client.query(`UPDATE google_oauth_connections SET access_token_expires_at=$2, last_token_refresh_at=NOW(),
          encrypted_refresh_token=COALESCE($3, encrypted_refresh_token), refresh_token_expires_at=COALESCE($4, refresh_token_expires_at) WHERE id=$1`, [
          connection.id, expiry(token.expires_in), token.refresh_token ? sealGoogleToken(token.refresh_token, service, connection.google_account_id) : null,
          expiry(token.refresh_token_expires_in)
        ]);
        const value = await work(client, token.access_token, connection);
        await client.query("UPDATE google_integrations SET last_sync_at=NOW() WHERE service=$1", [service]);
        if (operation !== "report") await client.query("INSERT INTO google_sync_history (service, actor_id, operation, result) VALUES ($1,$2,$3,'success')", [service, actor, operation]);
        return { value } as const;
      } catch (error) {
        if (!(error instanceof GoogleError)) throw error;
        const revoked = error.code === "invalid_grant";
        const invalidSelection = operation === "verify" && ["resource_not_available", "google_access_denied", "selection_mismatch"].includes(error.code);
        if (revoked) await client.query(`UPDATE google_oauth_connections SET status='reauthorization_required', encrypted_refresh_token=NULL,
          access_token_expires_at=NULL, refresh_token_expires_at=NULL WHERE id=$1`, [connection.id]);
        if (revoked || invalidSelection) {
          await client.query("UPDATE google_integrations SET enabled=FALSE, last_verified_at=NULL WHERE service=$1", [service]);
          await record(client, service, actor, "connection_invalidated", error.code);
        }
        if (operation !== "report") await client.query("INSERT INTO google_sync_history (service, actor_id, operation, result) VALUES ($1,$2,$3,$4)", [service, actor, operation, error.code]);
        return { error } as const;
      }
    });
    if ("error" in outcome) throw outcome.error;
    return outcome.value;
  }

  report(service: "search_console" | "ga4", actor: number, days: ReportDays) {
    return this.withConnected(service, actor, "report", async (client, token) => {
      const row = (await client.query<{ preferences: unknown; enabled: boolean; last_verified_at: Date | null }>(
        "SELECT s.preferences, i.enabled, i.last_verified_at FROM google_integrations i LEFT JOIN google_integration_settings s USING(service) WHERE i.service=$1", [service]
      )).rows[0];
      const settings = googleSettings.safeParse(row?.preferences);
      if (!settings.success || settings.data.service !== service || !row?.last_verified_at) {
        throw new GoogleError("report_setup_required", 409, "Select and verify a Google resource before viewing reports.");
      }
      if (!row.enabled) throw new GoogleError("report_paused", 409, "Enable this integration to view reports.");
      return this.google.report(settings.data, days, token);
    });
  }

  resources(service: GoogleService, actor: number, parent?: string) {
    return this.withConnected(service, actor, "discover", (_client, token) => this.google.resources(service, token, parent));
  }

  async disable(service: GoogleService, actor: number) {
    await transaction(async (client) => {
      await lockIntegration(client, service);
      await client.query("UPDATE google_integrations SET enabled=FALSE, updated_at=NOW() WHERE service=$1", [service]);
      await record(client, service, actor, "disable", "success");
    });
  }

  configure(settings: GoogleSettings, actor: number) {
    return this.withConnected(settings.service, actor, "configure", (client, token, connection) => this.save(client, settings, actor, connection.id, token));
  }

  verify(service: GoogleService, actor: number) {
    return this.withConnected(service, actor, "verify", async (client, token, connection) => {
      const row = (await client.query<{ preferences: unknown; enabled: boolean }>(`SELECT s.preferences, i.enabled FROM google_integrations i
        LEFT JOIN google_integration_settings s USING(service) WHERE i.service=$1`, [service])).rows[0];
      const settings = googleSettings.safeParse(row?.preferences);
      if (settings.success) {
        await this.save(client, { ...settings.data, enabled: row?.enabled ?? false }, actor, connection.id, token);
      } else {
        await this.google.resources(service, token);
        await client.query("UPDATE google_integrations SET last_verified_at=NOW() WHERE service=$1", [service]);
        await record(client, service, actor, "verify", "success");
      }
    });
  }

  private async save(client: PoolClient, settings: GoogleSettings, actor: number, connectionId: number, token: string) {
    const service = settings.service;
    const catalog = await this.google.resources(service, token);
    let unitPaths = new Map<string, string>();
    const check = (condition: unknown, message: string) => {
      if (!condition) throw new GoogleError("selection_mismatch", 422, message);
    };

    if (service === "search_console") {
      const property = choose(catalog, settings.propertyUrl, "Search Console property");
      check(!settings.enabled || belongsToSite(settings.propertyUrl, siteOrigin), "Select a Search Console property that covers the website URL.");
      const permission = property.permission ?? "";
      const verified = ["siteOwner", "siteFullUser", "siteRestrictedUser"].includes(permission);
      await client.query(`INSERT INTO google_search_console_properties (service, connection_id, property_url, property_type, verification_status, permission_level)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(service) DO UPDATE SET connection_id=EXCLUDED.connection_id,
        property_url=EXCLUDED.property_url, property_type=EXCLUDED.property_type, verification_status=EXCLUDED.verification_status, permission_level=EXCLUDED.permission_level`,
      [service, connectionId, property.id, property.id.startsWith("sc-domain:") ? "domain" : "url_prefix", verified ? "verified" : "unverified", permission]);
    } else if (service === "ga4") {
      const property = choose(catalog, settings.propertyId, "GA4 property");
      const stream = choose(await this.google.resources(service, token, property.id), settings.streamId, "GA4 web stream");
      check(stream.measurementId === settings.measurementId && property.accountId, "The Measurement ID must match the selected GA4 web stream.");
      await client.query(`INSERT INTO google_analytics_properties (service, connection_id, account_id, property_id, data_stream_id, measurement_id, stream_url)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(service) DO UPDATE SET connection_id=EXCLUDED.connection_id, account_id=EXCLUDED.account_id,
        property_id=EXCLUDED.property_id, data_stream_id=EXCLUDED.data_stream_id, measurement_id=EXCLUDED.measurement_id, stream_url=EXCLUDED.stream_url`,
      [service, connectionId, property.accountId, property.id, stream.id, settings.measurementId, stream.url ?? ""]);
    } else if (service === "adsense") {
      const account = choose(catalog, settings.accountId, "AdSense account");
      const site = choose(await this.google.resources(service, token, account.id), settings.websiteDomain, "AdSense website");
      check(settings.publisherId === `ca-${account.id}`, "The Publisher ID must match the selected AdSense account.");
      check(!settings.enabled || (siteOrigin.hostname === site.id || siteOrigin.hostname.endsWith(`.${site.id}`)), "Select an AdSense website that covers the configured site hostname.");
      check(!settings.enabled || site.state === "READY", "AdSense must approve the website before ads can be enabled.");
      check(!settings.enabled || settings.autoAds === site.autoAds, "Match the Auto Ads setting configured for this site in AdSense before enabling it.");
      check(!settings.enabled || settings.autoAds || settings.placements.length > 0, "Configure an ad placement or enable Auto Ads in AdSense.");
      await client.query(`INSERT INTO google_adsense_accounts (service, connection_id, account_id, publisher_id, website_domain, website_state, remote_auto_ads)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(service) DO UPDATE SET connection_id=EXCLUDED.connection_id, account_id=EXCLUDED.account_id,
        publisher_id=EXCLUDED.publisher_id, website_domain=EXCLUDED.website_domain, website_state=EXCLUDED.website_state, remote_auto_ads=EXCLUDED.remote_auto_ads`,
      [service, connectionId, account.id, settings.publisherId, site.id, site.state ?? "UNKNOWN", site.autoAds ?? false]);
    } else {
      const network = choose(catalog, settings.networkCode, "Ad Manager network");
      check(!settings.enabled || settings.placements.length > 0, "Add an ad placement before enabling Ad Manager.");
      const units = settings.placements.length ? await this.google.resources(service, token, network.id) : [];
      unitPaths = new Map(settings.placements.map((placement) => {
        const unit = choose(units, placement.unitId, "Ad Manager ad unit");
        check(unit.path && unit.sizes?.some(({ width, height }) => width === placement.width && height === placement.height), "Use an ad size supported by the selected Ad Manager unit.");
        return [unit.id, unit.path!];
      }));
      await client.query(`INSERT INTO google_ad_manager_accounts (service, connection_id, network_code, display_name)
        VALUES ($1,$2,$3,$4) ON CONFLICT(service) DO UPDATE SET connection_id=EXCLUDED.connection_id,
        network_code=EXCLUDED.network_code, display_name=EXCLUDED.display_name`, [service, connectionId, network.id, network.label]);
    }

    if (service === "adsense" || service === "ad_manager") {
      await client.query("DELETE FROM google_ad_placements WHERE service=$1", [service]);
      for (const placement of settings.placements) {
        await client.query("INSERT INTO google_ad_placements (service, connection_id, position, unit_id, unit_path, width, height) VALUES ($1,$2,$3,$4,$5,$6,$7)",
          [service, connectionId, placement.position, placement.unitId, unitPaths.get(placement.unitId) ?? null, placement.width, placement.height]);
      }
    }

    await client.query(`INSERT INTO google_integration_settings (service, connection_id, preferences, updated_by) VALUES ($1,$2,$3::jsonb,$4)
      ON CONFLICT(service) DO UPDATE SET connection_id=EXCLUDED.connection_id, preferences=EXCLUDED.preferences, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
    [service, connectionId, JSON.stringify(settings), actor]);
    await client.query("UPDATE google_integrations SET enabled=$2, last_verified_at=NOW(), updated_at=NOW() WHERE service=$1", [service, settings.enabled]);
    await record(client, service, actor, "settings_verified", "success");
  }

  async siteConfig(): Promise<PublicGoogleConfig> {
    const available = googleServices.filter((service) => googleEnabled[service]);
    const { rows } = await query<{ service: GoogleService; preferences: unknown; website_state: string | null; remote_auto_ads: boolean | null; placements: unknown[] }>(
      `SELECT i.service, s.preferences, a.website_state, a.remote_auto_ads, COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'provider', p.service, 'position', p.position, 'width', p.width, 'height', p.height,
        'slot', p.unit_id, 'path', p.unit_path) ORDER BY p.position) FROM google_ad_placements p
        WHERE p.service=i.service AND p.connection_id=c.id), '[]'::jsonb) AS placements
       FROM google_integrations i JOIN google_oauth_connections c USING(service)
       JOIN google_integration_settings s ON s.service=i.service AND s.connection_id=c.id
       LEFT JOIN google_adsense_accounts a ON a.service=i.service AND a.connection_id=c.id
       WHERE i.enabled AND i.last_verified_at IS NOT NULL AND i.service=ANY($1::text[]) AND c.status='connected'
       AND (c.refresh_token_expires_at IS NULL OR c.refresh_token_expires_at > NOW())`,
      [available]
    );
    const config: PublicGoogleConfig = { ...emptyGoogleConfig, placements: [] };
    for (const row of rows) {
      const parsed = googleSettings.safeParse(row.preferences);
      if (!parsed.success || parsed.data.service !== row.service) continue;
      const settings = parsed.data;
      if (settings.service === "search_console" && belongsToSite(settings.propertyUrl, siteOrigin)) config.searchConsoleVerification = settings.verificationToken || null;
      if (settings.service === "ga4") config.analytics = { measurementId: settings.measurementId, sendPageViews: settings.sendPageViews };
      if (settings.service === "adsense") {
        if (row.website_state !== "READY" || settings.autoAds !== row.remote_auto_ads || (!settings.autoAds && !row.placements.length)) continue;
        if (siteOrigin.hostname !== settings.websiteDomain && !siteOrigin.hostname.endsWith(`.${settings.websiteDomain}`)) continue;
        config.adsense = { publisherId: settings.publisherId, autoAds: settings.autoAds };
      }
      const placements = publicGoogleConfig.shape.placements.safeParse(row.placements);
      if (placements.success) config.placements.push(...placements.data);
    }
    const website = await query<{ website_settings: unknown }>("SELECT website_settings FROM google_integrations WHERE website_settings IS NOT NULL");
    for (const row of website.rows) {
      const parsed = websiteSettings.safeParse(row.website_settings);
      if (parsed.success) applyWebsiteSettings(config, parsed.data);
    }
    return config;
  }
}
