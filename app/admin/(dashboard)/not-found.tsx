import Link from "next/link";

export default function AdminNotFound() {
  return <div className="cf-workspace">
    <div className="cf-page-heading"><h1>Page not found</h1><p>This admin page is no longer available.</p></div>
    <section className="cf-panel">
      <div className="cf-panel-body">
        <p>Return to the dashboard to continue working.</p>
        <Link href="/admin" className="cf-button cf-button-primary">Go to Dashboard</Link>
      </div>
    </section>
  </div>;
}