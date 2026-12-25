"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

// Hides the page when the company was signed out (401) or its old link was revoked (404). Network errors never destroy a half-filled order.
export function CompanySession({ token, children }: { token: string; children: ReactNode }) {
  const router = useRouter();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let disposed = false;
    let checking = false;
    let refreshed = Date.now();
    async function check() {
      // A tab in the background asks for nothing; it checks again as soon as it is opened.
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      try {
        const result = await fetch(`/api/company/${token}`, { cache: "no-store", referrerPolicy: "no-referrer" });
        if (!disposed) {
          if (result.status === 401 || result.status === 404) setUnavailable(true);
          else if (result.ok) {
            setUnavailable(false);
            // The link is checked often (tiny request), the whole page is loaded again at most every 2 minutes.
            if (Date.now() - refreshed >= 120_000) { refreshed = Date.now(); router.refresh(); }
          }
        }
      } catch { /* offline: keep the page */ }
      finally { checking = false; }
    }
    const interval = setInterval(() => void check(), 60000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => { disposed = true; clearInterval(interval); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
  }, [token, router]);
  if (unavailable && token === "me") return <p className="card">You are signed out. <a href="/login">Sign in again</a></p>;
  if (unavailable) return <p className="card">This link is invalid or no longer active.</p>;
  return <>{children}</>;
}
