import { createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";
import { pool } from "../db/pool.js";
import { decryptSecret, encryptSecret, sha256Hex } from "./crypto.js";
import { hasActiveSiteEmail } from "./email-profiles.js";
import { emailOutboxInstalled, enqueueSiteEmail } from "./site-email-outbox.js";

const TTL = 24 * 60 * 60 * 1000;
export const newsletterConfirmRoute = "/api/newsletter/confirm";
export const newsletterToken = /^[A-Za-z0-9_-]{43}$/;
const pendingPayload = z.object({email:z.email().max(254),groupName:z.string().max(100)});
type Payload = z.infer<typeof pendingPayload>;

export function newsletterConfirmationOrigin() {
  if (process.env.CONTENTFLOW_NEWSLETTER_DOUBLE_OPT_IN !== "true") return;
  const site = new URL(env.NEXT_PUBLIC_SITE_URL);
  const local = env.NODE_ENV !== "production" && ["localhost","127.0.0.1","[::1]"].includes(site.hostname);
  if (site.username || site.password || site.pathname !== "/" || site.search || site.hash ||
    !(site.protocol === "https:" || (site.protocol === "http:" && local))) return;
  return site.origin;
}

export function newsletterConfirmationLink(origin: string, token: string) {
  return origin + newsletterConfirmRoute + "#token=" + token;
}
export const newsletterConfirmationRequestMessage = "If this address can subscribe, check its inbox for a confirmation link.";

export const newsletterDeliveryReady = async () => await emailOutboxInstalled() && await hasActiveSiteEmail();

function addressKey(email: string) {
  return createHmac("sha256",env.ENCRYPTION_KEY).update("contentflow.newsletter.confirm\x00" + email).digest("hex");
}

export async function requestNewsletterConfirmation(origin: string, requested: Payload) {
  const input = pendingPayload.parse({...requested,email:requested.email.toLowerCase()});
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Opportunistic bounded cleanup. Held confirmations never expose their raw token or address.
    await db.query(`DELETE FROM cms_newsletter_confirmations WHERE email_key IN (
      SELECT email_key FROM cms_newsletter_confirmations WHERE expires_at <= now() ORDER BY expires_at LIMIT 15 FOR UPDATE SKIP LOCKED)`);
    const token = randomBytes(32).toString("base64url");
    const expiry = new Date(Date.now() + TTL);
    const result = await db.query(`INSERT INTO cms_newsletter_confirmations (email_key,token_hash,payload,expires_at)
      SELECT $1,$2,$3,$4 WHERE NOT EXISTS (SELECT 1 FROM subscribers WHERE email=$5)
      ON CONFLICT (email_key) DO UPDATE SET token_hash=EXCLUDED.token_hash,payload=EXCLUDED.payload,
        expires_at=EXCLUDED.expires_at,created_at=now(),consumed_at=NULL
      WHERE cms_newsletter_confirmations.expires_at <= now() RETURNING email_key`,
      [addressKey(input.email),sha256Hex(token),encryptSecret(JSON.stringify(input)),expiry,input.email]);
    if (result.rowCount) {
      await enqueueSiteEmail(db,"newsletter_confirm",{
        recipient:input.email,subject:"Confirm your newsletter subscription",
        text:"You requested a newsletter subscription. To confirm, open this link and select Confirm subscription:\n\n"+
          newsletterConfirmationLink(origin,token)+"\n\nThis link expires in 24 hours. If you did not request it, ignore this email."
      },undefined,expiry);
    }
    await db.query("COMMIT");
  } catch(error) { await db.query("ROLLBACK").catch(()=>{}); throw error; }
  finally { db.release(); }
}

export async function confirmNewsletterSubscription(token: string): Promise<boolean> {
  if (!newsletterToken.test(token)) return false;
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const res = await db.query<{payload:string}>(`WITH claim AS (
      SELECT email_key,payload FROM cms_newsletter_confirmations
      WHERE token_hash=$1 AND expires_at>now() AND consumed_at IS NULL FOR UPDATE
    )
    UPDATE cms_newsletter_confirmations as pending SET consumed_at=now(),payload=''
    FROM claim WHERE pending.email_key=claim.email_key AND pending.consumed_at IS NULL RETURNING claim.payload`,
      [sha256Hex(token)]);
    if (res.rows[0]) {
      const input = pendingPayload.parse(JSON.parse(decryptSecret(res.rows[0].payload)));
      await db.query("INSERT INTO subscribers (email,group_name,status,newsletter_consent_at) VALUES ($1,$2,'active',now()) ON CONFLICT (email) DO NOTHING",
        [input.email,input.groupName]);
    }
    await db.query("COMMIT");
    return Boolean(res.rows[0]);
  } catch(error) { await db.query("ROLLBACK").catch(()=>{}); throw error; }
  finally { db.release(); }
}

export function newsletterConfirmationPage(nonce:string) {
  // Standalone, intentionally without the CMS layout/analytics. Fragment is never in the network request.
  return `<!doctype html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow"><title>Confirm your newsletter subscription</title>
  <style nonce="${nonce}">body{font:16px system-ui,sans-serif;color:#172047;background:#f6f7fd;margin:0;padding:24px}
  main{max-width:510px;margin:8vh auto;background:white;border-radius:14px;padding:28px}h1{font-size:1.55rem;margin-top:0}
  button{background:#3530d8;border:0;color:white;border-radius:7px;padding:12px 18px;font:inherit;cursor:pointer}
  button:focus-visible,a:focus-visible{outline:3px solid #635dff;outline-offset:3px}button:disabled{opacity:.55;cursor:not-allowed}
  a{display:inline-block;margin-top:18px;color:#2924ac}</style><main>
  <h1>Confirm your newsletter subscription</h1><p id="status" aria-live="polite">Select Confirm subscription to complete your signup.</p>
  <button type="button" id="confirm" disabled>Confirm subscription</button><br><a href="/">Return to the site</a>
  <noscript><p>Enable JavaScript to confirm your subscription.</p></noscript></main>
  <script nonce="${nonce}">(()=>{"use strict";
    let token=new URLSearchParams(location.hash.slice(1)).get("token")||"";
    if(location.hash) history.replaceState(null,"",location.pathname);
    const button=document.getElementById("confirm"), status=document.getElementById("status");
    if(!/^[A-Za-z0-9_-]{43}$/.test(token)){status.textContent="This link is missing or invalid. Please use the link from your confirmation email.";return;}
    button.disabled=false;
    button.addEventListener("click",async()=>{
      button.disabled=true;
      try{
        const res=await fetch(location.pathname,{method:"POST",credentials:"omit",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})});
        if(res.ok){status.textContent="Your subscription has been confirmed.";token="";button.hidden=true;}
        else if(res.status===400||res.status===410){status.textContent="This link has already been used or has expired. Please request a new link.";token="";button.hidden=true;}
        else{status.textContent="Confirmation is temporarily unavailable. Please try again.";button.disabled=false;}
      }catch{status.textContent="Confirmation is temporarily unavailable. Please try again.";button.disabled=false;}
    });
  })();</script></html>`;
}
