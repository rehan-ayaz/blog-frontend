import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { Client } from "pg";
import sharp from "sharp";
import { postFieldCatalog, postFieldPermission } from "../src/utils/cms-post-fields.js";

const rawTestDsn = process.env.CMS_API_TEST_DATABASE_URL;
const preinstalledTestDatabase = rawTestDsn && URL.canParse(rawTestDsn) ? new URL(rawTestDsn) : undefined;
const labOnly = preinstalledTestDatabase &&
  ["127.0.0.1", "localhost"].includes(preinstalledTestDatabase.hostname) &&
  preinstalledTestDatabase.port === "5433" &&
  /^\/contentflow_qa_\d{14}$/.test(preinstalledTestDatabase.pathname);
const randomHex = () => randomBytes(32).toString("hex");

const compareStatus = (actual: number, expected: number | number[], label: string) => {
  assert.ok((typeof expected === "number" ? [expected] : expected).includes(actual), label + ": HTTP " + actual);
};

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type Key = { id: string; name: string; status: string; permissions: string[]; last_used_at: string | null };
type KeyWithSecret = { key: Key; secret: string };
type RecordId = string | number;
type Post = { id: RecordId; slug: string; title: string; status: string; published_at: string | null; featured_image?: string; content_html: string; category_id: number | null };
type Page<T> = { items: T[]; total: number; page: number; limit: number };

const v1 = "/api/v1";
const keysUrl = "/api/admin/api-keys";
const validPng = (await sharp({create:{width:2,height:2,channels:4,background:"#123456"}}).png().toBuffer()).toString("base64");

/**
 * Run only with CMS_API_TEST_DATABASE_URL pointing to the loopback QA fixture
 * database. Migrations apply to a newly created, randomly named database only.
 */
