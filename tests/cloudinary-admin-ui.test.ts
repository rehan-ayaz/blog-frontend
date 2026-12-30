import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read=(p:string)=>readFileSync(p,"utf8");
test("Cloudinary settings uses masked credentials and explicit migration actions",()=>{
  const settings=read("app/admin/(dashboard)/setting/page.tsx"),media=read("app/admin/(dashboard)/media/page.tsx"),shell=read("components/admin/AdminShell.tsx"),page=read("components/admin/AdminCloudinarySettings.tsx");
  assert.match(media,/tab=cloudinary/);assert.match(media,/role === "admin"/);
  assert.match(shell,/label: "Cloudinary", href: "\/admin\/media\?tab=cloudinary", adminOnly: true/);
  assert.match(settings,/router\.replace\("\/admin\/media\?tab=cloudinary"\)/);
  assert.doesNotMatch(settings,/<AdminCloudinarySettings/);
  assert.match(page,/id="cf-cloudinary-key" type="password"/);
  assert.match(page,/id="cf-cloudinary-secret" type="password"/);
  assert.match(page,/setApiKey\(""\);setApiSecret\(""\)/);
  assert.match(page,/window\.confirm\(/);
  assert.match(page,/confirmed:true/);
  const initial=page.slice(page.indexOf("useEffect"),page.indexOf("const payload"));
  assert.doesNotMatch(initial,/migration\/start|\/step|\/retry/);
});
test("shared image picker searches and reuses stable URLs and alt metadata",()=>{
  const picker=read("components/admin/AdminImageUploadField.tsx"),editor=read("components/admin/MediaImageEditor.tsx");
  assert.match(picker,/Search name, alt text, title or folder/);
  assert.match(picker,/matchingItems\.map/);
  assert.match(picker,/onChange\(item\.url\)/);
  assert.match(picker,/onAltRef\.current\?\.\(item\.url,item\.alt_text/);
  assert.match(editor,/local=1/);
});

