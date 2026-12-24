import { afterEach, expect, it, vi } from "vitest";
import {
  BlobSource,
  BufferTarget,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Output,
  WEBM,
  WebMOutputFormat,
} from "mediabunny";
import { finalizeRaceVideo } from "../finalizeRaceVideo";

afterEach(() => vi.unstubAllGlobals());

/** Written front to back, like the file of a MediaRecorder. */
const liveRecording = async (frames: number) => {
  const target = new BufferTarget();
  const output = new Output({ target, format: new WebMOutputFormat({ appendOnly: true }) });
  const source = new EncodedVideoPacketSource("vp8");
  output.addVideoTrack(source);
  await output.start();
  for (let i = 0; i < frames; i += 1) {
    const data = Uint8Array.of(i & 255, i >> 8, 7);
    const packet = new EncodedPacket(data, i % 60 === 0 ? "key" : "delta", i / 30, 1 / 30);
    await source.add(packet, { decoderConfig: { codec: "vp8", codedWidth: 1280, codedHeight: 720 } });
  }
  await output.finalize();
  return new Blob([target.buffer!], { type: "video/webm" });
};

const packetsOf = async (blob: Blob) => {
  const input = new Input({ formats: [WEBM], source: new BlobSource(blob) });
  const track = (await input.getPrimaryVideoTrack())!;
  const packets: string[] = [];
  for await (const { data, timestamp, type } of new EncodedPacketSink(track).packets()) {
    packets.push(`${type} ${timestamp.toFixed(2)} ${data.join()}`);
  }
  return packets;
};

it.each([
  ["lets the page through now and then", false, 2],
  ["does not wait for the slow timers of a background tab", true, 0],
])("keeps every frame of the recording and %s", async (_, hidden, pauses) => {
  vi.stubGlobal("document", { hidden });
  const timers = vi.spyOn(globalThis, "setTimeout");
  const recording = await liveRecording(250);
  timers.mockClear();
  const movie = await finalizeRaceVideo(recording, "webm", 30);
  expect(timers).toHaveBeenCalledTimes(pauses);
  timers.mockRestore();
  const packets = await packetsOf(movie);
  expect(packets).toHaveLength(250);
  expect(packets).toEqual(await packetsOf(recording));
});
