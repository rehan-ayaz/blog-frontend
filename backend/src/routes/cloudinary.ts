import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { authenticate, requireRole } from "../plugins/auth.js";
import { cloudinarySettingsInput, cloudinaryStatus, resolveCloudinaryInput, saveCloudinary } from "../cloudinary-media.js";
import { CloudinaryError, probeCloudinary } from "../utils/cloudinary-client.js";
import { migrationProgress,startMigration,processMigrationStep,retryMigration } from "../cloudinary-migration.js";
import { scanUpload,type UploadScanner } from "../utils/upload-security.js";
const root="/api/admin/settings/cloudinary";
const admin={preHandler:[authenticate,requireRole(["admin"])]};
const writes={...admin,config:{rateLimit:{max:12,timeWindow:"1 minute"}}};
const steps={...admin,config:{rateLimit:{max:60,timeWindow:"1 minute"}}};
const confirmation=z.strictObject({confirmed:z.literal(true)});
function failure(reply:FastifyReply,error:unknown){
  return error instanceof CloudinaryError ? reply.code(error.status).send({error:error.message}) :
    reply.code(503).send({error:"Cloudinary operation failed. No existing media was deleted. Check setup and try again."});
}
export async function cloudinaryRoutes(app:FastifyInstance,{scanner=scanUpload,fetcher=fetch}:{scanner?:UploadScanner;fetcher?:typeof fetch}={}){
  app.get(root,admin,async(_req,reply)=>{
    reply.header("Cache-Control","private, no-store");
    try{return reply.send({settings:await cloudinaryStatus()});}catch(error){return failure(reply,error);}
  });
  app.post(root+"/test",writes,async(req,reply)=>{
    reply.header("Cache-Control","private, no-store");
    const input=cloudinarySettingsInput.safeParse(req.body);if(!input.success)return reply.code(400).send({error:"Invalid Cloudinary settings."});
    try{await probeCloudinary(await resolveCloudinaryInput(input.data),fetcher);return reply.send({connected:true});}catch(error){return failure(reply,error);}
  });
  app.put(root,writes,async(req,reply)=>{
    reply.header("Cache-Control","private, no-store");
    const input=cloudinarySettingsInput.safeParse(req.body);if(!input.success)return reply.code(400).send({error:"Invalid Cloudinary settings."});
    try{return reply.send({settings:await saveCloudinary(input.data,fetcher)});}catch(error){return failure(reply,error);}
  });
  app.get(root+"/migration",admin,async(_req,reply)=>{
    reply.header("Cache-Control","private, no-store");
    try{return reply.send(await migrationProgress());}catch(error){return failure(reply,error);}
  });
  app.post(root+"/migration/start",writes,async(req,reply)=>{
    reply.header("Cache-Control","private, no-store");
    if(!confirmation.safeParse(req.body).success)return reply.code(400).send({error:"Explicit migration confirmation required."});
    try{return reply.code(201).send(await startMigration(req.authUser!.sub));}catch(error){return failure(reply,error);}
  });
  for(const action of ["step","retry"] as const)app.post(root+"/migration/:id/"+action,action==="step"?steps:writes,async(req,reply)=>{
    reply.header("Cache-Control","private, no-store");
    const id=z.uuid().safeParse((req.params as {id:string}).id);
    if(!id.success||!confirmation.safeParse(req.body).success)return reply.code(400).send({error:"Invalid or unconfirmed migration request."});
    try{return reply.send(action==="step"?await processMigrationStep(id.data,scanner,fetcher):await retryMigration(id.data));}catch(error){return failure(reply,error);}
  });
}

