"use client";

import { useEffect, useRef, useState } from "react";

// After a new deployment, a page that was left open still points at files and server actions of the old one:
// buttons and links then do nothing until the page is reloaded. This notices that and shows a reload bar.
const STALE_ERRORS = /ChunkLoadError|Loading chunk|Failed to find Server Action|Failed to fetch dynamically imported module|Importing a module script failed|older or newer deployment/i;

export function VersionWatch({ initialId }: { initialId: string }) {
  const first = useRef(initialId);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let stopped = false;
    async function check() {
      try {
        const response = await fetch("/api/build-id", { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (!stopped && data?.id && data.id !== first.current) setStale(true);
      } catch { /* offline or blocked: try again later */ }
    }
    function onError(event: Event) {
      const reason = (event as PromiseRejectionEvent).reason;
      const message = String(reason?.message ?? reason ?? (event as ErrorEvent).message ?? "");
      if (STALE_ERRORS.test(message)) setStale(true);
    }
    function onVisible() { if (document.visibilityState === "visible") void check(); }
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onError);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    const timer = window.setInterval(check, 5 * 60 * 1000);
    void check();
    return () => {
      stopped = true;
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onError);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, []);

  if (!stale) return null;
  return (
    <div role="alert" className="version-banner">
      <span>A new version of the site is available. Reload the page so everything keeps working.</span>
      <button type="button" className="btn sm" onClick={() => window.location.reload()}>Reload now</button>
    </div>
  );
}
