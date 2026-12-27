import { createHearing, type Heard } from "../src/model/hearing.ts";

/** Listens to a microphone and tells only what kind of thing was heard. The sound never leaves this page. */
export async function listen(device: string, sensitivity: () => number, on: (heard: Heard) => void, level: (now: number) => void, ended: () => void): Promise<{ stop(): void }> {
  // Without the browser's own cleaning, which takes music for noise and removes it.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(device && { deviceId: { exact: device } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const context = new AudioContext(), source = context.createMediaStreamSource(stream), low = context.createBiquadFilter(), both = context.createChannelMerger(2);
  low.type = "lowpass";
  low.frequency.value = 150;
  source.connect(both, 0, 0);
  source.connect(low).connect(both, 0, 1);
  // Runs along with the sound, also while the page is behind another window, where a timer would nearly stop.
  const meter = context.createScriptProcessor(1024, 2, 1), hearing = createHearing(), loud = (d: Float32Array) => Math.sqrt(d.reduce((sum, v) => sum + v * v, 0) / d.length);
  meter.onaudioprocess = ({ inputBuffer: b }) => {
    const [all, bass] = [0, 1].map((c) => Math.min(1, loud(b.getChannelData(c)) * sensitivity())), heard = hearing.step({ all, bass }, b.duration);
    level(all);
    if (heard) on(heard);
  };
  both.connect(meter).connect(context.destination);
  stream.getAudioTracks()[0].onended = ended;
  return { stop() { meter.onaudioprocess = null; for (const t of stream.getTracks()) t.stop(); void context.close(); } };
}
