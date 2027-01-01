import { useRef, useState } from "react";
import type { ReactNode } from "react";

/** A preformatted code sample with a copy control and accessible status. */
export function Code({ children, label }: { children: ReactNode; label?: string }) {
  const codeRef = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  const copy = async () => {
    const text = codeRef.current?.textContent ?? "";
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("Clipboard API unavailable");
      }
      setStatus("copied");
    } catch {
      const node = codeRef.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setStatus("error");
    }
  };

  const name = label ? `${label} code` : "code";
  return (
    <figure className="code">
      <figcaption className="code__bar">
        {label && <span className="code__label">{label}</span>}
        <span
          className={`code__status${status === "error" ? " code__status--error" : ""}`}
          role="status"
          aria-live="polite"
        >
          {status === "copied"
            ? "Copied."
            : status === "error"
              ? "Copy failed. The code is selected — press Ctrl/Cmd+C to copy."
              : ""}
        </span>
        <button type="button" className="code__copy" onClick={copy} aria-label={`Copy ${name}`}>
          Copy
        </button>
      </figcaption>
      <pre className="code__pre" tabIndex={0}>
        <code ref={codeRef}>{children}</code>
      </pre>
    </figure>
  );
}
