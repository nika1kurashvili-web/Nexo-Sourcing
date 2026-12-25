"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

export function SupplierSession({ token, endpoint, children }: { token: string; endpoint?: string; children: ReactNode }) {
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
        const result = await fetch(endpoint ?? `/api/supplier/${token}`, { cache: "no-store", referrerPolicy: "no-referrer" });
        if (!disposed) {
          // Only an explicit "link invalid" answer (404) hides the page. Network
          // errors and temporary server errors must not destroy a half-filled form.
          if (result.status === 404) setUnavailable(true);
          else if (result.ok) {
            setUnavailable(false);
            // The link is checked often (tiny request), the whole page is loaded again at most every 2 minutes.
            if (Date.now() - refreshed >= 120_000) { refreshed = Date.now(); router.refresh(); }
          }
        }
      } catch { /* offline or temporary failure: keep the form, retry on next check */ }
      finally { checking = false; }
    }
    const interval = setInterval(() => void check(), 30000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => { disposed = true; clearInterval(interval); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
  }, [token, endpoint, router]);
  if (unavailable) return <p className="card">This supplier link is invalid or no longer active.</p>;
  return <>{children}</>;
}
