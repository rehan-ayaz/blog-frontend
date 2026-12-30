"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import AutomatedTestingPanel, { SecurityTabs } from "@/components/admin/AutomatedTestingPanel";
import { useSearchParams } from "next/navigation";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { refreshNotificationCounts } from "@/lib/admin-notifications";
import { displaySecurityActivity, hasSecurityLocation, securityActivityCell } from "./activity-display";

interface AuditRow {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string | null;
  ip_address: string | null;
  user_name: string | null;
  created_at: string;
  archived_at: string | null;
  archived_by_name: string | null;
  security_context?: unknown;
  affected_records?: number | null;
  security_search?: string;
  security_activity?: ReturnType<typeof displaySecurityActivity>;
}

type View = "active" | "deleted" | "all";
type BulkAction = "" | "archive" | "restore";

function AuditActionDetails({ log, canManage }: { log: AuditRow; canManage: boolean }) {
  const activity = displaySecurityActivity(log.security_context, canManage);
  return <>
    <code>{log.action}</code>
    {log.affected_records != null && <div className="cf-cell-meta">{log.affected_records} record(s) {log.action === "audit.restore" ? "restored" : "archived"}</div>}
    {activity && <div className="cf-cell-meta">Status: {activity.statusTone
      ? <AdminStatus value={activity.statusTone} label={activity.status} />
      : activity.status}
      {activity.riskReason && <div>Risk: {activity.riskReason}</div>}
    </div>}
  </>;
}

function SelectAllAudit({checked,partial,disabled,onChange,label}: {checked:boolean;partial:boolean;disabled:boolean;onChange:(checked:boolean)=>void;label:string}) {
  const ref=useRef<HTMLInputElement>(null);
  useEffect(()=>{ if(ref.current) ref.current.indeterminate=partial; },[partial]);
  return <label className="cf-check"><input ref={ref} type="checkbox" className="cf-check-input" aria-label="Select all visible audit records" checked={checked} disabled={disabled} onChange={e=>onChange(e.target.checked)}/>{label}</label>;
}

