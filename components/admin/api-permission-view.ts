export type PostPermissionField = {id:string; label:string; group:string; editable:boolean; options?:readonly string[]; source?:string};
export type PermissionOverview = {permissions:string[]; actionPermissions?:string[]; postFields?:PostPermissionField[]};
type PermissionItem = {value:string; label:string};
type OptionGroup = {label:string; items:PermissionItem[]};
const captions: Record<string,string> = {
  "posts:read":"Read posts", "posts:create":"Create drafts", "posts:update":"Edit posts", "posts:update-live":"Edit live posts",
  "posts:publish":"Publish and schedule", "posts:workflow":"Manage post status", "posts:delete":"Permanently delete posts",
  "authors:read":"Read authors", "categories:read":"Read categories", "categories:manage":"Manage categories",
  "tags:read":"Read tags", "tags:manage":"Manage tags", "media:read":"Read media", "media:upload":"Upload media"
};
export const fieldGrant = (mode:"read"|"write", id:string) => "posts:fields:"+mode+":"+id;
export const isFieldPermission = (grant:string) => grant.startsWith("posts:fields:");
export const permissionLabel = (grant:string) => Object.hasOwn(captions,grant) ? captions[grant]! : grant;
export function permissionView(data:PermissionOverview){
  const available = [...new Set(data.permissions)];
  const allowed = new Set(available);
  const actions = [...new Set([...(data.actionPermissions ?? []), ...available.filter(grant => !isFieldPermission(grant))])]
    .filter(grant => allowed.has(grant) && !isFieldPermission(grant));
  const grouped = new Map<string,PostPermissionField[]>();
  const seen = new Set<string>();
  for(const field of data.postFields ?? []){
    if(seen.has(field.id) || (!allowed.has(fieldGrant("read",field.id)) && !allowed.has(fieldGrant("write",field.id)))) continue;
    seen.add(field.id);
    grouped.set(field.group,[...(grouped.get(field.group) ?? []),field]);
  }
  const fieldGroups = [...grouped].map(([label,fields])=>({label,fields}));
  const actionGroups = [
    {label:"Post actions", grants:actions.filter(grant=>grant.startsWith("posts:"))},
    {label:"Supporting actions", grants:actions.filter(grant=>!grant.startsWith("posts:"))}
  ].filter(group=>group.grants.length);
  const options:OptionGroup[] = actionGroups.map(group=>({
    label:group.label, items:group.grants.map(value=>({value,label:permissionLabel(value)}))
  }));
  const displayed = new Set(actions);
  for(const group of fieldGroups){
    const items:PermissionItem[]=[];
    for(const field of group.fields){
      for(const mode of ["read","write"] as const){
        const value=fieldGrant(mode,field.id);
        if((mode==="read" || field.editable) && allowed.has(value)){
          items.push({value,label:(mode==="read" ? "Read " : "Edit ")+field.label});
          displayed.add(value);
        }
      }
    }
    if(items.length)options.push({label:group.label+" fields",items});
  }
  const extra=available.filter(grant=>!displayed.has(grant));
  if(extra.length)options.push({label:"Other permissions",items:extra.map(value=>({value,label:value}))});
  return {available, allowed, actionGroups, fieldGroups, options};
}
export function canSelectPermission(grant:string, selected:ReadonlySet<string>){
  if(grant.startsWith("posts:fields:read:"))return selected.has("posts:read");
  if(grant.startsWith("posts:fields:write:"))return selected.has("posts:create")||selected.has("posts:update");
  if(grant==="posts:update-live")return selected.has("posts:update");
  return true;
}
export function normalizePermissions(values:readonly string[], available:ReadonlySet<string>){
  const selected=new Set(values.filter(grant=>available.has(grant)));
  return [...selected].filter(grant=>canSelectPermission(grant,selected));
}
export function togglePermission(values:readonly string[], grant:string, checked:boolean, available:ReadonlySet<string>){
  return normalizePermissions(checked ? [...values,grant] : values.filter(value=>value!==grant),available);
}
