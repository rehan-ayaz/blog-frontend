import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { DEFAULT_FORM_EMAIL_TEMPLATE, formEmailTemplateSchema, renderFormEmail, emailSafeFormData } from "../src/utils/form-email-template.js";

const secret=()=>randomBytes(32).toString("hex");
Object.assign(process.env,{NODE_ENV:"test",DATABASE_URL:"postgresql://fixture:fixture@127.0.0.1:9/mail_never_connect",CONTENTFLOW_USE_HOSTED_DATABASE:"false",NEXT_PUBLIC_SITE_URL:"http://localhost:3000",REDIS_URL:"redis://127.0.0.1:1",JWT_ACCESS_SECRET:secret(),JWT_REFRESH_SECRET:secret(),COOKIE_SECRET:secret(),SESSION_SECRET:secret(),ENCRYPTION_KEY:secret(),TOKEN_ENCRYPTION_KEY:secret(),REVALIDATE_SECRET:secret()});
delete process.env.DATABASE_SSL_CA;
const template={...DEFAULT_FORM_EMAIL_TEMPLATE,header:"New request",footer:"Editable footer",accent:"#123456",publicSiteUrl:"https://cms.example.test"};
const fields=[{name:"name",label:"Full name",type:"text"}, {name:"message",label:"Message",type:"textarea"},{name:"choice",label:"Plan",type:"select",options:[{value:"gold",label:"Gold plan"}]}, {name:"password",label:"Password",type:"password"},{name:"secret",label:"Hidden",type:"hidden"},{name:"upload",label:"Attachment",type:"file"}];
const values={name:"Alex <img src=x onerror=alert(1)>",message:"Hello\nSecond line",choice:"gold",password:"never-email-password",secret:"never-email-hidden"};
const mail=renderFormEmail({template,brand:{siteName:"Example Site",logo:"/media/logo.png",siteUrl:"http://localhost:3000"},formName:"Membership application",fields,data:values,attachments:[{field_name:"upload",file_name:"identity.pdf"}],submissionId:99,submittedAt:"2026-12-23T00:00:00Z"});
test("branded template renders labels, choice labels, attachment names, editable header/footer and text fallback",()=>{
  for(const expected of ["Example Site","Membership application","Full name","Gold plan","identity.pdf","Editable footer","New request","Submission #99"]) {
    assert.ok(mail.html.includes(expected),expected);assert.ok(mail.text.includes(expected),expected);
  }
  assert.match(mail.html,/https:\/\/cms\.example\.test\/media\/logo\.png/);
  assert.match(mail.html,/#123456/);
  assert.match(mail.html,/Hello<br>Second line/);
  assert.ok(!mail.html.includes("<img src=x onerror=alert(1)>"));
  assert.ok(mail.html.includes("&lt;img src=x"));
  assert.ok(!mail.text.includes("never-email-password")&&!mail.html.includes("never-email-hidden"));
  assert.deepEqual(Object.keys(emailSafeFormData(fields,values)),["name","message","choice"]);
  assert.equal(formEmailTemplateSchema.safeParse({...template,accent:"red;url(x)"}).success,false);
  assert.equal(formEmailTemplateSchema.safeParse({...template,publicSiteUrl:"javascript:alert(1)"}).success,false);
});
test("mail providers retain HTML and text, with plain-text legacy support",async()=>{
  const {buildGmailMime,sendEmailOAuthApi}=await import("../src/utils/email-oauth.js");
  const {sendResendMail}=await import("../src/utils/email-profiles.js");
  const message={recipient:"admin@example.test",fromEmail:"from@example.test",subject:"New request",text:mail.text,html:mail.html};
  const mime=buildGmailMime(message);
  assert.match(mime,/multipart\/alternative/);assert.match(mime,/Content-Type: text\/html/);assert.match(mime,/Content-Type: text\/plain/);
  assert.match(buildGmailMime({...message,html:undefined}),/Content-Type: text\/plain/);
  assert.doesNotMatch(buildGmailMime({...message,html:undefined}),/multipart\/alternative/);
  const outlook=await sendEmailOAuthApi("outlook","fixture",message,async(_u,opts)=>{
    const body=JSON.parse(String(opts?.body));assert.equal(body.message.body.contentType,"HTML");assert.equal(body.message.body.content,mail.html);return new Response(null,{status:202});
  });
  assert.equal(outlook.status,"accepted");
  const resend=await sendResendMail({fromName:"Example",fromEmail:"from@example.test",password:"fixture"},message,async(_u,opts)=>{
    const body=JSON.parse(String(opts?.body));assert.equal(body.text,mail.text);assert.equal(body.html,mail.html);return Response.json({id:"fixture-id"});
  });
  assert.equal(resend.status,"accepted");
});
test("actual form route stores complete HTML notification in encrypted outbox and restricts template edits to admin",async(t)=>{
  const {pool}=await import("../src/db/pool.js");
  const {formsRoutes}=await import("../src/routes/forms.js");
  const {encryptSecret,decryptSecret,signAccessToken}=await import("../src/utils/crypto.js");
  let savedTemplate:unknown=template;
  const smtpProfile={host:"smtp.example.test",port:587,username:"fixture",password:secret(),fromEmail:"mailer@example.test",fromName:"Fixture",region:"default",transport:"smtp",rev:"fixture",verified:true,testAccepted:true,oauthRevision:null};
  const encryptedProfile=encryptSecret(JSON.stringify({profiles:{other:smtpProfile},active:{id:"other",profile:smtpProfile}}));
  const queued:Record<string,unknown>[]=[];
  const result=(rows:unknown[]=[])=>({rows,rowCount:rows.length});
  const perform=async(sql:string,args:unknown[]=[])=>{
    if(sql.includes("SELECT name, email, role FROM users"))return result([{name:"Fixture",email:"admin@example.test",role:args[0]==="2"?"editor":"admin"}]);
    if(sql.includes("SELECT key,value FROM settings"))return result([{key:"form_email_template",value:savedTemplate},{key:"site_title",value:"Example Site"},{key:"logo_url",value:"/media/logo.png"}]);
    if(sql.includes("SELECT id,name FROM forms"))return result([{id:5,name:"Membership application"}]);
    if(sql.startsWith("INSERT INTO settings(key,value")){savedTemplate=JSON.parse(String(args[1]));return result([{}]);}
    if(sql.includes("SELECT * FROM forms WHERE slug"))return result([{id:5,form_uid:"F-5",name:"Membership application",status:"published",settings:{},notifications:{admin_enabled:true,admin_emails:"admin@example.test",admin_subject:"New form submission",admin_message:"A new submission was received."}}]);
    if(sql.includes("SELECT * FROM form_fields"))return result(fields.map(f=>({...f,field_key:f.name,visible:true,required:false,validation:{},conditions:{}})));
    if(sql.includes("to_regclass('site_email_outbox')"))return result([{installed:true}]);
    if(sql.includes("SELECT value FROM settings")&&args[0]==="contentflow_email_profiles")return result([{value:encryptedProfile}]);
    if(sql.includes("INSERT INTO form_submissions"))return result([{id:99}]);
    if(sql.includes("INSERT INTO form_notification_logs"))return result([{id:101,recipient:"admin@example.test"}]);
    if(sql.includes("INSERT INTO site_email_outbox")){queued.push(JSON.parse(decryptSecret(String(args[3]))));return result([{}]);}
    if(/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE SAVEPOINT)/.test(sql))return result();
    throw new Error("Unexpected SQL: "+sql);
  };
  t.mock.method(pool,"query",perform);
  t.mock.method(pool,"connect",async()=>({query:perform,release:()=>{}}));
  const app=Fastify();
  await app.register(cookie);await app.register(formsRoutes);
  try {
    const url="/api/admin/forms/email-template";
    assert.equal((await app.inject(url)).statusCode,401);
    const admin=await signAccessToken({sub:"1",email:"admin@example.test",name:"Fixture",role:"admin"});
    const editor=await signAccessToken({sub:"2",email:"admin@example.test",name:"Fixture",role:"editor"});
    assert.equal((await app.inject({method:"PUT",url,headers:{authorization:"Bearer "+editor},payload:template})).statusCode,403);
    assert.equal((await app.inject({method:"PUT",url,headers:{authorization:"Bearer "+admin},payload:{...template,footer:"Saved custom footer"}})).statusCode,200);
    assert.equal((await app.inject({url,headers:{authorization:"Bearer "+admin}})).json().template.footer,"Saved custom footer");
    const submitted=await app.inject({method:"POST",url:"/api/forms/membership/submit",payload:{data:values}});
    assert.equal(submitted.statusCode,201,submitted.body);
    assert.equal(queued.length,1);
    assert.equal(queued[0]?.subject,"New submission: Membership application");
    assert.match(String(queued[0]?.html),/Saved custom footer/);
    assert.match(String(queued[0]?.html),/Gold plan/);
    assert.match(String(queued[0]?.text),/Second line/);
    assert.doesNotMatch(String(queued[0]?.html),/never-email-password|never-email-hidden/);
  }finally{await app.close();}
});
