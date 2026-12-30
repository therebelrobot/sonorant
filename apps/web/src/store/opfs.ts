// OPFS audio store (TDD §7). Browser and worker only.
//
// Writes a 32-bit float mono WAV. Each chunk goes through an OPFS sync access
// handle and is flushed with the RIFF/data sizes kept current, so reloading or
// closing the page mid-recording keeps the audio already captured instead of
// leaving an uncommitted writable stream and a 0-byte file. Reads a stored
// recording back for the A/B view.

import { WAV_HEADER_BYTES, wavHeader } from "./wav.ts";

// OPFS sync access handles are worker-only and not in the TypeScript DOM lib yet.
interface SyncAccessHandle {
  write(data: ArrayBufferView, options?: { at?: number }): number;
  flush(): void;
  close(): void;
}

interface SyncAccessFileHandle extends FileSystemFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
}

/** Read a stored OPFS file, or null when it is absent or unreadable. */
export async function readOpfsFile(
  fileName,
  storage = globalThis.navigator?.storage,
) {
  try {
    const root = await storage.getDirectory();
    const handle = await root.getFileHandle(fileName);
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

export async function opfsWavSink(
  fileName,
  sampleRate,
  storage = globalThis.navigator?.storage,
) {
  const root = await storage.getDirectory();
  const handle = (await root.getFileHandle(fileName, { create: true })) as SyncAccessFileHandle;
  const access = await handle.createSyncAccessHandle();

  let dataBytes = 0;
  let closed = false;

  const writeHeader = () => access.write(wavHeader(sampleRate, dataBytes), { at: 0 });
  writeHeader();

  return {
    async write(samples) {
      if (closed) return;
      const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
      access.write(bytes, { at: WAV_HEADER_BYTES + dataBytes });
      dataBytes += bytes.byteLength;
      // Write the data before the header so an interruption never leaves sizes
      // that claim bytes not yet on disk.
      writeHeader();
      access.flush();
    },
    async close() {
      if (closed) return;
      writeHeader();
      access.flush();
      access.close();
      closed = true;
    },
  };
}
