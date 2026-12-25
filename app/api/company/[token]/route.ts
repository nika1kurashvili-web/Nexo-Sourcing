import { companyDenied, companyScope, SIGNED_IN } from "@/lib/company-portal";
import { supplierJson } from "@/lib/supplier-http";

export const dynamic = "force-dynamic";

// Used by the portal pages to notice a sign-out (401) or a revoked link (404) without reloading.
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  try { await companyScope(token); return supplierJson({ active: true }); }
  catch (error) {
    const response = companyDenied(error);
    // A temporary fault must not hide a signed-in company's half-filled order.
    return token === SIGNED_IN && response.status === 404 ? supplierJson({ error: "Please try again." }, 503) : response;
  }
}
