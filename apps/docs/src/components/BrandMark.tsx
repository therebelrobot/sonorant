/**
 * Direction B "The Chamber": an open chamber stroke with a pulse dot at its
 * mouth, on a navy tile. Inline SVG so the docs site never makes a request.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      width="28"
      height="28"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="64" height="64" rx="12" fill="#12303F" />
      <path
        d="M40 20 H28 A8 8 0 0 0 20 28 V36 A8 8 0 0 0 28 44 H40"
        fill="none"
        stroke="#7FD1FF"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <circle cx="46" cy="32" r="5" fill="#FFD27F" />
    </svg>
  );
}
