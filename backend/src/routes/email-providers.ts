import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { corsOriginList, env } from "../config/env.js";
import { query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import {
  activateEmailProfile, deactivateEmailProfile, EmailProfileError, getEmailProfile, isProviderId,
  listEmailProfiles, saveEmailProfile, testEmailProfile, verifyEmailProfile
} from "../utils/email-profiles.js";

const base="/api/admin/settings/smtp/providers";
const testRecipient=Symbol("smtp-test-recipient");
type WithRecipient=FastifyRequest & {[testRecipient]?:string};
export async function emailProviderRoutes(app:FastifyInstance) {
  const access={preHandler:[authenticate,requireRole(["admin"]),async(req:WithRecipient,reply:FastifyReply)=>{
    reply.header("Cache-Control","private, no-store");
    if(reply.sent) return;
    const origin=req.headers.origin;
    const siteOrigin=new URL(env.NEXT_PUBLIC_SITE_URL).origin;
    if(req.method!=="GET" && (req.headers["sec-fetch-site"]==="cross-site" ||
        (origin&&!corsOriginList.includes(origin)&&origin!==siteOrigin))) {
      return reply.code(403).send({error:"Use the ContentFlow admin panel to manage email."});
    }
    const user=await query<{email:string}>("SELECT email FROM users WHERE id=$1 AND status='active' AND role = 'admin'",[req.authUser?.sub]);
    if(!user.rows[0]) return reply.code(403).send({error:"Only active administrators can manage email."});
    req[testRecipient]=user.rows[0].email;
  }]};
  const handle=(fn:(req:WithRecipient)=>Promise<unknown>)=>async(req:WithRecipient,reply:FastifyReply)=>{
    try {return reply.send(await fn(req));}
    catch(e) {
      if(e instanceof EmailProfileError) return reply.code(e.statusCode).send({error:e.message});
      return reply.code(503).send({error:"Email settings are temporarily unavailable. No credentials were returned."});
    }
  };
  function id(req:FastifyRequest) {
    const provider=(req.params as {provider?:unknown}).provider;
    if(!isProviderId(provider)) throw new EmailProfileError(404,"Unknown email provider.");
    return provider;
  }
  const limited={...access,config:{rateLimit:{max:5,timeWindow:"1 minute"}}};
  app.get(base,access,handle(()=>listEmailProfiles()));
  app.get(base+"/:provider",access,handle(async req=>{
    const provider=id(req);
    const {oauth,...profile}=await getEmailProfile(provider);
    return {...profile,testRecipient:req[testRecipient],
      ...(oauth?{oauth:{available:oauth.available,connected:oauth.connected,
        startPath:"/api/admin/settings/smtp/oauth/"+provider+"/start",
        disconnectPath:"/api/admin/settings/smtp/oauth/"+provider+"/disconnect"}}:{})};
  }));
  app.put(base+"/:provider",access,handle(async req=>{
    const {oauth:_,...p}=await saveEmailProfile(id(req),req.body);
    return p;
  }));
  app.post(base+"/:provider/verify",limited,handle(req=>verifyEmailProfile(id(req))));
  app.post(base+"/:provider/test",limited,handle(req=>testEmailProfile(id(req),req[testRecipient]!)));
  app.post(base+"/:provider/activate",limited,handle(req=>activateEmailProfile(id(req))));
  app.post(base+"/:provider/deactivate",limited,handle(req=>deactivateEmailProfile(id(req))));
}
