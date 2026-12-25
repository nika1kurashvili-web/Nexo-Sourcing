"use client";

import type { MouseEvent, ReactNode } from "react";

// Wraps an order form that has one "save everything" button and small per-line buttons (Approve, Mark ready, Remove).
// A per-line button reloads the lines, which silently threw away typed but unsaved numbers. Now it asks first.
export function UnsavedGuard({ children }: { children: ReactNode }) {
  function check(event: MouseEvent<HTMLDivElement>) {
    const button = (event.target as HTMLElement).closest("button");
    if (!button || button.type !== "submit" || button.dataset.saves !== undefined || !button.form) return;
    const dirty = Array.from(button.form.elements).some(field =>
      field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? !!field.name && field.type !== "hidden" && field.value !== field.defaultValue
        : field instanceof HTMLSelectElement ? Array.from(field.options).some(option => option.selected !== option.defaultSelected) && field.value !== (Array.from(field.options).find(option => option.defaultSelected) ?? field.options[0])?.value
          : false);
    if (dirty && !confirm("You typed changes that are not saved yet. Continue and lose them?")) { event.preventDefault(); event.stopPropagation(); }
  }
  return <div onClickCapture={check}>{children}</div>;
}
