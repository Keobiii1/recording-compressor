// Compresses one chunk of the recording. Several of these run at the same time.
import * as MB from './vendor/mediabunny.min.js';

let video;

onmessage = async ({ data: { file, config, start, first, last } }) => {
  try {
    video ??= await new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS }).getPrimaryVideoTrack();
    const { width, height, framerate: fps } = config;
    const resize = width !== video.displayWidth || height !== video.displayHeight;
    const canvas = resize ? new OffscreenCanvas(width, height) : null;
    const context = canvas?.getContext('2d', { alpha: false });

    const packets = [];
    let meta, failed;
    const encoder = new VideoEncoder({
      output: (chunk, info) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        packets.push({ data, type: chunk.type, timestamp: chunk.timestamp / 1e6, duration: chunk.duration / 1e6 });
        meta ??= info;
      },
      error: e => { failed ??= e; },
    });
    encoder.configure(config);

    // Reading H.264 on the processor is quicker here: frames from the graphics card would have to be copied back first.
    // Other formats, such as HEVC, may only work on the graphics card.
    const sink = new MB.VideoSampleSink(video, { hardwareAcceleration: video.codec === 'avc' ? 'prefer-software' : 'no-preference' });
    const times = Array.from({ length: last - first }, (_, k) => start + (first + k) / fps);
    let n = first;
    for await (const sample of sink.samplesAtTimestamps(times)) {
      if (failed) throw failed;
      if (sample) {
        const timing = { timestamp: Math.round(n / fps * 1e6), duration: Math.round(1e6 / fps) };
        let frame;
        if (canvas) {
          sample.draw(context, 0, 0, width, height);
          frame = new VideoFrame(canvas, timing);
        } else {
          const original = sample.toVideoFrame();
          frame = new VideoFrame(original, timing);
          original.close();
        }
        encoder.encode(frame);
        frame.close();
        sample.close();
      }
      n++;
      postMessage({ progress: true });
      while (encoder.encodeQueueSize > 4 && !failed) await new Promise(r => encoder.addEventListener('dequeue', r, { once: true }));
    }
    await encoder.flush();
    encoder.close();
    if (failed) throw failed;
    postMessage({ packets, meta }, packets.map(p => p.data.buffer));
  } catch (e) {
    postMessage({ error: e?.message || String(e) });
  }
};
