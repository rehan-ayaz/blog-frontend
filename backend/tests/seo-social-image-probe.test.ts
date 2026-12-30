import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { imageDimensions, isPublicIpv4, safeProbeTarget, probeSocialImage } from "../src/utils/social-image-probe.js";
const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write("IHDR",12);png.writeUInt32BE(1200,16);png.writeUInt32BE(630,20);
test("social probe rejects private addresses, disallowed ports, and non-media local paths",()=>{
  for(const address of ["127.0.0.1","10.0.0.1","192.168.0.1","169.254.169.254","172.16.0.1","100.64.0.1","0.0.0.0","224.0.0.1","::1"])assert.equal(isPublicIpv4(address),false);
  assert.equal(isPublicIpv4("8.8.8.8"),true);
  const origin=new URL("http://127.0.0.1:3000");
  assert.ok(safeProbeTarget("/images/example.png",origin)?.localOnly);
  for(const url of ["http://127.0.0.1:5433/image.png","/api/admin/settings","/images/%2e%2e/api/admin/settings","http://169.254.169.254/latest","http://localhost:3001/images/a.png","https://user:pass@example.com/icon.png"])assert.equal(safeProbeTarget(url,origin),undefined,url);
  assert.deepEqual(imageDimensions(png),{format:"png",width:1200,height:630});
  assert.equal(imageDimensions(Buffer.from("<html>")),undefined);
});
test("anonymous bounded local probe validates MIME/dimensions and rejects unsafe redirects",async()=>{
  const server=createServer((req,res)=>{
    if(req.url==="/images/good.png"){res.writeHead(200,{"Content-Type":"image/png"});res.end(png)}
    else if(req.url==="/images/redirect.png"){res.writeHead(302,{Location:"http://127.0.0.1:5433/secret"});res.end()}
    else{res.writeHead(200,{"Content-Type":"text/html"});res.end("<html>not an image</html>")}
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const address=server.address();assert.ok(address&&typeof address!=="string");
    const site="http://127.0.0.1:"+address.port;
    const good=await probeSocialImage("/images/good.png",site);
    assert.equal(good.status,"warning");assert.equal(good.localOnly,true);assert.equal(good.width,1200);assert.equal(good.height,630);
    assert.match((await probeSocialImage("/images/not-image.png",site)).detail,/did not declare/);
    assert.match((await probeSocialImage("/images/redirect.png",site)).detail,/cannot be safely/);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
});
