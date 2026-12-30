import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { pool, query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { collectSecurityDevice } from "../utils/security-device.js";
import { publicSecurityContext } from "../utils/security-context.js";
import { apiBaseUrl, cmsApiIsHttps, keyConfig, newSecret, permissions, publicKeyFields } from "../utils/cms-api-keys.js";
import { cmsApiDocs } from "../utils/cms-api-docs.js";
import { postFieldCatalog } from "../utils/cms-post-fields.js";
import { actionPermissions } from "../utils/cms-api-keys.js";

export async function cmsApiAdminRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control","private, no-store");
    if (!cmsApiIsHttps(req)) return reply.code(403).send({error:"HTTPS is required."});
  });
  app.setErrorHandler((error, req, reply) => {
    const http = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
    const status=typeof http==="number" && http>=400 && http<500 ? http : 500;
    if(status===500) req.log.warn("API management request failed");
    reply.code(status).send({error:status===500?"API Management is temporarily unavailable.":"The request could not be accepted."});
  });
  const access={preHandler:[authenticate,requireRole(["admin"])]};
  const path="/api/admin/api-keys";
  const getId=(req:FastifyRequest)=>z.uuid().safeParse((req.params as {id?:string}).id).data;
  const expirationIsPast=(value:string|null|undefined)=>!!value && Date.parse(value)<=Date.now();
  const lifecycle=async(req:FastifyRequest,action:string,keyId:string,userId:number,sql:string,args:unknown[],details?:object)=>{
    const device=collectSecurityDevice(req);
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      const row=(await client.query(sql,args)).rows[0];
      if(row) await client.query(
        "INSERT INTO audit_logs(user_id,action,entity_type,entity_id,details,ip_address,security_context) VALUES($1,$2,'cms_api_key',$3,$4::jsonb,$5,$6::jsonb)",
        [userId,action,keyId,JSON.stringify(details??{}),device.ipAddress||"",JSON.stringify(publicSecurityContext({...device.context,status:"success"}))]
      );
      await client.query("COMMIT");
      return row;
    } catch(error) {await client.query("ROLLBACK").catch(()=>{});throw error;}
    finally {client.release();}
  };
  app.get(path,access,async(_req,reply)=>{
    const [keys,activity]=await Promise.all([
      query("SELECT "+publicKeyFields+" FROM cms_api_keys ORDER BY created_at DESC LIMIT 250"),
      query("SELECT entity_id AS key_id, COALESCE(details->>'method','') AS method, COALESCE(details->>'endpoint',action) AS endpoint, "+
            "COALESCE((details->>'status_code')::int,200) AS status_code, COALESCE((details->>'duration_ms')::int,0) AS duration_ms, "+
            "details->>'error_summary' AS error_summary,created_at FROM audit_logs WHERE entity_type='cms_api_key' ORDER BY id DESC LIMIT 75")
    ]);
    return reply.send({keys:keys.rows,activity:activity.rows,baseUrl:apiBaseUrl(),permissions,actionPermissions,postFields:postFieldCatalog});
  });
  app.get(path+"/docs",access,async(_req,reply)=>reply.send(cmsApiDocs()));
  app.post(path,{...access,bodyLimit:4096},async(req,reply)=>{
    const parsed=keyConfig.safeParse(req.body);
    if(!parsed.success||expirationIsPast(parsed.data.expiresAt)) return reply.code(400).send({error:"Choose a valid name, permissions and optional future expiration."});
    const {name,description,permissions:grants,expiresAt}=parsed.data;
    const {id,secret,hash}=newSecret();
    const user=Number(req.authUser!.sub);
    const key=await lifecycle(req,"cms_api_key.create",id,user,
      "INSERT INTO cms_api_keys(id,secret_hash,name,description,permissions,created_by,expires_at) "+
      "VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING "+publicKeyFields,
      [id,hash,name,description,grants,user,expiresAt??null],{permissions:grants});
    return reply.code(201).send({key,secret});
  });
  app.patch(path+"/:id",{...access,bodyLimit:4096},async(req,reply)=>{
    const id=getId(req),parsed=keyConfig.safeParse(req.body);
    if(!id||!parsed.success) return reply.code(400).send({error:"Choose a valid name, permissions and optional expiration."});
    const {name,description,permissions:grants,expiresAt}=parsed.data;
    const prior=(await query<{expires_at:Date|null}>("SELECT expires_at FROM cms_api_keys WHERE id=$1 AND revoked_at IS NULL",[id])).rows[0];
    if(!prior) return reply.code(404).send({error:"Active API key not found."});
    if(expiresAt&&expirationIsPast(expiresAt)&&prior.expires_at?.toISOString()!==new Date(expiresAt).toISOString())
      return reply.code(400).send({error:"Choose a future expiration."});
    const key=await lifecycle(req,"cms_api_key.update",id,Number(req.authUser!.sub),
      "UPDATE cms_api_keys SET name=$2,description=$3,permissions=$4,expires_at=$5 WHERE id=$1 AND revoked_at IS NULL RETURNING "+publicKeyFields,
      [id,name,description,grants,expiresAt??null],{permissions:grants});
    return key ? reply.send({key}) : reply.code(404).send({error:"Active API key not found."});
  });
  app.post(path+"/:id/revoke",access,async(req,reply)=>{
    const id=getId(req);
    if(!id) return reply.code(400).send({error:"Invalid key ID."});
    const key=await lifecycle(req,"cms_api_key.revoke",id,Number(req.authUser!.sub),
      "UPDATE cms_api_keys SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING "+publicKeyFields,[id]);
    return key ? reply.send({key}) : reply.code(404).send({error:"Active API key not found."});
  });
  app.post(path+"/:id/regenerate",access,async(req,reply)=>{
    const id=getId(req);
    if(!id) return reply.code(400).send({error:"Invalid key ID."});
    const {secret,hash}=newSecret(id);
    const user=Number(req.authUser!.sub);
    const key=await lifecycle(req,"cms_api_key.rotate",id,user,
      "UPDATE cms_api_keys SET secret_hash=$2,created_by=$3,last_used_at=NULL,rate_window=NULL,rate_count=0 "+
      "WHERE id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now()) RETURNING "+publicKeyFields,[id,hash,user]);
    return key ? reply.send({key,secret}) : reply.code(404).send({error:"Active, unexpired API key not found."});
  });
}
