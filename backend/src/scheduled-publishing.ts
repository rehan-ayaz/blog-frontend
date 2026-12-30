import type { FastifyInstance } from "fastify";
import { query } from "./db/pool.js";
import { refreshPublicContent } from "./utils/revalidate.js";

// A single statement locks eligible rows and changes their state atomically.
export async function publishDuePosts(): Promise<number> {
  const result = await query(
    "WITH due AS (SELECT id FROM posts WHERE status = 'scheduled' AND published_at <= NOW() " +
    "ORDER BY published_at, id LIMIT 50 FOR UPDATE SKIP LOCKED) " +
    "UPDATE posts p SET status = 'published', updated_at = NOW() FROM due " +
    "WHERE p.id = due.id AND p.status = 'scheduled' RETURNING p.id"
  );
  const published = result.rowCount ?? 0;
  if (published > 0) await refreshPublicContent();
  return published;
}

export function startScheduledPublishing(app: FastifyInstance, intervalMs = 15_000): void {
  let running: Promise<unknown> | undefined;
  let stopping = false;
  function tick() {
    if (running || stopping) return;
    running = publishDuePosts()
      .then((count) => { if (count) app.log.info({ count }, "Published scheduled posts"); })
      .catch(() => { app.log.error("Scheduled publishing failed; it will retry"); })
      .finally(() => { running = undefined; });
  }
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  app.addHook("onClose", async () => {
    stopping = true;
    clearInterval(timer);
    await running;
  });
  tick();
}
