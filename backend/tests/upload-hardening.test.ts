import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { verifyUpload, expectedExtension, sanitizeLegacySvg, UploadSecurityError, uploadMaxBytes } from "../src/utils/upload-security.js";
import { allowedFormFile, validatedFormGrant } from "../src/utils/private-form-uploads.js";

const clean = async () => "clean" as const;
const rejected = (status: number) => (e: unknown) => e instanceof UploadSecurityError && e.status === status;
test("verified image is decoded, normalized, and scanned before and after transformation", async () => {
  const png = await sharp({create:{width:3,height:2,channels:4,background:"#123456"}}).png().toBuffer();
  let scans = 0;
  const verified = await verifyUpload("safe.png","image/png",png,async () => { scans++; return "clean"; });
  assert.equal(scans,2);
  assert.equal(verified.width,3);
  assert.equal(verified.height,2);
  assert.equal((await sharp(verified.bytes).metadata()).format,"png");
  await assert.rejects(verifyUpload("safe.png","image/png",png,async () => "unavailable"),rejected(503));
  await assert.rejects(verifyUpload("safe.png","image/png",png,async () => "rejected"),rejected(422));
  await assert.rejects(verifyUpload("safe.png","image/png",png,async () => { throw Error("scanner disconnected"); }),rejected(503));
  await assert.rejects(verifyUpload("safe.png","image/png",png.subarray(0,24),clean),rejected(400));
  await assert.rejects(verifyUpload("safe.jpg","image/jpeg",png,clean),rejected(400));
  await assert.rejects(verifyUpload("safe.png","image/png",Buffer.alloc(uploadMaxBytes+1),clean),rejected(413));
});
test("file type, path traversal, executable double extension, active document and malformed ZIP are rejected",async () => {
  assert.equal(expectedExtension("../x.png","image/png"),undefined);
  assert.equal(expectedExtension("x.php.png","image/png"),undefined);
  assert.equal(expectedExtension("x.svg","image/svg+xml"),undefined);
  await assert.rejects(verifyUpload("a.pdf","application/pdf",Buffer.from("%PDF-1.7\n/JavaScript\n%%EOF"),clean),rejected(400));
  await assert.rejects(verifyUpload("a.docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document",Buffer.from("PK\x03\x04"+"fake"),clean),rejected(400));
  await assert.rejects(verifyUpload("a.txt","text/plain",Buffer.from([0xff,0xfe,0,1]),clean),rejected(400));
});
test("form upload obeys saved field policy and refuses unsolicited or forged grants",() => {
  const p = {type:"image",validation:{max_file_size_mb:1,file_types:".png"}};
  assert.equal(allowedFormFile(p,"photo.png","image/png",100),true);
  assert.equal(allowedFormFile(p,"photo.jpg","image/jpeg",100),false);
  assert.equal(allowedFormFile(p,"photo.png","image/png",2*1024*1024),false);
  assert.equal(allowedFormFile({...p,type:"hidden"},"photo.png","image/png",100),false);
  assert.equal(validatedFormGrant("a".repeat(64),"fixture",{field_name:"photo",file_name:"a.png",mime_type:"image/png",file_size:100,file_url:"/uploads/forms/a.png",upload_ticket:"fake"}),null);
});

 test("static historical logos preserve safe SVG geometry but active or external SVG is rejected",()=>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path fill="#123456" d="M0 0L10 10"/></svg>';
  const safe=sanitizeLegacySvg(Buffer.from(svg)).toString();
  assert.match(safe,/viewBox="0 0 10 10"/);
  assert.match(safe,/M0 0L10 10/);
  assert.throws(()=>sanitizeLegacySvg(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),rejected(400));
  assert.throws(()=>sanitizeLegacySvg(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path onload="alert(1)"/></svg>')),rejected(400));
  assert.throws(()=>sanitizeLegacySvg(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(https://example.invalid/x)"/></svg>')),rejected(400));
});
