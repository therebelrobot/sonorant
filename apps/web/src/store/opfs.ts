// OPFS audio store (TDD §7). Browser and worker only.
//
// Writes a 32-bit float mono WAV: a placeholder header, the PCM, then the two size
// fields patched on close. Reads a stored recording back for the A/B view.

import { u32Bytes, wavHeader } from "./wav.ts";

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
  const handle = await root.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();

  let dataBytes = 0;
  await writable.write(wavHeader(sampleRate, 0));

  return {
    async write(samples) {
      const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
      await writable.write(bytes);
      dataBytes += bytes.byteLength;
    },
    async close() {
      // Patch the RIFF and data sizes now that the length is known.
      await writable.seek(4);
      await writable.write(u32Bytes(36 + dataBytes));
      await writable.seek(40);
      await writable.write(u32Bytes(dataBytes));
      await writable.close();
    },
  };
}
