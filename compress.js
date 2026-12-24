import * as MB from './mediabunny.min.js';
import { groupParts } from './parts.js';

const CHUNK = 60;                 // seconds; each chunk is compressed on its own, so several run at once
const MAX_W = 1920, MAX_H = 1200; // bigger screens are scaled down to this
const WORKERS = Math.min(6, Math.max(2, Math.floor((navigator.hardwareConcurrency || 4) / 2)));

export class UserError extends Error {}

export async function compress(file, onProgress = () => {}) {
  if (!('VideoEncoder' in window)) throw new UserError('This browser can’t compress video. Please open this page in Chrome or Edge.');

  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  let video;
  try { video = await input.getPrimaryVideoTrack(); } catch { /* not a video file */ }
  if (!video) throw new UserError('That file isn’t a video this page can read. Try an MP4 or WebM recording.');
  if (!await video.canDecode()) throw new UserError('This browser can’t open that video’s format. Record it again with the Snipping Tool, or try Edge.');

  const duration = await video.computeDuration();
  const fps = duration > 600 ? 5 : 10; // long recordings get fewer frames, so they stay small and finish sooner
  const scale = Math.min(1, MAX_W / video.displayWidth, MAX_H / video.displayHeight);
  const width = Math.floor(video.displayWidth * scale / 2) * 2;
  const height = Math.floor(video.displayHeight * scale / 2) * 2;
  const resize = width !== video.displayWidth || height !== video.displayHeight;

  const config = {
    codec: 'av01.0.12M.08', width, height, framerate: fps, bitrate: 80_000, bitrateMode: 'constant',
    latencyMode: 'realtime', contentHint: 'text',
    hardwareAcceleration: 'prefer-software', // graphics-card encoders blur small text at this size
  };
  const support = await VideoEncoder.isConfigSupported(config).catch(() => null);
  if (!support?.supported) throw new UserError('This browser can’t make AV1 video. Please update Chrome or Edge and try again.');

  const frames = Math.max(1, Math.ceil(duration * fps));
  const perChunk = CHUNK * fps;
  const chunks = Array.from({ length: Math.ceil(frames / perChunk) }, () => ({ video: [], audio: [], bytes: 0 }));
  let done = 0, next = 0, failed = null;

  async function encodeChunk(i) {
    const first = i * perChunk, last = Math.min(frames, first + perChunk);
    const encoder = new VideoEncoder({
      output: (packet, meta) => {
        chunks[i].video.push([MB.EncodedPacket.fromEncodedChunk(packet), meta]);
        chunks[i].bytes += packet.byteLength + 16;
      },
      error: e => { failed ??= e; },
    });
    encoder.configure(config);
    const canvas = resize ? new OffscreenCanvas(width, height) : null;
    const context = canvas?.getContext('2d', { alpha: false });
    const times = Array.from({ length: last - first }, (_, k) => (first + k) / fps);
    let n = first;
    try {
      for await (const sample of new MB.VideoSampleSink(video).samplesAtTimestamps(times)) {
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
        onProgress(++done / frames);
        while (encoder.encodeQueueSize > 4 && !failed) await new Promise(r => encoder.addEventListener('dequeue', r, { once: true }));
      }
      await encoder.flush();
    } catch (e) {
      failed ??= e;
      throw failed;
    } finally {
      if (encoder.state !== 'closed') encoder.close();
    }
  }
  const worker = async () => { while (next < chunks.length && !failed) await encodeChunk(next++); };

  const [sound] = await Promise.all([compressSound(input), ...Array.from({ length: WORKERS }, worker)]);

  for (const packet of sound?.packets ?? []) {
    const chunk = chunks[Math.min(chunks.length - 1, Math.max(0, Math.floor(packet.timestamp / CHUNK)))];
    chunk.audio.push(packet);
    chunk.bytes += packet.byteLength + 8;
  }

  const groups = groupParts(chunks.map(c => c.bytes));
  const base = file.name.replace(/\.[^.]+$/, '');
  const files = [];
  for (const [p, group] of groups.entries()) {
    const name = `${base}${groups.length > 1 ? ` (part ${p + 1} of ${groups.length})` : ''} - small.mp4`;
    files.push(await writeFile(name, group.map(i => chunks[i]), group[0] * CHUNK, sound?.config));
  }
  return { files, duration, hasSound: !!sound };
}

// Voice only needs a small mono track.
async function compressSound(input) {
  const track = await input.getPrimaryAudioTrack();
  if (!track) return null;
  const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target: new MB.BufferTarget() });
  const conversion = await MB.Conversion.init({
    input, output, showWarnings: false,
    video: { discard: true },
    audio: { codec: 'opus', bitrate: 24_000, numberOfChannels: 1, sampleRate: 48_000, forceTranscode: true },
  });
  if (!conversion.isValid) throw new UserError('This browser can’t read the sound in that video. Record it again without sound, or try Edge.');
  await conversion.execute();
  const small = await new MB.Input({ source: new MB.BufferSource(output.target.buffer), formats: MB.ALL_FORMATS }).getPrimaryAudioTrack();
  const packets = [];
  for await (const packet of new MB.EncodedPacketSink(small).packets()) packets.push(packet);
  return { packets, config: await small.getDecoderConfig() };
}

async function writeFile(name, chunks, start, soundConfig) {
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
  const picture = new MB.EncodedVideoPacketSource('av1');
  output.addVideoTrack(picture);
  const sound = soundConfig && chunks.some(c => c.audio.length) ? new MB.EncodedAudioPacketSource('opus') : null;
  if (sound) output.addAudioTrack(sound);
  await output.start();
  const shift = packet => packet.clone({ timestamp: Math.max(0, packet.timestamp - start) });
  const addPicture = async () => {
    for (const c of chunks) for (const [packet, meta] of c.video) await picture.add(shift(packet), meta);
    picture.close();
  };
  const addSound = async () => {
    for (const c of chunks) for (const packet of c.audio) await sound.add(shift(packet), { decoderConfig: soundConfig });
    sound.close();
  };
  await Promise.all([addPicture(), sound && addSound()]);
  await output.finalize();
  return new File([output.target.buffer], name, { type: 'video/mp4' });
}
