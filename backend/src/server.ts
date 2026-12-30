import { env } from "./config/env.js";
import { buildApp } from "./app.js";
import { startScheduledPublishing } from "./scheduled-publishing.js";

async function start(): Promise<void> {
  const app = await buildApp();
  if (env.SCHEDULED_PUBLISHING_ENABLED) startScheduledPublishing(app);
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  console.log(`ContentFlow Fastify API listening on http://localhost:${env.PORT}`);
}

start().catch((err) => {
  const code = err instanceof Error && "code" in err && typeof err.code === "string" ? ` (${err.code})` : "";
  console.error(`Failed to start Fastify server${code}.`);
  process.exit(1);
});
