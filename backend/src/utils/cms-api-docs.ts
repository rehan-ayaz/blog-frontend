import {apiBaseUrl, perMinute} from "./cms-api-keys.js";
import {postFieldCatalog} from "./cms-post-fields.js";

export function cmsApiDocs() {
  const base=apiBaseUrl();
  const endpoints = [
    ["GET","posts","posts:read","List/search posts; page (1–10000), limit (1–50), search, status, category_id, date (YYYY-MM), sort and dir."],
    ["GET","posts/:id","posts:read","Read only the post fields granted to this key."],
    ["POST","posts","posts:create","Create a draft. Supply a unique Idempotency-Key header to make retries safe."],
    ["PATCH","posts/:id","posts:update","Update only submitted fields. Editing published or scheduled posts additionally needs posts:update-live or posts:publish."],
    ["DELETE","posts/:id","posts:delete","Permanently delete using the existing CMS delete operation."],
    ["POST","posts/:id/publish","posts:publish","Publish immediately using existing CMS publishing and cache behavior."],
    ["POST","posts/:id/unpublish","posts:publish","Return a published post to draft and clear the publication date."],
    ["POST","posts/:id/schedule","posts:publish","Use a future ISO 8601 published_at with a timezone; uses the existing scheduler."],
    ["POST","posts/:id/pending|archive|trash|restore","posts:workflow","Change editorial status. Moving a published or scheduled post out of that status requires posts:publish. Restore returns a post to draft."],
    ["GET","authors","authors:read","List active CMS authors by ID and display name."],
    ["GET","categories / categories/:id","categories:read","List or retrieve by numeric ID. Lists accept page and limit."],
    ["POST / PUT","categories / categories/:id","categories:manage","Create or replace a category with the CMS schema."],
    ["GET","tags / tags/:id","tags:read","List or retrieve by numeric ID. Lists accept page and limit."],
    ["POST / PUT","tags / tags/:id","tags:manage","Create or replace a tag with the CMS schema."],
    ["GET","media/:id","media:read","Retrieve the public media record for a numeric media ID; not private form attachments."],
    ["POST","media","media:upload","Upload base64 PNG, JPEG, GIF or WebP, up to 720 KiB. Fields: filename, mime, data, folder, title, alt_text, description, caption."],
    ["POST","connection","Any active key","Optional JSON permission checks access without writing any CMS content."],
    ["GET","docs","Any active key","Return this documentation as JSON."]
  ].map(([method,path,permission,notes])=>({method,path:"/api/v1/"+path,permission,notes}));
  return { title:"CMS API v1", endpoints, postFields:postFieldCatalog, sections:[
    {title:"Base URL and authentication",body:base+" — Send Authorization: Bearer YOUR_API_KEY over HTTPS. Copy the key at creation; it cannot be retrieved afterward. Rotation immediately replaces the secret. Revocation, expiration, and inactive or demoted owners prevent new requests."},
    {title:"Post fields",body:"Each editable field needs its own write permission, and each returned field needs its own read permission. Create requires title and content_html. Use the fields catalog for choices and types. tag_ids, featured_media_id and og_media_id point to existing CMS records. Status and publication date are controlled by workflow actions, not arbitrary field edits. An ID is returned in write receipts."},
    {title:"Limits and errors",body:perMinute+" requests per key per UTC minute, plus server IP limits. Errors use JSON error and code, with common statuses 400, 401, 403, 404, 409, 413, 415, 429 and 500. Use fresh credentials after 401. For a create request use the same Idempotency-Key and identical body on retry. A request in progress or an uncertain outcome yields 409; check the existing post before starting a new request. Idempotency is retained at least 24 hours."},
    {title:"Response examples",body:'Create returns 201 with {"post":{"id":123}}. A key with the corresponding read grants can also see slug and status. Lists return items, total, page and limit.'}
  ], examples:{
    createDraft:"curl -X POST '"+base+"posts' -H 'Authorization: Bearer YOUR_API_KEY' -H 'Content-Type: application/json' -H 'Idempotency-Key: draft-example-001' -d '{\"title\":\"My draft\",\"content_html\":\"<p>Hello</p>\"}'",
    readPost:"curl '"+base+"posts/123' -H 'Authorization: Bearer YOUR_API_KEY'"
  }};
}
