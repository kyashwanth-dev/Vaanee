import test from "node:test";
import assert from "node:assert/strict";
import { encodeWav } from "./audio.js";

test("encodes resampled mono PCM as Sarvam-compatible WAV", async () => {
  const audioBuffer = {
    length: 4,
    numberOfChannels: 2,
    sampleRate: 32_000,
    getChannelData: (channel) => Float32Array.from(channel === 0
      ? [-1, -0.5, 0.5, 1]
      : [0, 0, 0, 0]),
  };

  const wav = encodeWav(audioBuffer);
  const buffer = await wav.arrayBuffer();
  const view = new DataView(buffer);

  assert.equal(wav.type, "audio/wav");
  assert.equal(buffer.byteLength, 48);
  assert.equal(new TextDecoder().decode(new Uint8Array(buffer, 0, 4)), "RIFF");
  assert.equal(new TextDecoder().decode(new Uint8Array(buffer, 8, 4)), "WAVE");
  assert.equal(view.getUint32(24, true), 16_000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getInt16(44, true), -12_288);
  assert.equal(view.getInt16(46, true), 12_287);
});
