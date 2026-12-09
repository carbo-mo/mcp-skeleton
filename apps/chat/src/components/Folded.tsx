import type { ReactNode } from "react";

/** One line for a result; the full card, chart or table opens on request. */
export default function Folded({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="folded">
      <summary><span>{label}</span><span className="folded-do" /></summary>
      {children}
    </details>
  );
}
