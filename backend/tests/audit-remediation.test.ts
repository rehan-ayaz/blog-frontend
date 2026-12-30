import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { cache } from "../src/cache/redis.js";
import { codeManagerRoutes } from "../src/routes/code-manager.js";
import { signAccessToken } from "../src/utils/crypto.js";
import { pool, query } from "../src/db/pool.js";
import { afterCommit } from "../src/db/transaction-context.js";
import { atomicMutation } from "../src/utils/atomic-mutation.js";
import { escapeCsvCell } from "../src/utils/csv.js";
import { sanitizeBlogHtml } from "../src/utils/sanitize.js";

test("CSV exports preserve quotes, separators and line breaks while neutralizing formulas", () => {
  for (const value of ["=1+1", "+SUM(A1)", "-1+1", "@SUM(A1)", " \t=1", "\uFEFF=1", "\rformula", "\nformula"]) {
    assert.ok(escapeCsvCell(value).startsWith('"\''));
  }
  assert.equal(escapeCsvCell('Group, "Friends"\nSecond line'), '"Group, ""Friends""\nSecond line"');
  assert.equal(escapeCsvCell("normal@example.test"), '"normal@example.test"');
  assert.equal(escapeCsvCell(null), '""');
});

test("the actual active-snippet route commits its revision and audit before invalidating either cache", async t => {
  const events: string[] = [];
  const db = async (sql: string) => {
    events.push(sql);
    if (sql.startsWith("SELECT name, email, role")) return { rows: [{ name: "Fixture", email: "fixture@example.test", role: "admin" }] };
    if (sql.includes("INSERT INTO code_snippets")) return { rows: [{ id: 1, name: "Fixture CSS" }] };
    if (sql.includes("MAX(version)")) return { rows: [{ max_ver: 0 }] };
    if (sql.startsWith("SELECT name FROM users")) return { rows: [{ name: "Fixture" }] };
    return { rows: [] };
  };
  t.mock.method(pool, "query", db);
  t.mock.method(pool, "connect", async () => ({ query: db, release() {} }));
  t.mock.method(cache, "bumpVersion", async () => { events.push("cache"); return 1; });
  t.mock.method(globalThis, "fetch", async () => { events.push("next refresh"); return new Response("{}", { status: 200 }); });
  const app = Fastify();
  t.after(() => app.close());
  await app.register(cookie);
  await app.register(codeManagerRoutes);
  const token = await signAccessToken({ sub: "1", name: "Fixture", email: "fixture@example.test", role: "admin" });
  const response = await app.inject({ method: "POST", url: "/api/admin/code-manager/snippets", headers: { authorization: "Bearer " + token },
    payload: { name: "Fixture CSS", code_type: "css", code_content: "body { color: red; }", status: "active" } });
  assert.equal(response.statusCode, 201, response.body);
  const committed = events.indexOf("COMMIT");
  assert.ok(committed > events.findIndex(sql => sql.includes("INSERT INTO code_snippet_revisions")));
  assert.ok(events.indexOf("cache") > committed);
  assert.ok(events.indexOf("next refresh") > committed);
});

test("rich content keeps supported RGB colors and rejects trailing CSS payloads", () => {
  for (const color of ["rgb(10, 20, 30)", "rgba(10, 20, 30, 0.5)", "rgb(10 20 30 / 50%)", "#123abc"]) {
    assert.match(sanitizeBlogHtml(`<p style="color:${color}">Text</p>`), /style="color:/);
  }
  assert.doesNotMatch(sanitizeBlogHtml('<p style="color:rgb(1,2,3)garbage">Text</p>'), /style=/);
});

test("atomic mutations commit related writes before cache refresh and response, and roll back failures", async t => {
  const events: string[] = [];
  t.mock.method(pool, "connect", async () => ({
    async query(sql: string) { events.push(sql); return { rows: [{ id: 1 }], rowCount: 1 }; },
    release() { events.push("release"); }
  }));
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  app.post("/save", atomicMutation(async (_req, reply) => {
    await query("post");
    await query("tags");
    await query("revision");
    await afterCommit(async () => { events.push("cache"); });
    return reply.code(201).send({ saved: true });
  }));
  app.post("/failure", atomicMutation(async () => {
    await query("post");
    await afterCommit(async () => { events.push("unexpected cache"); });
    throw new Error("revision failed");
  }));
  const saved = await app.inject({ method: "POST", url: "/save" });
  assert.equal(saved.statusCode, 201);
  assert.deepEqual(saved.json(), { saved: true });
  assert.deepEqual(events, ["BEGIN", "post", "tags", "revision", "COMMIT", "release", "cache"]);
  events.length = 0;
  const failed = await app.inject({ method: "POST", url: "/failure" });
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(events, ["BEGIN", "post", "ROLLBACK", "release"]);
});
