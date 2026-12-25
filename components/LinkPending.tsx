"use client";

import { useLinkStatus } from "next/link";

// A small spinner inside a <Link> while its page is being prepared, so a click gives instant feedback.
// It replaces the loading.tsx files: with those, the screen kept the old values after every save until a manual reload.
export function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="link-pending" role="status" aria-label="Loading" /> : null;
}
