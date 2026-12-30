import assert from "node:assert/strict";
import test from "node:test";
import { adminApiOrigin, adminFetch, adminFetchResponse } from "../lib/admin-api";

test("hosted browser uses same-origin login, admin calls and authenticated downloads", async t => {
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,"window");
  Object.defineProperty(globalThis,"window",{configurable:true,value:{location:{hostname:"contentflow.example.test",href:"https://contentflow.example.test/cf-panel"}}});
  const calls: {url:string;credentials?:RequestCredentials}[]=[];
  t.mock.method(globalThis,"fetch",async (url:unknown,init?:RequestInit)=>{
    calls.push({url:String(url),credentials:init?.credentials});
    return Response.json({user:{role:"admin"}});
  });
  try {
    assert.equal(adminApiOrigin(),"");
    await adminFetch("/api/auth/login",{method:"POST",body:JSON.stringify({email:"fixture@example.test",password:"fixture"})});
    await adminFetch("/api/auth/me");
    await adminFetchResponse("/api/admin/forms/submissions/export");
    assert.deepEqual(calls.map(c=>c.url),["/api/auth/login","/api/auth/me","/api/admin/forms/submissions/export"]);
    assert.ok(calls.every(c=>c.credentials==="include"));
  } finally {if(descriptor)Object.defineProperty(globalThis,"window",descriptor);else Reflect.deleteProperty(globalThis,"window");}
});
test("parallel expired requests share same-origin refresh", async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,"window");
  Object.defineProperty(globalThis,"window",{configurable:true,value:{location:{hostname:"contentflow.example.test",href:"https://contentflow.example.test/admin"}}});
  let refreshed=false,refreshCalls=0;
  t.mock.method(globalThis,"fetch", async (url:unknown)=>{
    if(String(url)==="/api/auth/refresh"){refreshCalls++;await new Promise(r=>setTimeout(r,15));refreshed=true;return Response.json({ok:true});}
    return refreshed?Response.json({ok:true}):Response.json({error:"expired"},{status:401});
  });
  try {
    await Promise.all([adminFetch("/api/auth/me"),adminFetch("/api/admin/forms")]);
    assert.equal(refreshCalls,1);
  }finally{if(descriptor)Object.defineProperty(globalThis,"window",descriptor);else Reflect.deleteProperty(globalThis,"window");}
});

test("a rejected concurrent rotation checks access again before forcing sign-in", async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,"window");
  const navDescriptor=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const location={hostname:"contentflow.example.test",href:"https://contentflow.example.test/admin"};
  Object.defineProperty(globalThis,"window",{configurable:true,value:{location}});
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{}});
  let privileged=false, refreshes=0;
  t.mock.method(globalThis,"fetch",async (url:unknown)=>{
    if(String(url)==="/api/auth/refresh"){
      refreshes++;
      privileged=true; // another tab's winning cookies arrive before retry.
      return Response.json({error:"already rotated"},{status:401});
    }
    return privileged?Response.json({ok:true}):Response.json({error:"expired"},{status:401});
  });
  try {
    await adminFetch("/api/admin/forms");
    assert.equal(refreshes,1);
    assert.equal(location.href,"https://contentflow.example.test/admin");
  }finally{
    if(descriptor)Object.defineProperty(globalThis,"window",descriptor);else Reflect.deleteProperty(globalThis,"window");
    if(navDescriptor)Object.defineProperty(globalThis,"navigator",navDescriptor);else Reflect.deleteProperty(globalThis,"navigator");
  }
});

test("Web Locks re-check current access and skip a redundant cross-tab rotation", async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,"window");
  const navDescriptor=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  Object.defineProperty(globalThis,"window",{configurable:true,value:{location:{hostname:"contentflow.example.test",href:"https://contentflow.example.test/admin"}}});
  let privileged=false, locks=0, refreshes=0;
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{locks:{request:async(name:string, action:()=>Promise<boolean>)=>{
    assert.equal(name,"contentflow-session-refresh");locks++;privileged=true;return action();
  }}}});
  t.mock.method(globalThis,"fetch",async(url:unknown)=>{
    if(String(url)==="/api/auth/refresh")refreshes++;
    return privileged?Response.json({ok:true}):Response.json({error:"expired"},{status:401});
  });
  try{
    await adminFetch("/api/admin/forms");
    assert.equal(locks,1);
    assert.equal(refreshes,0);
  }finally{
    if(descriptor)Object.defineProperty(globalThis,"window",descriptor);else Reflect.deleteProperty(globalThis,"window");
    if(navDescriptor)Object.defineProperty(globalThis,"navigator",navDescriptor);else Reflect.deleteProperty(globalThis,"navigator");
  }
});
