import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === "/supplier" || path.startsWith("/supplier/") || path === "/api/supplier" || path.startsWith("/api/supplier/") || path.startsWith("/api/supplier-catalog/")
    || path === "/company" || path.startsWith("/company/") || path.startsWith("/api/company/")) {
    const response = NextResponse.next();
    // Product photos set their own (private) cache time; everything else is never stored.
    if (!/^\/api\/(supplier-catalog|company)\/[^/]+\/images\//.test(path)) response.headers.set("Cache-Control", "private, no-store, max-age=0");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
    return response;
  }
  return updateSession(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"]
};
