import * as MB from './vendor/mediabunny.min.js';
import { groupParts } from './parts.js';

const MAX_W = 1920, MAX_H = 1200; // bigger screens are scaled down to this
const WORKERS = Math.min(8, Math.max(2, (navigator.hardwareConcurrency || 4) - 2));

export class UserError extends Error {}

const open = file => new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });

// Reads what the page needs to know before compressing, and refuses files that can't work.
export async function probe(file) {
  if (!('VideoEncoder' in window)) throw new UserError('This browser can’t compress video. Open this page in Chrome or Edge.');
  const input = open(file);
  let video;
  try { video = await input.getPrimaryVideoTrack(); } catch { /* not a video file */ }
  if (!video) throw new UserError('This isn’t a video the page can read. Choose an MP4 or WebM recording.');
  if (!await video.canDecode()) throw new UserError('This browser can’t open the video’s format. Record it again with the Snipping Tool, or try Edge.');
  return { duration: await video.computeDuration(), hasSound: !!await input.getPrimaryAudioTrack() };
}

// Small pictures for the timeline. Only key frames are read, so this stays quick on long recordings.
export async function thumbnails(file, count, onPicture, signal) {
  const video = await open(file).getPrimaryVideoTrack();
  const duration = await video.computeDuration();
  const keys = new MB.EncodedPacketSink(video);
  const pictures = new MB.CanvasSink(video, { height: 96 });
  for (let i = 0; i < count && !signal.aborted; i++) {
    const key = await keys.getKeyPacket((i + .5) / count * duration);
    const picture = key && await pictures.getCanvas(key.timestamp);
    if (picture && !signal.aborted) onPicture(i, picture.canvas);
  }
}

// How the kept piece is divided. Each chunk is compressed on its own, so several run at once.
export function plan(start, end) {
  const duration = end - start;
  const seconds = Math.min(60, Math.max(15, Math.ceil(duration / WORKERS)));
  const count = Math.max(1, Math.ceil(duration / seconds));
  return Array.from({ length: count }, (_, i) => ({ from: i * seconds, to: Math.min(duration, (i + 1) * seconds) }));
}

// Compresses file from start to end (seconds). Resolves to one or more { blob, from, to }, each under Discord's limit.
export async function compress(file, { start, end, sound: keepSound, signal, onProgress }) {
  const input = open(file);
  const video = await input.getPrimaryVideoTrack();
  const duration = end - start;
  const fps = duration > 600 ? 5 : 10; // long recordings get fewer frames, so they stay small and finish sooner
  const scale = Math.min(1, MAX_W / video.displayWidth, MAX_H / video.displayHeight);

  const config = {
    codec: 'av01.0.12M.08',
    width: Math.floor(video.displayWidth * scale / 2) * 2,
    height: Math.floor(video.displayHeight * scale / 2) * 2,
    framerate: fps, bitrate: 80_000, bitrateMode: 'constant',
    latencyMode: 'realtime', contentHint: 'text',
    hardwareAcceleration: 'prefer-software', // graphics-card encoders blur small text at this size
  };
  const support = await VideoEncoder.isConfigSupported(config).catch(() => null);
  if (!support?.supported) throw new UserError('This browser can’t make AV1 video. Update Chrome or Edge and try again.');
  signal.throwIfAborted();

  const chunks = plan(start, end).map(c => ({ ...c, first: Math.round(c.from * fps), last: Math.max(Math.round(c.from * fps) + 1, Math.ceil(c.to * fps)) }));
  let next = 0;
  const workers = Array.from({ length: Math.min(WORKERS, chunks.length) }, () => new Worker(new URL('./chunk-worker.js', import.meta.url), { type: 'module' }));
  const stopped = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  stopped.catch(() => {});

  const run = (worker, i) => new Promise((resolve, reject) => {
    const { first, last } = chunks[i];
    let done = 0;
    worker.onerror = e => reject(new Error(e.message || 'a background worker stopped'));
    worker.onmessage = ({ data }) => {
      if (data.progress) onProgress(i, ++done / (last - first));
      else if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.postMessage({ file, config, start, first, last });
  });
  const work = async worker => {
    while (next < chunks.length) {
      const i = next++;
      const { packets, meta } = await run(worker, i);
      Object.assign(chunks[i], {
        meta, audio: [],
        video: packets.map(p => new MB.EncodedPacket(p.data, p.type, p.timestamp, p.duration)),
        bytes: packets.reduce((sum, p) => sum + p.data.byteLength + 16, 0),
      });
    }
  };

  let sound;
  try {
    [sound] = await Promise.race([stopped, Promise.all([keepSound ? compressSound(input, start, end, signal) : null, ...workers.map(work)])]);
  } finally {
    workers.forEach(w => w.terminate());
  }

  for (const packet of sound?.packets ?? []) {
    const chunk = chunks.findLast(c => packet.timestamp >= c.from) ?? chunks[0];
    chunk.audio.push(packet);
    chunk.bytes += packet.byteLength + 8;
  }

  const files = [];
  for (const group of groupParts(chunks.map(c => c.bytes))) {
    const mine = group.map(i => chunks[i]);
    files.push({ blob: await writeFile(mine, sound?.config), from: mine[0].from, to: mine.at(-1).to });
  }
  return files;
}

// Voice only needs a small mono track.
async function compressSound(input, start, end, signal) {
  const track = await input.getPrimaryAudioTrack();
  if (!track) return null;
  const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target: new MB.BufferTarget() });
  const conversion = await MB.Conversion.init({
    input, output, showWarnings: false, trim: { start, end },
    video: { discard: true },
    audio: { codec: 'opus', bitrate: 24_000, numberOfChannels: 1, sampleRate: 48_000, forceTranscode: true },
  });
  if (!conversion.isValid) throw new UserError('This browser can’t read the sound in that video. Turn off “Keep sound”, or try Edge.');
  const cancel = () => conversion.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  await conversion.execute();
  signal.removeEventListener('abort', cancel);
  const small = await new MB.Input({ source: new MB.BufferSource(output.target.buffer), formats: MB.ALL_FORMATS }).getPrimaryAudioTrack();
  const packets = [];
  for await (const packet of new MB.EncodedPacketSink(small).packets()) packets.push(packet);
  return { packets, config: await small.getDecoderConfig() };
}

async function writeFile(chunks, soundConfig) {
  const start = chunks[0].from;
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
  const picture = new MB.EncodedVideoPacketSource('av1');
  output.addVideoTrack(picture);
  const sound = soundConfig && chunks.some(c => c.audio.length) ? new MB.EncodedAudioPacketSource('opus') : null;
  if (sound) output.addAudioTrack(sound);
  await output.start();
  const shift = packet => packet.clone({ timestamp: Math.max(0, packet.timestamp - start) });
  const addPicture = async () => {
    for (const c of chunks) for (const packet of c.video) await picture.add(shift(packet), c.meta);
    picture.close();
  };
  const addSound = async () => {
    for (const c of chunks) for (const packet of c.audio) await sound.add(shift(packet), { decoderConfig: soundConfig });
    sound.close();
  };
  await Promise.all([addPicture(), sound && addSound()]);
  await output.finalize();
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}