export default function AdminSecurityPage() {
  const testing=useSearchParams().get("tab")==="automated-testing";
  return testing ? <AutomatedTestingPanel/> : <AuditSecurityPage/>;
}
function AuditSecurityPage() {
  const showAlerts = useSearchParams().get("filter") === "security";
  const [view, setView] = useState<View>("active");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [selectedIds,setSelectedIds]=useState<number[]>([]);
  const [bulkAction,setBulkAction]=useState<BulkAction>("");
  const [bulkSaving,setBulkSaving]=useState(false);
  const [message, setMessage] = useState<AdminMessage | null>(null);
  const audit = useAdminResource<{ items: AuditRow[]; canManage: boolean }>(
    showAlerts ? "/api/admin/audit-records?filter=security&view=active" : `/api/admin/audit-records?view=${view}`
  );
  const canManage = audit.data?.canManage === true;
  const logs: AuditRow[] = (audit.data?.items ?? []).map(log => {
    const security_activity = displaySecurityActivity(log.security_context, canManage);
    return { ...log, security_activity, security_search: security_activity?.search ?? "" };
  });
  const showLocation = canManage && logs.some(log => hasSecurityLocation(log.security_activity));
  const actionPending=busyId!==null||bulkSaving;
  function clearSelection(){setSelectedIds([]);setBulkAction("");}
  useEffect(()=>{setSelectedIds([]);setBulkAction("");},[showAlerts,view]);
  function toggleOne(id:number,checked:boolean){setSelectedIds(previous=>checked?[...new Set([...previous,id])]:previous.filter(value=>value!==id));}
  async function applyBulk(visible:readonly AuditRow[]) {
    if(!bulkAction||actionPending||!audit.data?.canManage)return;
    const ids=visible.filter(log=>selectedIds.includes(log.id)&&(bulkAction==="restore"?Boolean(log.archived_at):!log.archived_at)).map(log=>log.id);
    if(!ids.length)return;
    if(bulkAction==="archive"&&!window.confirm("Move "+ids.length+" selected audit record(s) to Deleted records? Original audit history is retained and can be restored."))return;
    setBulkSaving(true);setMessage(null);
    try{
      const result=await adminFetch<{updatedIds:number[];skipped:number}>("/api/admin/audit-records/bulk",{method:"POST",body:JSON.stringify({ids,action:bulkAction})});
      clearSelection();refreshNotificationCounts();audit.reload();
      setMessage({text:result.updatedIds.length+" record(s) "+(bulkAction==="restore"?"restored.":"moved to Deleted records. Audit history is preserved.")+(result.skipped?" "+result.skipped+" record(s) were already in that state.":"")});
    }catch(error){setMessage({text:error instanceof Error?error.message:"Could not update selected records.",error:true});}
    finally{setBulkSaving(false);}
  }
  function bulkToolbar(visible:readonly AuditRow[]){
    const eligible=visible;
    const selected=eligible.filter(log=>selectedIds.includes(log.id));
    const active=selected.filter(log=>!log.archived_at).length, archived=selected.length-active;
    const possible=bulkAction==="archive"?active:bulkAction==="restore"?archived:0;
    return <div className="cf-panel-toolbar">
      <SelectAllAudit checked={eligible.length>0&&selected.length===eligible.length} partial={selected.length>0&&selected.length<eligible.length}
        disabled={!eligible.length||actionPending} onChange={checked=>setSelectedIds(checked?eligible.map(log=>log.id):[])} label={selected.length?selected.length+" selected":"Select All"}/>
      <div className="cf-bulk-actions">
        <select className="cf-input" aria-label="Bulk actions" value={bulkAction} disabled={actionPending} onChange={e=>setBulkAction(e.target.value as BulkAction)}>
          <option value="">Bulk Actions</option>
          {(showAlerts||view!=="deleted")&&<option value="archive" disabled={!active}>Move to Deleted records</option>}
          {!showAlerts&&view!=="active"&&<option value="restore" disabled={!archived}>Restore records</option>}
        </select>
        <button type="button" className="cf-button" disabled={!possible||actionPending} onClick={()=>void applyBulk(visible)}>{bulkSaving?"Applying...":"Apply"+(possible&&possible!==selected.length?" ("+possible+")":"")}</button>
      </div>
    </div>;
  }

  async function changeRecord(log: AuditRow) {
    if (actionPending || !audit.data?.canManage) return;
    const restoring = Boolean(log.archived_at);
    if (!restoring && !window.confirm(`Delete audit record #${log.id} from the active list? The original audit event is retained and can be restored from Deleted records.`)) return;
    setBusyId(log.id);
    setMessage(null);
    try {
      await adminFetch(`/api/admin/audit-records/${log.id}${restoring ? "/restore" : ""}`, { method: restoring ? "POST" : "DELETE" });
      clearSelection();
      refreshNotificationCounts();
      setMessage({ text: restoring ? "Record restored to the active list." : "Record moved to Deleted records. Audit history is preserved." });
      audit.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not update the record.", error: true });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="Security Settings" description="Review administrative activity and account events." />
      <SecurityTabs/>
      {message && <AdminFeedback message={message} />}
      <section className="cf-panel" aria-label="Admin audit logs" aria-busy={audit.loading}>
        <AdminPanelHeader title={showAlerts ? "Security Alerts" : "Audit Log"} icon="security"
          description={showAlerts ? "Failed sign-ins, reCAPTCHA changes and audit record actions from the last 24 hours."
            : "Delete records from the active list without erasing the original audit history."}
          action={showAlerts ? <Link className="cf-button cf-button-small" href="/admin/security">View Audit Log</Link> : undefined} />
        {!showAlerts && <nav className="cf-filter-tabs" aria-label="Filter audit records">
            {([["active", "Active records"], ["deleted", "Deleted records"], ["all", "All records"]] as const).map(([value, label]) => (
              <button key={value} type="button" aria-current={view === value ? "page" : undefined} disabled={actionPending}
                className="cf-button cf-button-small cf-filter-tab"
                onClick={() => { clearSelection(); setView(value); setMessage(null); }}>{label}</button>
            ))}
          </nav>}
        <AdminResult {...audit} empty={showAlerts ? "No security alerts in the last 24 hours"
          : view === "deleted" ? "No deleted records" : "No audit events yet"} icon="security">
          {logs.length > 0 && <AdminTable label="Audit log" searchFields={canManage ? ["user_name", "action", "entity_type", "ip_address", "security_search"] : ["user_name", "action", "entity_type"]} rows={logs} toolbar={audit.data?.canManage?bulkToolbar:undefined} onFiltersChanged={clearSelection} columns={[
            ...(audit.data?.canManage ? [{title:"",layout:"selection" as const,cell:(log:AuditRow)=><input type="checkbox" className="cf-check-input" aria-label={"Select record #"+log.id} checked={selectedIds.includes(log.id)} disabled={actionPending} onChange={e=>toggleOne(log.id,e.target.checked)}/>}]:[]),
            { title: "Timestamp", cell: (log) => <time className="cf-cell-date" dateTime={log.created_at}>{new Date(log.created_at).toLocaleString()}</time> },
            { title: "User", cell: (log) => <span className="cf-cell-title">{log.user_name || "System"}</span> },
            { title: "Action", layout: "wide", cell: (log) => <AuditActionDetails log={log} canManage={canManage} /> },
            { title: "Entity", cell: (log) => <>{log.entity_type || "-"}{log.entity_id ? ` #${log.entity_id}` : ""}</> },
            { title: "IP Address", cell: (log) => canManage ? <span title={log.security_activity?.ipScope || undefined}>{log.ip_address || "-"}</span> : "-" },
            ...(canManage ? [
              { title: "Device", cell: (log: AuditRow) => securityActivityCell(log.security_activity?.deviceType) },
              { title: "Browser", cell: (log: AuditRow) => securityActivityCell(log.security_activity?.browser) },
              { title: "OS", cell: (log: AuditRow) => securityActivityCell(log.security_activity?.operatingSystem) },
              ...(showLocation ? [{ title: "Location (approx.)", cell: (log: AuditRow) => securityActivityCell(log.security_activity?.location) }] : [])
            ] : []),
            ...(!showAlerts && view !== "active" ? [{ title: "Deleted", cell: (log: AuditRow) => log.archived_at ? <><time dateTime={log.archived_at}>{new Date(log.archived_at).toLocaleString()}</time>{log.archived_by_name && <div>{log.archived_by_name}</div>}</> : "-" }] : []),
            ...(audit.data?.canManage ? [{
              title: "Actions", layout: "actions" as const, cell: (log: AuditRow) => {
                return <button type="button" className={`cf-button cf-button-small${log.archived_at ? "" : " cf-button-danger"}`}
                  disabled={actionPending} aria-label={`${log.archived_at ? "Restore" : "Delete"} record #${log.id}`}
                  onClick={() => void changeRecord(log)}>
                  <AdminOutlineIcon name={log.archived_at ? "refresh" : "trash"} size={15} />
                  {busyId === log.id ? "Updating..." : log.archived_at ? "Restore" : "Delete"}
                </button>;
              }
            }] : [])
          ]} />}
        </AdminResult>
      </section>
    </div>
  );
}
