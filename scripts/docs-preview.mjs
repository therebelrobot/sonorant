// Shared loopback target for the docs preview server check.
//
// Vite's preview host defaults to `localhost`, which can resolve to `::1` on a
// dual-stack host while Node's fetch probes `127.0.0.1` (or vice versa). Pinning
// both the server and the check to one explicit loopback address keeps them in
// step and never exposes the preview server to the LAN.

export const DOCS_PREVIEW_HOST = "127.0.0.1";

export function docsPreviewUrl(port, basePath = "/sonorant/") {
  return `http://${DOCS_PREVIEW_HOST}:${port}${basePath}`;
}

export function docsPreviewArgs(port) {
  return [
    "run",
    "preview",
    "-w",
    "@sonorant/docs",
    "--",
    "--host",
    DOCS_PREVIEW_HOST,
    "--port",
    String(port),
    "--strictPort",
  ];
}
