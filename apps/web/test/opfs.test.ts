// S5.2 tests: the OPFS WAV sink commits each chunk and keeps the header sizes
// current before close(), so leaving the page does not discard the recording.

import { test } from "node:test";
import assert from "node:assert/strict";

import { opfsWavSink } from "../src/store/opfs.ts";
import { WAV_HEADER_BYTES } from "../src/store/wav.ts";

function fakeStorage() {
  const file = new Uint8Array(0);
  const state = { bytes: file, flushes: 0, closed: false };

  const access = {
    write(data, options = {}) {
      const view =
        data instanceof Uint8Array ? data : new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length);
      const at = options.at ?? 0;
      const end = at + view.byteLength;
      if (end > state.bytes.length) {
        const grown = new Uint8Array(end);
        grown.set(state.bytes);
        state.bytes = grown;
      }
      state.bytes.set(view, at);
      return view.byteLength;
    },
    flush() {
      state.flushes += 1;
    },
    close() {
      state.closed = true;
    },
  };

  return {
    state,
    storage: {
      async getDirectory() {
        return {
          async getFileHandle() {
            return {
              async createSyncAccessHandle() {
                return access;
              },
            };
          },
        };
      },
    },
  };
}

function readHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { riffSize: view.getUint32(4, true), dataSize: view.getUint32(40, true) };
}

test("each chunk is durable with current WAV sizes before close()", async () => {
  const { state, storage } = fakeStorage();
  const sink = await opfsWavSink("rec.wav", 48000, storage);

  assert.equal(state.bytes.length, WAV_HEADER_BYTES);
  assert.deepEqual(readHeader(state.bytes), { riffSize: 36, dataSize: 0 });

  const samples = new Float32Array([0.25, -0.5, 0.75]);
  await sink.write(samples);

  assert.equal(state.closed, false, "not closed yet");
  assert.ok(state.flushes >= 1, "the chunk is flushed as it is written");
  assert.equal(state.bytes.length, WAV_HEADER_BYTES + samples.byteLength);
  assert.deepEqual(readHeader(state.bytes), {
    riffSize: 36 + samples.byteLength,
    dataSize: samples.byteLength,
  });

  const pcm = new Uint8Array(
    state.bytes.buffer,
    state.bytes.byteOffset + WAV_HEADER_BYTES,
    samples.byteLength,
  );
  assert.deepEqual(Array.from(new Float32Array(pcm.buffer, pcm.byteOffset, 3)), [0.25, -0.5, 0.75]);
});

test("a second chunk extends the same committed file and close is idempotent", async () => {
  const { state, storage } = fakeStorage();
  const sink = await opfsWavSink("rec.wav", 44100, storage);

  await sink.write(new Float32Array([0.1, 0.2]));
  await sink.write(new Float32Array([0.3, 0.4]));

  const dataBytes = 4 * 4;
  assert.equal(state.bytes.length, WAV_HEADER_BYTES + dataBytes);
  assert.deepEqual(readHeader(state.bytes), { riffSize: 36 + dataBytes, dataSize: dataBytes });

  await sink.close();
  assert.equal(state.closed, true);
  await sink.close();
  await sink.write(new Float32Array([9]));
  assert.equal(state.bytes.length, WAV_HEADER_BYTES + dataBytes, "writes after close are ignored");
});
