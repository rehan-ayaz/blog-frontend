import { redirect } from "next/navigation";

// Authenticated dashboard layout handles sessions; unmatched admin URLs return
// to the dashboard instead of showing the unrelated public website 404.
export default function MissingAdminRoute() {
  redirect("/admin");
}