import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { cache } from "../cache/redis.js";
import {
  defaultOptimizerSettings, optimizerActions, optimizerSettingsSchema,
  type OptimizerAction, type OptimizerCounts, type OptimizerSettings,
} from "../database-optimizer.js";
import { pool, query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { invalidateNextCache } from "../utils/revalidate.js";
import { archivedAuditLogCount, cleanArchivedAuditLogs } from "../audit-log-cleanup.js";

const endpoint = "/api/admin/database-optimizer";
const settingsKey = "database_optimizer";
const lockId = 641082488;
const access = { preHandler: [authenticate, requireRole(["admin"])] };
const commandSchema = z.strictObject({
  action: z.enum(optimizerActions),
  confirmed: z.literal(true),
  expectedDatabaseCount: z.number().int().min(0).max(2147483647),
  revision: z.string().max(80).nullable(),
});
const settingsUpdateSchema = z.strictObject({
  settings: optimizerSettingsSchema,
  revision: z.string().max(80).nullable(),
});
const unsupported = {
  orphanedPostMeta: "Post metadata is stored on posts. This CMS has no separate post meta table.",
  trackbacks: "This CMS does not store trackbacks or pingbacks.",
} as const;


type CandidateAction = "revisions" | "autoDrafts" | "trashedPosts" | "spamComments" | "trashedComments";
type CandidateCounts = Record<CandidateAction, number>;
const candidateActions: CandidateAction[] = ["revisions", "autoDrafts", "trashedPosts", "spamComments", "trashedComments"];
const rankRevisions = `
  SELECT id, post_id, created_at,
    row_number() OVER (PARTITION BY post_id ORDER BY created_at DESC, id DESC) AS position
  FROM public.post_revisions`;
const staleRevision = `($1::integer = 0 OR position > $1)
  AND ($2::integer = 0 OR created_at < now() - make_interval(days => $2))`;
const oldAutoPost = "status IN ('auto-draft', 'auto_draft') AND updated_at < now() - interval '7 days' AND published_at IS NULL";
const oldAutoPage = "status IN ('auto-draft', 'auto_draft') AND updated_at < now() - interval '7 days'";

// Fail closed: these are the only inbound FK relationships that have been
// reviewed. A new relationship or deletion trigger requires another review.
async function assertReviewedRelationships(db: Pick<PoolClient, "query">) {
  const { rows } = await db.query<{ child: string; parent: string; definition: string }>(`
    SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE contype = 'f' AND confrelid IN
      ('public.posts'::regclass,'public.pages'::regclass,'public.comments'::regclass,'public.post_revisions'::regclass)
  `);
  const reviewed = new Set([
    "comments|comments|FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE",
    "pages|pages|FOREIGN KEY (parent_id) REFERENCES pages(id) ON DELETE SET NULL",
    "page_revisions|pages|FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE",
    "analytics_events|posts|FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE SET NULL",
    "comments|posts|FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE",
    "post_revisions|posts|FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE",
    "post_tags|posts|FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE",
  ]);
  if (rows.some(r => !reviewed.has([r.child, r.parent, r.definition].join("|")))) throw new Error("Unreviewed cleanup database relationship");
  const trigger = await db.query(`
    SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D' AND (tgtype & 8) <> 0
    AND tgrelid IN ('public.posts'::regclass,'public.pages'::regclass,'public.comments'::regclass,'public.post_revisions'::regclass)
    LIMIT 1`);
  if (trigger.rowCount) throw new Error("Unreviewed deletion trigger");
}

const postSafe = `
  NOT EXISTS (SELECT 1 FROM public.post_revisions r WHERE r.post_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM public.comments c WHERE c.post_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM public.post_tags t WHERE t.post_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM public.analytics_events a WHERE a.post_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM public.menu_items m WHERE (m.content_type = 'post' AND m.content_ref_id = p.id)
    OR strpos(m.url, '/blog/' || p.slug) > 0)
  AND NOT EXISTS (SELECT 1 FROM public.settings s WHERE s.key = 'homepage' AND
    (jsonb_path_exists(s.value, '$.** ? (@ == $id)', jsonb_build_object('id', p.id))
    OR strpos(s.value::text, '/blog/' || p.slug) > 0))
  AND NOT EXISTS (SELECT 1 FROM public.code_snippets cs WHERE cs.target_scope = 'selected_pages'
    AND strpos(cs.target_rules::text, p.slug) > 0)
  AND NOT EXISTS (SELECT 1 FROM public.redirects rd WHERE strpos(rd.old_path, '/blog/' || p.slug) > 0
    OR strpos(rd.new_path, '/blog/' || p.slug) > 0)
`;
const pageSafe = `
  p.slug <> 'home'
  AND NOT EXISTS (SELECT 1 FROM public.pages c WHERE c.parent_id = p.id)
  -- Preserve page revision history just as post revision history is protected.
  AND NOT EXISTS (SELECT 1 FROM public.page_revisions r WHERE r.page_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM public.menu_items m WHERE (m.content_type = 'page' AND m.content_ref_id = p.id)
    OR strpos(m.url, '/' || p.slug) > 0)
  AND NOT EXISTS (SELECT 1 FROM public.settings s WHERE s.key = 'homepage' AND
    (s.value #>> '{sidebar,newsletter,privacySlug}' = p.slug OR strpos(s.value::text, '/' || p.slug) > 0))
  AND NOT EXISTS (SELECT 1 FROM public.code_snippets cs WHERE cs.target_scope = 'selected_pages'
    AND strpos(cs.target_rules::text, p.slug) > 0)
  AND NOT EXISTS (SELECT 1 FROM public.redirects rd WHERE strpos(rd.old_path, '/' || p.slug) > 0
    OR strpos(rd.new_path, '/' || p.slug) > 0)
`;
// Conservative comment cleanup: retain every parent with a child. No active
// replies are reparented or cascaded. Parents can become eligible on later runs.
const candidatesSql = `
  SELECT 'revisions' AS action, 'revision' AS kind, id, (${staleRevision}) AS eligible
  FROM (${rankRevisions}) ranked
  UNION ALL
  SELECT CASE WHEN p.status = 'trash' THEN 'trashedPosts' ELSE 'autoDrafts' END,
    'post', p.id, (${postSafe})
  FROM public.posts p WHERE p.status = 'trash' OR (${oldAutoPost})
  UNION ALL
  SELECT CASE WHEN p.status = 'trash' THEN 'trashedPosts' ELSE 'autoDrafts' END,
    'page', p.id, (${pageSafe})
  FROM public.pages p WHERE p.status = 'trash' OR (${oldAutoPage})
  UNION ALL
  SELECT CASE WHEN c.status = 'spam' THEN 'spamComments' ELSE 'trashedComments' END,
    'comment', c.id, NOT EXISTS (SELECT 1 FROM public.comments child WHERE child.parent_id = c.id)
  FROM public.comments c WHERE c.status IN ('spam','trash')
`;
async function savedSettings(db: Pick<PoolClient, "query"> = pool) {
  const { rows } = await db.query<{ value: unknown; revision: string }>(
    "SELECT value, updated_at::text AS revision FROM public.settings WHERE key = $1", [settingsKey],
  );
  const row = rows[0];
  return { settings: row ? optimizerSettingsSchema.parse(row.value) : defaultOptimizerSettings, revision: row?.revision ?? null };
}

async function maintenanceTables(db: Pick<PoolClient, "query"> = pool) {
  const version = Number((await db.query<{ version: string }>("SELECT current_setting('server_version_num') AS version")).rows[0]?.version);
  const privilege = version >= 170000 ? "OR has_table_privilege(c.oid, 'MAINTAIN')" : "";
  // Identifiers are quoted by PostgreSQL and come only from this database's catalog.
  const { rows } = await db.query<{ name: string }>(`
    SELECT format('%I.%I', n.nspname, c.relname) AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_database d ON d.datname = current_database()
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND NOT EXISTS (SELECT 1 FROM pg_depend dep WHERE dep.classid = 'pg_class'::regclass
        AND dep.objid = c.oid AND dep.deptype = 'e')
      AND (pg_has_role(c.relowner, 'USAGE') OR pg_has_role(d.datdba, 'USAGE') ${privilege})
    ORDER BY c.relname`);
  return rows.map(row => row.name);
}


async function databaseCounts(settings: OptimizerSettings, db: Pick<PoolClient, "query"> = pool) {
  await assertReviewedRelationships(db);
  const { rows } = await db.query<{ action: CandidateAction; eligible: number; skipped: number }>(`
    SELECT action, count(*) FILTER (WHERE eligible)::int AS eligible,
      count(*) FILTER (WHERE NOT eligible OR eligible IS NULL)::int AS skipped
    FROM (${candidatesSql}) candidates GROUP BY action
  `, [settings.maxRevisions, settings.maxAgeDays]);
  const counts = Object.fromEntries(candidateActions.map(action => [action, 0])) as CandidateCounts;
  const skipped = { ...counts };
  for (const row of rows) { counts[row.action] = row.eligible; skipped[row.action] = row.skipped; }
  return { counts, skipped };
}

async function audit(client: PoolClient, userId: number, action: string, details: unknown) {
  await client.query(
    "INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, $2, 'database_optimizer', $3, $4::jsonb)",
    [userId, action, settingsKey, JSON.stringify(details)],
  );
}


async function cleanDatabase(client: PoolClient, action: OptimizerAction, settings: OptimizerSettings, expectedDatabaseCount: number) {
  // Lock the reviewed dependencies before taking the selection snapshot so a
  // concurrent insert cannot turn a safe deletion into a cascade.
  await client.query(`LOCK TABLE public.posts, public.pages, public.comments, public.post_revisions,
    public.post_tags, public.page_revisions, public.analytics_events, public.menu_items, public.settings,
    public.code_snippets, public.redirects IN SHARE ROW EXCLUSIVE MODE`);
  await assertReviewedRelationships(client);
  const { rows: [preview] } = await client.query<{ eligible: number }>(`
    SELECT count(*)::int AS eligible FROM (${candidatesSql}) candidates
    WHERE eligible AND ($3::text = 'cleanAll' OR action = $3)
  `, [settings.maxRevisions, settings.maxAgeDays, action]);
  if (preview?.eligible !== expectedDatabaseCount) return null;
  const { rows: [result] } = await client.query<{ removed: number; skipped: number; publicContentChanged: boolean }>(`
    WITH selected AS MATERIALIZED (
      SELECT * FROM (${candidatesSql}) candidates WHERE $3::text = 'cleanAll' OR action = $3
    ), revisions AS (
      DELETE FROM public.post_revisions WHERE id IN (SELECT id FROM selected WHERE kind = 'revision' AND eligible)
      RETURNING id
    ), posts AS (
      DELETE FROM public.posts WHERE id IN (SELECT id FROM selected WHERE kind = 'post' AND eligible)
      RETURNING id
    ), pages AS (
      DELETE FROM public.pages WHERE id IN (SELECT id FROM selected WHERE kind = 'page' AND eligible)
      RETURNING id
    ), comments AS (
      DELETE FROM public.comments WHERE id IN (SELECT id FROM selected WHERE kind = 'comment' AND eligible)
      RETURNING id
    ) SELECT
      ((SELECT count(*) FROM revisions) + (SELECT count(*) FROM posts) + (SELECT count(*) FROM pages) + (SELECT count(*) FROM comments))::int AS removed,
      (SELECT count(*) FROM selected WHERE NOT eligible OR eligible IS NULL)::int AS skipped,
      (EXISTS (SELECT 1 FROM posts) OR EXISTS (SELECT 1 FROM pages) OR EXISTS (SELECT 1 FROM comments)) AS "publicContentChanged"
  `, [settings.maxRevisions, settings.maxAgeDays, action]);
  return result!;
}

export async function databaseOptimizerRoutes(app: FastifyInstance) {
  app.get(endpoint, access, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    try {
      const saved = await savedSettings();
      const [db, tables, transients, archivedAuditLogs] = await Promise.all([
        databaseCounts(saved.settings), maintenanceTables(),
        cache.maintainResponseCache("count").catch(() => ({
          expired: 0, total: 0, partial: true,
        })),
        archivedAuditLogCount(pool),
      ]);
      return {
        ...saved, unsupported,
        cachePartial: transients.partial === true,
        counts: {
          ...db.counts, orphanedPostMeta: 0, trackbacks: 0, expiredTransients: transients.expired,
          allTransients: transients.total, optimizeTables: tables.length,
          archivedAuditLogs,
          cleanAll: Object.values(db.counts).reduce((sum, value) => sum + value, 0) + transients.total,
        } satisfies OptimizerCounts,
        skipped: { ...db.skipped, cleanAll: Object.values(db.skipped).reduce((sum, value) => sum + value, 0) },
      };
    } catch (error) {
      req.log.error({ code: (error as { code?: string })?.code }, "Could not read database optimizer counts");
      return reply.code(503).send({ error: "Could not load database maintenance counts." });
    }
  });

  app.put(endpoint, access, async (req, reply) => {
    const input = settingsUpdateSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: "Enter whole numbers from 0–100 revisions and 0–600 days." });
    const saved = await query<{ revision: string }>(`
      WITH gate AS (SELECT pg_try_advisory_xact_lock($5::bigint) AS acquired), changed AS (
        INSERT INTO public.settings (key, value, updated_at, is_encrypted)
        SELECT $1::text, $2::jsonb, clock_timestamp(), FALSE
        FROM gate WHERE acquired AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM public.settings WHERE key = $1::text))
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = clock_timestamp()
        WHERE settings.updated_at::text = $3
        RETURNING updated_at::text AS revision
      ), event AS (
        INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details)
        SELECT $4::int, 'settings.database_optimizer', 'database_optimizer', $1::text, $2::jsonb FROM changed
      )
      SELECT revision FROM changed
    `, [settingsKey, JSON.stringify(input.data.settings), input.data.revision, Number(req.authUser!.sub), lockId]);
    if (!saved.rows[0]) return reply.code(409).send({ error: "Settings changed or maintenance is running. Refresh before saving." });
    return { settings: input.data.settings, revision: saved.rows[0].revision };
  });

  app.post(endpoint + "/run", { ...access, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const input = commandSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: "Choose an action and confirm it before running." });
    const { action, revision, expectedDatabaseCount } = input.data;
    if (action in unsupported) return reply.code(422).send({ error: unsupported[action as keyof typeof unsupported] });
    const actor = Number(req.authUser!.sub);
    const client = await pool.connect();
    let locked = false;
    let releaseError = false;
    let committed = false;
    let removed = 0;
    let optimized = 0;
    let skipped = 0;
    const errors: string[] = [];
    try {
      locked = (await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [lockId])).rows[0]?.locked === true;
      if (!locked) return reply.code(409).send({ error: "Another database maintenance action is running." });

      if (action === "cleanAll" || action === "allTransients") {
        const inventory = await cache.maintainResponseCache("count");
        if (inventory.partial) return reply.code(503).send({ error: "Response-cache inventory unavailable. No cleanup was run." });
      }
      if (action === "optimizeTables") {
        const tables = await maintenanceTables(client);
        if (tables.length) {
          // VACUUM cannot run inside a transaction. Avoid VACUUM FULL and table truncation during ordinary maintenance.
          releaseError = true;
          await client.query("SET lock_timeout = '2s'");
          await client.query("SET statement_timeout = '25s'");
          for (const table of tables) {
            try {
              await client.query(`VACUUM (ANALYZE, TRUNCATE FALSE) ${table}`);
              optimized++;
            } catch {
              skipped++;
              errors.push(`Could not optimize ${table}; skipped safely.`);
            }
          }

        }
      } else if (action !== "allTransients" && action !== "expiredTransients") {
        await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        try {
          await client.query("SET LOCAL lock_timeout = '2s'");
          await client.query("SET LOCAL statement_timeout = '20s'");
          const current = await savedSettings(client);
          if (current.revision !== revision && (action === "revisions" || action === "cleanAll")) {
            await client.query("ROLLBACK");
            return reply.code(409).send({ error: "Revision settings changed. Refresh the counts and confirm again." });
          }
          const result = action === "archivedAuditLogs"
            ? await cleanArchivedAuditLogs(client, expectedDatabaseCount)
            : await cleanDatabase(client, action, current.settings, expectedDatabaseCount);
          if (!result) {
            await client.query("ROLLBACK");
            return reply.code(409).send({ error: "Eligible records changed. Refresh counts and confirm again. No cleanup was run." });
          }
          removed = result.removed;
          skipped = result.skipped;
          await audit(client, actor, "database_optimizer.cleanup", { action, removed, skipped,
            ...("removedIds" in result ? {removedRecordIds:result.removedIds} : {}) });
          await client.query("COMMIT");
          committed = true;
          if (result.publicContentChanged) await invalidateNextCache({ scope: "global" });
        } catch (error) {
          if (!committed) {
            await client.query("ROLLBACK").catch(() => { releaseError = true; });
            removed = 0;
            skipped = 0;
          }
          throw error;
        }
      }

      if (action === "cleanAll" || action === "allTransients" || action === "expiredTransients") {
        const transient = await cache.maintainResponseCache(action === "expiredTransients" ? "expired" : "all");
        removed += transient.removed;
        skipped += transient.skipped;
        errors.push(...transient.errors);
        if (action !== "expiredTransients") {
          // Delete only reviewed response-cache entries; do not rotate or clear other cache keys.
          await invalidateNextCache({ scope: "global" });
        }
        await audit(client, actor, "database_optimizer.cache_cleanup", { action, removed: transient.removed, skipped: transient.skipped, errors: transient.errors });
      }
      if (action === "optimizeTables") await audit(client, actor, "database_optimizer.optimize", { optimized, skipped, errors });
      return { removed, optimized, skipped, errors };
    } catch (error) {
      req.log.error({ action, code: (error as { code?: string })?.code }, "Database optimizer action stopped");
      return reply.code(503).send({
        error: committed || removed || optimized
          ? `Maintenance stopped after removing ${removed} records and optimizing ${optimized} tables. Refresh the counts before retrying.`
          : "Maintenance could not finish. Refresh the counts before retrying.", removed: committed ? removed : 0, optimized, skipped, errors: ["Maintenance stopped; refresh counts before retrying."],
      });
    } finally {
      if (locked) await client.query("SELECT pg_advisory_unlock($1)", [lockId]).catch(() => { releaseError = true; });
      client.release(releaseError);
    }
  });
}
