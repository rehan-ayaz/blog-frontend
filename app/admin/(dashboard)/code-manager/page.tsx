import { Suspense } from "react";
import { CodeManagerWorkspace } from "@/components/admin/code-manager/CodeManagerWorkspace";

export default function AdminCodeManagerPage() {
  return (
    <Suspense fallback={<div className="cf-workspace"><p>Loading Code Manager…</p></div>}>
      <CodeManagerWorkspace />
    </Suspense>
  );
}