test("CMS API Management lifecycle, permissions, content, rate limits and logs (isolated PostgreSQL)", {
  skip: labOnly ? false : "Set CMS_API_TEST_DATABASE_URL to the isolated loopback QA database",
  timeout: 75000
}, async (t) => {
  assert.ok(preinstalledTestDatabase);
  const suffix = randomBytes(8).toString("hex");
  const dbName = "cf_cms_api_test_" + suffix;
  assert.match(dbName, /^cf_cms_api_test_[a-f0-9]{16}$/);

  const managerUrl = new URL(preinstalledTestDatabase);
  managerUrl.pathname = "/postgres";
  const labUrl = new URL(preinstalledTestDatabase);
  labUrl.pathname = "/" + dbName;

  const manager = new Client({ connectionString: managerUrl.toString(), connectionTimeoutMillis: 6000 });
  let created = false;
  try {
    await manager.connect();
    // If this exact generated database already exists, fail instead of reusing it.
    await manager.query('CREATE DATABASE "' + dbName + '"');
    created = true;
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("GOOGLE_") || key.startsWith("CONTENTFLOW_") ||
          ["DATABASE_SSL_CA", "HOSTED_DATABASE_URL"].includes(key)) delete process.env[key];
    }
    Object.assign(process.env, {
      NODE_ENV: "test",
      DATABASE_URL: labUrl.toString(),
      CONTENTFLOW_USE_HOSTED_DATABASE: "false",
      CONTENTFLOW_API_ENABLED: "true",
      NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:9",
      REDIS_URL: "redis://127.0.0.1:1",
      GOOGLE_SEARCH_CONSOLE_API_ENABLED: "false",
      GA4_API_ENABLED: "false",
      GOOGLE_ADSENSE_API_ENABLED: "false",
      GOOGLE_AD_MANAGER_API_ENABLED: "false",
      GOOGLE_RECAPTCHA_API_ENABLED: "false",
      SCHEDULED_PUBLISHING_ENABLED: "false",
      JWT_ACCESS_SECRET: randomHex(),
      JWT_REFRESH_SECRET: randomHex(),
      COOKIE_SECRET: randomHex(),
      SESSION_SECRET: randomHex(),
      ENCRYPTION_KEY: randomHex(),
      TOKEN_ENCRYPTION_KEY: randomHex(),
      REVALIDATE_SECRET: randomHex()
    });
    // Prevent CDN invalidation in test and record that it tried only the loopback URL.
    const requestedOrigins: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: URL | RequestInfo) => {
      const requested = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      requestedOrigins.push(requested.origin);
      assert.equal(requested.origin, "http://127.0.0.1:9", "Unexpected external fetch from isolated test");
      return new Response(null, { status: 200 });
    });
    const { pool } = await import("../src/db/pool.js");
    const { cache } = await import("../src/cache/redis.js");
    let app: Awaited<ReturnType<typeof import("../src/app.js")["buildApp"]>> | undefined;
    try {
      const { runMigrations } = await import("../src/db/migrate.js");
      const { buildApp } = await import("../src/app.js");
      const { signAccessToken } = await import("../src/utils/crypto.js");
      const { publishDuePosts } = await import("../src/scheduled-publishing.js");
      assert.equal((await pool.query<{name:string}>("SELECT current_database() AS name")).rows[0]?.name, dbName);
      await runMigrations();
      app = await buildApp(undefined,undefined,async () => "clean");

      const users = (await pool.query<{id:number;email:string;role:string}>(
        "INSERT INTO users(name,email,password_hash,role,status) VALUES " +
        "('API Test Admin','admin@example.test','fixture','admin','active')," +
        "('API Test Editor','editor@example.test','fixture','editor','active') RETURNING id,email,role"
      )).rows;
      const tokenFor = async (role: string) => {
        const record = users.find((user) => user.role === role)!;
        return signAccessToken({ sub: String(record.id), email: record.email, role, name: "Local Test" });
      };
      const admin = await tokenFor("admin");
      const editor = await tokenFor("editor");
      const knownSecrets: string[] = [];
      const request = (method: Method, endpoint: string, token?: string, payload?: object, extra: Record<string, string> = {}, ip = "127.0.0.22") =>
        app!.inject({ method, url: endpoint, remoteAddress: ip, payload, headers: {
          ...(token ? { authorization: "Bearer " + token } : {}), ...extra
        } });
      async function call<T = unknown>(method: Method, endpoint: string, token: string | undefined, expected: number | number[],
        payload?: object, extra?: Record<string, string>, ip?: string): Promise<T> {
        const response = await request(method, endpoint, token, payload, extra, ip);
        compareStatus(response.statusCode, expected, method + " " + endpoint);
        for(const secret of knownSecrets) assert.equal(response.body.includes(secret), false, "Unexpected raw key in API output");
        return response.body ? response.json<T>() : undefined as T;
      }
      const configure = (name: string, permissions: string[], expiresAt: string | null = null) =>
        ({ name, description: "Synthetic fixture", permissions, expiresAt });
      async function createKey(name: string, grants: string[], expiresAt: string | null = null) {
        const issued = await call<KeyWithSecret>("POST", keysUrl, admin, 201, configure(name, grants, expiresAt));
        assert.ok(typeof issued.secret === "string" && issued.secret.length >= 40, "Key generation did not return a one-time secret");
        assert.equal(Object.hasOwn(issued.key, "secret"), false);
        assert.equal(Object.hasOwn(issued.key, "secret_hash"), false);
        assert.deepEqual([...issued.key.permissions].sort(), [...grants].sort());
        knownSecrets.push(issued.secret);
        return issued;
      }
      const invalidConfig = configure("Unauthorized key", ["posts:read"]);
      await call("GET", keysUrl, undefined, 401);
      await call("POST", keysUrl, editor, 403, invalidConfig);
      await call("GET", keysUrl + "/docs", editor, 403);
      await call("POST", keysUrl, admin, 400, configure("Bad scope", ["settings:admin"]));
      await call("POST", keysUrl, admin, 400, configure("Past deadline", ["posts:read"], new Date(Date.now() - 86400000).toISOString()));
      const adminOverview = await request("GET", keysUrl, admin);
      compareStatus(adminOverview.statusCode, 200, "API key overview");
      assert.match(String(adminOverview.headers["cache-control"]), /no-store/i);
      const overview = adminOverview.json<{ baseUrl: string; permissions: string[] }>();
      assert.equal(new URL(overview.baseUrl).pathname.replace(/\/$/,""), v1);
      assert.ok(overview.permissions.includes("posts:create"));
      const docs = await call<{ endpoints: Array<{path:string;permission:string}>; examples: Record<string,unknown> }>("GET", keysUrl + "/docs", admin, 200);
      assert.ok(docs.endpoints.some((endpoint) => endpoint.path.includes("/posts") && endpoint.permission === "posts:create"));
      assert.ok(docs.examples.createDraft && docs.examples.readPost);

      const readAccess = ["posts:read","categories:read","tags:read","media:read", ...postFieldCatalog.map(f=>postFieldPermission("read",f.id))];
      const writeAccess = [...readAccess,"posts:create","posts:update","posts:publish","posts:delete","categories:manage","tags:manage","media:upload", ...postFieldCatalog.filter(f=>f.editable).map(f=>postFieldPermission("write",f.id))];
      const reader = await createKey("Read only", readAccess);
      const writer = await createKey("Content automation", writeAccess);
      const updater = await createKey("Update draft only", ["posts:read","posts:update","posts:fields:write:title"]);
      const seoOnly = await createKey("SEO fields only", ["posts:read","posts:update","posts:update-live","posts:fields:read:meta_title","posts:fields:write:meta_title","posts:fields:write:meta_description","posts:fields:write:robots_meta"]);
      const expiry = await createKey("Expiry fixture", ["posts:read"], new Date(Date.now() + 3600000).toISOString());
      await call("POST", v1 + "/connection", undefined, 401, {});
      await call("POST", v1 + "/connection", "not-a-valid-api-key", 401, {});
      assert.equal((await call<{ok:boolean}>("POST", v1 + "/connection", reader.secret, 200, {permission:"posts:read"})).ok, true);
      await call("POST", v1 + "/connection", reader.secret, 403, {permission:"posts:publish"});
      await pool.query("UPDATE cms_api_keys SET expires_at=now()-interval '1 minute' WHERE id=$1", [expiry.key.id]);
      await call("POST", v1 + "/connection", expiry.secret, 401, {});
      const listed = await call<{ keys: Key[]; activity: unknown[] }>("GET", keysUrl, admin, 200);
      assert.equal(listed.keys.find((key) => key.id === expiry.key.id)?.status, "expired");
      assert.ok(listed.keys.find((key) => key.id === reader.key.id)?.last_used_at);
      assert.ok(listed.keys.every((key) => !Object.hasOwn(key, "secret") && !Object.hasOwn(key, "secret_hash")));
      await call("PATCH", keysUrl + "/" + writer.key.id, editor, 403, configure("Invalid editor action", writeAccess));
      const updated = await call<{key:Key}>("PATCH", keysUrl + "/" + writer.key.id, admin, 200, configure("Content automation renamed", writeAccess));
      assert.equal(updated.key.name,"Content automation renamed");

      const categoryPayload = { name: "Fixture Category", slug: "fixture-category" };
      const tagPayload = { name: "Fixture Tag", slug: "fixture-tag" };
      await call("POST", v1 + "/categories", reader.secret, 403, categoryPayload);
      await call("POST", v1 + "/tags", reader.secret, 403, tagPayload);
      const { category } = await call<{category:{id:number}}>("POST",v1+"/categories",writer.secret,201,categoryPayload);
      const { tag } = await call<{tag:{id:number}}>("POST",v1+"/tags",writer.secret,201,tagPayload);
      await call("PUT",v1+"/categories/"+category.id,writer.secret,200,{...categoryPayload,description:"Isolated category"});
      await call("PUT",v1+"/tags/"+tag.id,writer.secret,200,{...tagPayload,description:"Isolated tag"});
      assert.equal((await pool.query("SELECT description FROM categories WHERE id=$1",[category.id])).rows[0]?.description,"Isolated category");
      assert.equal((await pool.query("SELECT description FROM tags WHERE id=$1",[tag.id])).rows[0]?.description,"Isolated tag");
      const readTraits = [
        {path:"categories",key:"category",id:category.id},
        {path:"tags",key:"tag",id:tag.id}
      ];
      for (const {path,key,id} of readTraits) {
        const list = await call<Page<{id:number}>>("GET", v1 + "/" + path + "?limit=1", reader.secret, 200);
        assert.equal(list.items[0]?.id, id);
        assert.equal((await call<Record<string,{id:number}>>("GET", v1 + "/" + path + "/" + id, reader.secret, 200))[key]?.id, id);
      }

      const newPost = { title:"Fixture API post", slug:"fixture-api-post", content_html:"<p>Local test draft.</p>",
        category_id:category.id, tag_ids:[tag.id] };
      await call("POST", v1 + "/posts", reader.secret, 403, newPost);
      await call("POST", v1 + "/posts", writer.secret, 400, {title:""});
      const idem = { "idempotency-key": "integration-test-" + suffix };
      const first = await call<{post:Post}>("POST", v1 + "/posts", writer.secret, 201, newPost, idem);
      const repeated = await call<{post:Post}>("POST", v1 + "/posts", writer.secret, [200,201], newPost, idem);
      assert.equal(first.post.id, repeated.post.id);
      await call("POST", v1 + "/posts", writer.secret, 409, {...newPost,title:"Different for same key"}, idem);
      const postId = first.post.id;
      const postUrl = v1 + "/posts/" + postId;
      assert.equal(first.post.status,"draft");
      const dbPost = (await pool.query<{status:string;category_id:number}>("SELECT status,category_id FROM posts WHERE id=$1", [postId])).rows[0]!;
      assert.equal(dbPost.status,"draft");
      assert.equal(dbPost.category_id,category.id);
      assert.equal((await pool.query("SELECT 1 FROM post_tags WHERE post_id=$1 AND tag_id=$2",[postId,tag.id])).rowCount,1);
      assert.equal((await call<{post:Post}>("GET","/api/admin/posts/"+postId,admin,200)).post.title,newPost.title);
      await call("GET","/api/posts/"+newPost.slug,undefined,404);
      assert.equal((await call<{post:Post}>("GET",postUrl,reader.secret,200)).post.id,postId);
      const second = await call<{post:Post}>("POST",v1+"/posts",writer.secret,201,{...newPost,title:"Fixture second API post",slug:"fixture-second-post"});
      assert.notEqual(second.post.id,postId);
      const page1 = await call<Page<{id:RecordId}>>("GET",v1+"/posts?page=1&limit=1&search=Fixture",reader.secret,200);
      const page2 = await call<Page<{id:RecordId}>>("GET",v1+"/posts?page=2&limit=1&search=Fixture",reader.secret,200);
      assert.deepEqual([page1.page,page2.page,page1.limit,page2.limit,page1.total,page2.total],[1,2,1,1,2,2]);
      assert.notEqual(page1.items[0]?.id,page2.items[0]?.id);

      await call("PATCH",postUrl,reader.secret,403,{title:"Reader edit should not persist"});
      assert.equal((await call<{post:Post}>("PATCH",postUrl,updater.secret,200,{title:"Fixture revised draft"})).post.id,postId);
      assert.equal((await call<{post:Post}>("GET",postUrl,reader.secret,200)).post.title,"Fixture revised draft");
      await call("POST",postUrl+"/publish",reader.secret,403);
      await call("POST",postUrl+"/publish",writer.secret,200);
      assert.equal((await call<{post:Post}>("GET","/api/posts/"+newPost.slug,undefined,200)).post.status,"published");
      await call("PATCH",postUrl,updater.secret,403,{title:"Cannot edit published post"});
      await call("PATCH",postUrl,seoOnly.secret,200,{meta_title:"Fixture SEO title",meta_description:"Fixture SEO summary"});
      await call("PATCH",postUrl,seoOnly.secret,403,{meta_title:"Must not persist",content_html:"<p>Not allowed</p>"});
      await call("PATCH",postUrl,seoOnly.secret,400,{robots_meta:"not an editor option"});
      await call("POST",postUrl+"/unpublish",seoOnly.secret,403);
      const seo = await call<{post:unknown}>("GET",postUrl,seoOnly.secret,200);
      assert.deepEqual(seo.post,{id:postId,meta_title:"Fixture SEO title"});
      const seoPublic = await call<{post:{meta_title:string;meta_description:string}}>("GET","/api/posts/"+newPost.slug,undefined,200);
      assert.equal(seoPublic.post.meta_title,"Fixture SEO title");
      assert.equal(seoPublic.post.meta_description,"Fixture SEO summary");
      assert.equal((await call<{post:Post}>("PATCH",postUrl,writer.secret,200,{title:"Fixture revised public"})).post.id,postId);
      assert.equal((await call<{post:Post}>("GET","/api/posts/"+newPost.slug,undefined,200)).post.title,"Fixture revised public");
      await call("POST",postUrl+"/unpublish",writer.secret,200);
      await call("GET","/api/posts/"+newPost.slug,undefined,404);
      const future = new Date(Date.now()+3600000).toISOString();
      await call("POST",postUrl+"/schedule",reader.secret,403,{ published_at:future });
      await call("POST",postUrl+"/schedule",writer.secret,400,{ published_at:"invalid" });
      await call("POST",postUrl+"/schedule",writer.secret,200,{ published_at:future });
      const scheduled = await call<{post:Post}>("GET",postUrl,reader.secret,200);
      assert.equal(scheduled.post.status,"scheduled");
      assert.equal(new Date(scheduled.post.published_at ?? 0).toISOString(),future);
      await call("PATCH",postUrl,updater.secret,403,{title:"Cannot edit scheduled post"});
      await call("GET","/api/posts/"+newPost.slug,undefined,404);
      await pool.query("UPDATE posts SET published_at=now()-interval '1 minute' WHERE id=$1",[postId]);
      assert.equal(await publishDuePosts(),1,"Existing scheduler must publish external API schedules");
      await call("GET","/api/posts/"+newPost.slug,undefined,200);
      await call("DELETE",postUrl,reader.secret,403);
      await call("DELETE",postUrl,writer.secret,[200,204]);
      await call("GET","/api/posts/"+newPost.slug,undefined,404);

      await call("POST",v1+"/media",reader.secret,403,{filename:"qa.png",mime:"image/png",data:validPng});
      await call("POST",v1+"/media",writer.secret,400,{filename:"qa.pdf",mime:"application/pdf",data:validPng});
      await call("POST",v1+"/media",writer.secret,400,{filename:"qa.png",mime:"image/png",data:"YWJj"});
      const uploaded = await call<{media:{id:RecordId}}>("POST",v1+"/media",writer.secret,201,{filename:"qa.png",mime:"image/png",data:validPng});
      assert.ok(uploaded.media.id);
      const media = (await call<{media:{id:RecordId;url:string}}>("GET",v1+"/media/"+uploaded.media.id,reader.secret,200)).media;
      assert.equal(media.id,uploaded.media.id);
      await call("PATCH",v1+"/posts/"+second.post.id,writer.secret,200,{featured_media_id:media.id});
      assert.equal((await call<{post:Post}>("GET","/api/admin/posts/"+second.post.id,admin,200)).post.featured_image,media.url);

      const rotated = await call<KeyWithSecret>("POST",keysUrl+"/"+writer.key.id+"/regenerate",admin,[200,201]);
      assert.ok(rotated.secret && rotated.secret!==writer.secret);
      knownSecrets.push(rotated.secret);
      await call("POST",v1+"/connection",writer.secret,401,{});
      await call("POST",v1+"/connection",rotated.secret,200,{});
      const revoked = await call<{key:Key}>("POST",keysUrl+"/"+rotated.key.id+"/revoke",admin,200);
      assert.equal(revoked.key.status,"revoked");
      await call("POST",v1+"/connection",rotated.secret,401,{});

      const throttle = await createKey("Quota test",["posts:read"]);
      if(new Date().getUTCSeconds()>=57) await new Promise(resolve=>setTimeout(resolve,4300));
      await pool.query("UPDATE cms_api_keys SET rate_window=date_trunc('minute',now()),rate_count=59 WHERE id=$1",[throttle.key.id]);
      await call("POST",v1+"/connection",throttle.secret,200,{},{},"127.0.0.56");
      await call("POST",v1+"/connection",throttle.secret,429,{},{},"127.0.0.56");
      await call("POST",v1+"/connection",reader.secret,200,{},{},"127.0.0.56");

      const stored = (await pool.query<{secret_hash:string}>("SELECT secret_hash FROM cms_api_keys WHERE id=$1",[throttle.key.id])).rows[0]!;
      assert.equal(stored.secret_hash,createHash("sha256").update(throttle.secret).digest("hex"));
      const audit = await pool.query("SELECT action,details FROM audit_logs WHERE entity_type='cms_api_key' ORDER BY id");
      assert.ok(audit.rows.some(row=>row.action==="cms_api_key.create"));
      assert.ok(audit.rows.some(row=>row.action==="cms_api_key.revoke"));
      assert.ok(audit.rows.some(row=>row.details?.status_code===403 || row.details?.status_code===429));
      const digestOutputs=JSON.stringify({audit:audit.rows,keys:(await pool.query("SELECT * FROM cms_api_keys")).rows});
      for(const secret of knownSecrets) assert.equal(digestOutputs.includes(secret),false,"A raw API key was persisted");
      await call("GET",keysUrl,admin,200);
      assert.ok(requestedOrigins.every((origin)=>origin==="http://127.0.0.1:9"),"An isolated API action tried to fetch off loopback.");
    } finally {
      await app?.close();
      await pool.end();
      cache.getRedisClient()?.disconnect();
    }
  } finally {
    try {
      if (created && /^cf_cms_api_test_[a-f0-9]{16}$/.test(dbName)) {
        await manager.query('DROP DATABASE "' + dbName + '" WITH (FORCE)');
      }
    } finally {
      await manager.end();
    }
  }
});
