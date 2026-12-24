import {
  BlobSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  WEBM,
  MP4,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  WebMOutputFormat,
} from "mediabunny";

/** MediaRecorder emits live fragments. Write a regular movie with duration and seek tables for the complete race. */
export async function finalizeRaceVideo(blob: Blob, extension: string, fps: number): Promise<Blob> {
  const input = new Input({ formats: [MP4, WEBM], source: new BlobSource(blob) });
  try {
    const track = await input.getPrimaryVideoTrack();
    const codec = await track?.getCodec();
    const decoderConfig = await track?.getDecoderConfig();
    if (!track || !codec || !decoderConfig) throw new Error("Recording has no encoded video track");

    const mp4 = extension === "mp4";
    const type = mp4 ? "video/mp4" : "video/webm";
    let movie = new Blob([], { type });
    // Keep large recordings in Blob storage. Rewriting a header only slices the existing file.
    const target = new StreamTarget(
      new WritableStream({
        write({ data, position }) {
          const gap = Math.max(0, position - movie.size);
          movie = new Blob(
            [movie.slice(0, position), new Uint8Array(gap), data, movie.slice(position + data.byteLength)],
            { type }
          );
        },
      }),
      { chunked: true }
    );
    const output = new Output({
      target,
      format: mp4 ? new Mp4OutputFormat({ fastStart: "reserve" }) : new WebMOutputFormat(),
    });
    const source = new EncodedVideoPacketSource(codec);
    const stats = await track.computePacketStats();
    output.addVideoTrack(source, { maximumPacketCount: stats.packetCount });
    await output.start();
    let copied = 0;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      // Some MediaRecorder implementations give the last sample zero duration.
      await source.add(
        packet.duration > 0 ? packet : packet.clone({ duration: 1 / fps }),
        copied === 0 ? { decoderConfig } : undefined
      );
      copied += 1;
      // The race goes on behind the save button, so let a frame through now and then.
      // Not in a background tab, where every timer would add up to a second.
      if (copied % 100 === 0 && !document.hidden) await new Promise(resolve => setTimeout(resolve));
    }
    if (copied === 0) throw new Error("Recording has no video samples");
    await output.finalize();
    return movie;
  } finally {
    input.dispose();
  }
}
