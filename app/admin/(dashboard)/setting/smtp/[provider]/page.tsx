import { notFound } from "next/navigation";
import { AdminSmtpProviderDetail } from "@/components/admin/AdminSmtpProviderDetail";
import { smtpProviderCatalog } from "@/components/admin/smtp-provider-catalog";

export default async function SmtpProviderPage({ params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!smtpProviderCatalog.some(({ id }) => id === provider)) notFound();
  return <AdminSmtpProviderDetail key={provider} providerId={provider} />;
}
