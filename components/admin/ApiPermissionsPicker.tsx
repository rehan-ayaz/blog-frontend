"use client";

import { useId, useState } from "react";
import { canSelectPermission, fieldGrant, isFieldPermission, normalizePermissions, permissionLabel, permissionView, togglePermission, type PermissionOverview } from "./api-permission-view";
import s from "./ApiPermissionsPicker.module.css";

type View = ReturnType<typeof permissionView>;

export function ApiPermissionsPicker({data,selected,onChange}:{data:PermissionOverview;selected:string[];onChange:(permissions:string[])=>void}){
  const hintId=useId();
  const [expanded,setExpanded]=useState<Set<string>>(()=>new Set(["SEO"]));
  const view=permissionView(data);
  const current=new Set(selected);
  const all=view.available.length>0&&view.available.every(grant=>current.has(grant));
  const selectedCount=view.available.filter(grant=>current.has(grant)).length;

  function checkbox(grant:string,label:string,style:string){
    return <label className={"cf-check "+style}>
      <input className="cf-check-input" type="checkbox" checked={current.has(grant)}
        disabled={!canSelectPermission(grant,current)} aria-label={label}
        onChange={event=>onChange(togglePermission(selected,grant,event.target.checked,view.allowed))}/>
      <span>{style===s.action ? label : grant.startsWith("posts:fields:read:") ? "Read" : "Edit"}</span>
    </label>;
  }
  return <fieldset className={s.picker} aria-describedby={hintId}>
    <legend>Permissions</legend>
    <div className={s.toolbar}>
      <label className="cf-check">
        <input type="checkbox" className="cf-check-input" checked={all} disabled={!view.available.length}
          ref={input=>{if(input)input.indeterminate=selectedCount>0&&!all;}}
          onChange={event=>onChange(event.target.checked ? normalizePermissions(view.available,view.allowed) : [])}/>
        <strong>Select All</strong>
      </label>
      <small className={"cf-field-hint "+s.total} aria-live="polite">{selectedCount} of {view.available.length} selected</small>
    </div>
    <p id={hintId} className={"cf-field-hint "+s.note}>Select All includes publishing and permanent deletion.</p>
    {view.actionGroups.map(group=><section className={s.section} key={group.label} aria-label={group.label}>
      <div className={s.sectionTitle}>{group.label}</div>
      <div className={s.actionGrid}>{group.grants.map(grant=><div key={grant}>{checkbox(grant,permissionLabel(grant),s.action!)}</div>)}</div>
    </section>)}
    {view.fieldGroups.length>0&&<p className={"cf-field-hint "+s.modeHint}>
      Enable Read posts to select readable fields, or Create drafts / Edit posts to select editable fields. New drafts need Edit access to Title and Post body.
    </p>}
    {view.fieldGroups.map(group=>{
      const grants=group.fields.flatMap(field=>[fieldGrant("read",field.id),...(field.editable?[fieldGrant("write",field.id)]:[])]).filter(grant=>view.allowed.has(grant));
      const picked=grants.filter(grant=>current.has(grant)).length;
      const summary=<span className={s.summaryContent}><strong>{group.label}</strong><small className="cf-field-hint">{picked}/{grants.length} selected</small></span>;
      return <details className={s.section} key={group.label} open={expanded.has(group.label)}
        onToggle={event=>{const open=event.currentTarget.open;setExpanded(prior=>{if(prior.has(group.label)===open)return prior;const next=new Set(prior);if(open)next.add(group.label);else next.delete(group.label);return next;});}}>
        <summary className={"cf-field-hint "+s.summary}>{summary}</summary>
        <div className={s.rows}>
          {group.fields.map(field=>{
            const read=fieldGrant("read",field.id),write=fieldGrant("write",field.id);
            return <div className={s.row} key={field.id}>
              <div className={s.fieldLabel}>
                <strong>{field.label}</strong>
                {(field.options?.length || field.source) ? <small className={"cf-field-hint "+s.optionText}>{field.options?.join(" / ") || field.source}</small> : null}
              </div>
              {view.allowed.has(read) ? checkbox(read,"Read "+field.label,s.rowCheck!) : <span aria-hidden="true">—</span>}
              {field.editable&&view.allowed.has(write) ? checkbox(write,"Edit "+field.label,s.rowCheck!) : <span className={s.visuallyHidden}>Not editable</span>}
            </div>;
          })}
        </div>
      </details>;
    })}
  </fieldset>;
}

export function ApiPermissionSummary({view,permissions}:{view:View;permissions:string[]}){
  const unique=new Set(permissions);
  if(!unique.size)return <>None</>;
  const fields=[...unique].filter(isFieldPermission).length;
  const actions=unique.size-fields;
  const label=[actions ? actions+" action"+(actions===1?"":"s") : "",fields ? fields+" field grant"+(fields===1?"":"s") : ""].filter(Boolean).join(" · ");
  const groups=view.options.map(group=>({...group,items:group.items.filter(item=>unique.has(item.value))})).filter(group=>group.items.length);
  return <details className={s.summaryList}>
    <summary>{label}</summary>
    <ul>{groups.map(group=><li key={group.label}><strong>{group.label}: </strong>{group.items.map(item=>item.label).join(", ")}</li>)}</ul>
  </details>;
}

export function ApiPermissionOptions({view}:{view:View}){
  return <>{view.options.map(group=><optgroup label={group.label} key={group.label}>
    {group.items.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
  </optgroup>)}</>;
}
