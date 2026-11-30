const SARVAM_SAMPLE_RATE = 16_000;

export async function convertToSarvamWav(blob) {
  const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
  if (!AudioContextClass) throw new Error("Audio conversion is not supported by this browser.");

  const context = new AudioContextClass();
  try {
    const audioBuffer = await context.decodeAudioData(await blob.arrayBuffer());
    return encodeWav(audioBuffer);
  } finally {
    await context.close();
  }
}

export function encodeWav(audioBuffer) {
  const frameCount = Math.floor((audioBuffer.length * SARVAM_SAMPLE_RATE) / audioBuffer.sampleRate);
  const wavBuffer = new ArrayBuffer(44 + frameCount * 2);
  const view = new DataView(wavBuffer);
  const channels = Array.from({ length: audioBuffer.numberOfChannels }, (_, index) =>
    audioBuffer.getChannelData(index));

  writeText(view, 0, "RIFF");
  view.setUint32(4, wavBuffer.byteLength - 8, true);
  writeText(view, 8, "WAVE");
  writeText(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SARVAM_SAMPLE_RATE, true);
  view.setUint32(28, SARVAM_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(view, 36, "data");
  view.setUint32(40, frameCount * 2, true);

  const ratio = audioBuffer.sampleRate / SARVAM_SAMPLE_RATE;
  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * ratio;
    const end = Math.min((frame + 1) * ratio, audioBuffer.length);
    let sampleTotal = 0;
    let weightTotal = 0;
    for (let sourceFrame = Math.floor(start); sourceFrame < end; sourceFrame += 1) {
      const weight = Math.min(end, sourceFrame + 1) - Math.max(start, sourceFrame);
      const monoSample = channels.reduce((sum, channel) => sum + channel[sourceFrame], 0) / channels.length;
      sampleTotal += monoSample * weight;
      weightTotal += weight;
    }
    const sample = Math.max(-1, Math.min(1, sampleTotal / weightTotal));
    view.setInt16(44 + frame * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }

  return new Blob([wavBuffer], { type: "audio/wav" });
}

function writeText(view, offset, text) {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}
