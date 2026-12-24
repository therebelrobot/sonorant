// Export write-failure UI state (phase 6 S4.1; §4.2 gap).
//
// A failed export must never imply the member's data was lost. The copy states
// plainly that nothing was changed and offers a retry, as text — never colour
// or motion alone.

export const EXPORT_COPY = {
  error: {
    heading: "Export could not be saved",
    body: "There may not be enough space, or the browser blocked the download. Nothing was changed.",
    action: "Try again",
  },
};

/**
 * The view model for a failed write, kept pure so the exact accessible copy is
 * covered by a test and cannot drift from the S4.1 screen spec.
 * @returns {{ heading: string, body: string, action: string }}
 */
export function exportFailure() {
  const { heading, body, action } = EXPORT_COPY.error;
  return { heading, body, action };
}
