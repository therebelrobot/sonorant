import type { ReactNode } from "react";

export function Callout({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "caution";
  title: string;
  children: ReactNode;
}) {
  return (
    <aside className={`callout callout--${tone}`} aria-label={title}>
      <p className="callout__kicker">{tone === "caution" ? "Caution" : "Note"}</p>
      <p className="callout__title">{title}</p>
      <div className="callout__body">{children}</div>
    </aside>
  );
}
