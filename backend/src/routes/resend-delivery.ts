import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { query } from "../db/pool.js";
import { emailOutboxInstalled } from "../utils/site-email-outbox.js";

export function verifyResendDeliverySignature(headers:Record<string,unknown>, body:Buffer, secret:string, now=Math.floor(Date.now()/1000)) {
  const id=headers["svix-id"], timestamp=headers["svix-timestamp"], signature=headers["svix-signature"];
  if(typeof id!=="string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id) ||
    typeof timestamp!=="string" || !/^\d{1,12}$/.test(timestamp) || Math.abs(now-Number(timestamp))>300 ||
    typeof signature!=="string" || signature.length>2048 || !/^whsec_[A-Za-z0-9+/]{24,}={0,2}$/.test(secret)) return false;
  const key=Buffer.from(secret.slice(6),"base64");
  if(key.length<16) return false;
  const expected=createHmac("sha256",key).update(id+"."+timestamp+".").update(body).digest();
  return signature.split(" ").some(s=>{
    if(!/^v1,[A-Za-z0-9+/]{43}=$/.test(s)) return false;
    return timingSafeEqual(expected,Buffer.from(s.slice(3),"base64"));
  });
}
const event=z.object({
  type:z.enum(["email.delivered","email.bounced","email.failed","email.complained"]),
  data:z.object({email_id:z.uuid(),tags:z.object({contentflow_id:z.uuid().optional()}).optional()})
});
export async function resendDeliveryRoutes(app:FastifyInstance) {
  // Encapsulated parser preserves the signed payload; other Fastify routes keep their normal JSON parser.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json",{parseAs:"buffer"},(_request,body,done)=>done(null,body));
  app.post("/api/email/webhooks/resend",{bodyLimit:65536},async (req,reply)=>{
    reply.header("Cache-Control","no-store");
    const secret=process.env.CONTENTFLOW_RESEND_WEBHOOK_SECRET;
    if(!secret) return reply.code(404).send({error:"Not found."});
    if(!Buffer.isBuffer(req.body) || !verifyResendDeliverySignature(req.headers,req.body,secret)) {
      return reply.code(401).send({error:"Invalid webhook signature."});
    }
    let parsed:ReturnType<typeof event.safeParse>;
    try { parsed=event.safeParse(JSON.parse(req.body.toString("utf8"))); }
    catch { return reply.code(400).send({error:"Invalid event."}); }
    if(!parsed.success) return reply.send({ok:true});
    if(!await emailOutboxInstalled()) return reply.code(503).send({error:"Delivery history unavailable."});
    const t=parsed.data.type, d=parsed.data.data;
    const status=t==="email.delivered"?"delivered":t==="email.failed"?"failed":"bounced";
    if(d.tags?.contentflow_id) {
      const pending=await query("SELECT 1 FROM site_email_outbox WHERE id=$1 AND status='sending'",[d.tags.contentflow_id]);
      if(pending.rowCount) return reply.code(503).send({error:"Awaiting send result."});
    }
    await query("WITH changes AS ("+
      "UPDATE site_email_outbox SET status=$2,provider_message_id=COALESCE(provider_message_id,$1),updated_at=NOW() "+
      "WHERE provider='resend' AND (provider_message_id=$1 OR (provider_message_id IS NULL AND id=$3::uuid)) "+
      "AND (status IN ('accepted','review') OR (status='delivered' AND $2='bounced')) RETURNING form_notification_id"+
      ") UPDATE form_notification_logs l SET status=$4 FROM changes c WHERE l.id=c.form_notification_id",
      [d.email_id,status,d.tags?.contentflow_id??null,status==="delivered"?"smtp_delivered":status==="bounced"?"smtp_bounced":"smtp_failed"]);
    return reply.send({ok:true});
  });
}
