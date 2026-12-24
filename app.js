import { probe, thumbnails, plan, compress, UserError } from './compress.js';
import { LIMIT } from './parts.js';
import { noteText, fileName } from './note.js';
import { readWebhook, checkWebhook, send } from './discord.js';

const $ = id => document.getElementById(id);
const PICTURES = 12;
const mb = bytes => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const wait = s => s < 60 ? `${Math.max(1, Math.round(s))} sec` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} sec`;
const memory = { // private windows can refuse storage; the page still works, it just forgets
  get: key => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } },
  set: (key, value) => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key); } catch { /* not saved */ } },
};

const items = [];
let current = null;   // the recording on the stage
let hook = JSON.parse(memory.get('compressor.discord') || 'null');

/* ---------- Adding and removing ---------- */

async function add(files) {
  const added = [...files].map(file => ({
    file, url: URL.createObjectURL(file), state: 'loading', leaving: new AbortController(),
    duration: 0, start: 0, end: 0, hasSound: false, sound: true,
    pictures: Array.from({ length: PICTURES }, () => Object.assign(document.createElement('canvas'), { width: 170, height: 96 })),
    chunks: [], parts: [], part: 0, sent: 0, saved: false,
    note: { title: '', result: '', details: '' }, status: '',
  }));
  if (!added.length) return;
  items.push(...added);
  open(added[0]);
  for (const item of added) {
    try {
      Object.assign(item, await probe(item.file));
      item.end = item.duration;
      item.state = 'ready';
      thumbnails(item.file, PICTURES, (i, picture) => {
        const canvas = item.pictures[i];
        [canvas.width, canvas.height] = [picture.width, picture.height];
        canvas.getContext('2d').drawImage(picture, 0, 0);
      }, item.leaving.signal).catch(() => {}); // the timeline works without pictures
    } catch (e) {
      fail(item, e);
    }
    draw();
  }
}

function remove(item) {
  item.leaving.abort();
  item.job?.abort();
  URL.revokeObjectURL(item.url);
  item.parts.forEach(p => URL.revokeObjectURL(p.url));
  const at = items.indexOf(item);
  items.splice(at, 1);
  if (current === item) open(items[Math.min(at, items.length - 1)] ?? null);
  else draw();
}

function open(item) {
  current = item;
  $('pictures').replaceChildren(...(item?.pictures ?? []));
  const { title = '', details = '', result = '' } = item?.note ?? {};
  $('title').value = title;
  $('details').value = details;
  for (const choice of $('note').elements.result) choice.checked = choice.value === result;
  play();
  draw();
}

// Shows the original while setting up, and the compressed video once it's done.
function play() {
  const src = current?.state === 'done' ? current.parts[current.part].url : current?.url;
  if (!src) return $('player').removeAttribute('src');
  if ($('player').src !== src) $('player').src = src;
}

/* ---------- Compressing, one recording at a time ---------- */

const trimmed = item => item.start > 0 || item.end < item.duration;
const untouched = item => item.file.size <= LIMIT && !trimmed(item) && (item.sound || !item.hasSound);

function run(...list) {
  list.forEach(item => { item.state = 'waiting'; item.status = ''; });
  draw();
  work();
}

async function work() {
  if (items.some(i => i.state === 'working')) return;
  const item = items.find(i => i.state === 'waiting');
  if (!item) return;
  item.state = 'working';
  item.job = new AbortController();
  item.chunks = plan(item.start, item.end).map(c => ({ ...c, done: 0 }));
  item.began = performance.now();
  draw();
  try {
    const parts = untouched(item)
      ? [{ blob: item.file, from: 0, to: item.duration }]
      : await compress(item.file, {
        start: item.start, end: item.end, sound: item.sound && item.hasSound, signal: item.job.signal,
        onProgress: (i, done) => {
          item.chunks[i].done = done;
          if (performance.now() - (item.drawn ?? 0) < 250) return; // drawing every frame slows the compressing down
          item.drawn = performance.now();
          drawProgress(item);
        },
      });
    Object.assign(item, { parts: parts.map(p => ({ ...p, url: URL.createObjectURL(p.blob) })), part: 0, sent: 0, saved: false, took: (performance.now() - item.began) / 1000, state: 'done' });
    if (item === current) play();
  } catch (e) {
    if (item.job.signal.aborted) item.state = 'ready';
    else fail(item, e);
  }
  item.job = null;
  draw();
  work();
}

function fail(item, e) {
  console.error(e);
  item.broken = item.state === 'loading';
  item.state = 'error';
  item.error = e instanceof UserError ? e.message : `The video couldn’t be compressed (${e?.message || e}). Try again, or use Microsoft Edge.`;
}

/* ---------- Drawing ---------- */

const progressOf = item => item.chunks.reduce((sum, c) => sum + c.done * (c.to - c.from), 0) / (item.end - item.start);
const total = item => item.parts.reduce((sum, p) => sum + p.blob.size, 0);
const words = {
  loading: () => 'Opening', ready: i => `${clock(i.duration)}, ${mb(i.file.size)}`, waiting: () => 'Waiting its turn',
  working: i => `Compressing ${Math.floor(progressOf(i) * 100)}%`,
  done: i => i.sent === i.parts.length ? 'Sent' : `Ready, ${mb(total(i))}`, error: () => 'Needs attention',
};

function draw() {
  const item = current;
  $('intro').hidden = $('drop').hidden = $('how').hidden = !!item;
  $('queue').hidden = $('viewer').hidden = $('note').hidden = !item;
  $('queue-list').replaceChildren(...items.map(chip));
  const ready = items.filter(i => i.state === 'ready');
  $('run-all').hidden = ready.length < 2;
  $('run-all').textContent = `Compress all ${ready.length}`;
  title();
  if (!item) return;
  $('note').hidden = !!item.broken;

  const { state } = item;
  $('setup').hidden = !['loading', 'ready'].includes(state);
  $('working').hidden = !['waiting', 'working'].includes(state);
  $('finished').hidden = state !== 'done';
  $('problem').hidden = state !== 'error';
  $('strip').hidden = !item.duration;
  $('player').hidden = !!item.broken;

  if (state === 'error') { $('problem-text').textContent = item.error; $('retry').hidden = item.broken; }
  if (state === 'done') {
    const original = item.parts[0].blob === item.file;
    $('sizes').textContent = original ? `${mb(item.file.size)}, small enough already` : `${mb(item.file.size)} is now ${item.parts.map(p => mb(p.blob.size)).join(' + ')}`;
    $('took').textContent = original ? '' : item.parts.length > 1 ? `Too long for one file, so it’s in ${item.parts.length} parts.` : `Done in ${wait(item.took)}. Play it to check the text.`;
    $('parts').hidden = item.parts.length < 2;
    $('parts').replaceChildren(...item.parts.map((_, i) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: `Part ${i + 1}`, onclick: () => { item.part = i; play(); draw(); $('parts').children[i].focus(); } });
      button.setAttribute('aria-pressed', i === item.part);
      return button;
    }));
  }
  drawTrim();
  drawProgress(item);
  drawDelivery();
}

function chip(item) {
  const li = document.createElement('li');
  li.className = item === current ? 'on' : '';
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'open', onclick: () => open(item) });
  if (item === current) button.setAttribute('aria-current', 'true');
  item.label = Object.assign(document.createElement('span'), { textContent: words[item.state](item) });
  button.append(Object.assign(document.createElement('b'), { textContent: item.note.title || item.file.name }), item.label);
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'remove', textContent: '×', onclick: () => remove(item) });
  close.setAttribute('aria-label', `Remove ${item.file.name}`);
  li.append(button, close);
  return li;
}

function drawTrim() {
  const item = current;
  const setting = item.state === 'ready';
  for (const id of ['trim-start', 'trim-end']) { $(id).max = item.duration; $(id).hidden = !setting; }
  $('trim-start').value = item.start;
  $('trim-end').value = item.end;
  $('trim-start').setAttribute('aria-valuetext', clock(item.start));
  $('trim-end').setAttribute('aria-valuetext', clock(item.end));
  const left = item.start / item.duration * 100, right = 100 - item.end / item.duration * 100;
  $('cut-left').style.width = `${left}%`;
  $('cut-right').style.width = `${right}%`;
  Object.assign($('kept').style, { left: `${left}%`, right: `${right}%` });
  $('kept').hidden = !setting;
  $('trim-reset').hidden = !trimmed(item);
  $('sound').checked = item.sound;
  $('sound').parentElement.hidden = !item.hasSound;
  for (const id of ['start-here', 'end-here', 'run']) $(id).disabled = !setting;
  const kept = item.end - item.start;
  const files = Math.ceil(kept / 840); // a busy screen fills one file in about 14 minutes
  $('setup-text').textContent = !setting ? 'Opening…' : untouched(item) ? `${mb(item.file.size)}, under 20 MB already`
    : `${trimmed(item) ? `Keeping ${clock(kept)} of ${clock(item.duration)}` : clock(kept)}, ${files > 1 ? `may need ${files} files` : 'should fit in one file'}`;
  $('run').textContent = setting && untouched(item) ? 'Use as it is' : 'Compress';
}

function drawProgress(item) {
  const part = progressOf(item) || 0;
  if (item.label) item.label.textContent = words[item.state](item);
  title();
  if (item !== current) return;
  const running = ['waiting', 'working'].includes(item.state);
  if (!running) return $('veils').replaceChildren();
  $('progress').value = part;
  $('percent').textContent = item.state === 'waiting' ? 'Waiting' : `${Math.floor(part * 100)}%`;
  const seconds = (performance.now() - item.began) / 1000;
  $('left').textContent = item.state === 'waiting' ? 'for the recording before it' : part >= 1 ? 'Putting it together' : part > .04 ? `About ${wait(seconds / part - seconds)} left` : 'Starting';
  if (item.state === 'waiting') return;
  if ($('veils').childElementCount !== item.chunks.length || $('veils').item !== item) {
    $('veils').item = item;
    $('veils').replaceChildren(...item.chunks.map(c => {
      const veil = document.createElement('div');
      Object.assign(veil.style, { left: `${(item.start + c.from) / item.duration * 100}%`, width: `${(c.to - c.from) / item.duration * 100}%` });
      return veil;
    }));
  }
  item.chunks.forEach((c, i) => { $('veils').children[i].style.transform = `scaleX(${1 - c.done})`; });
}

function title() {
  const working = items.find(i => i.state === 'working');
  const done = items.some(i => i.state === 'done' && !i.saved && i.sent < i.parts.length);
  document.title = `${working ? `${Math.floor(progressOf(working) * 100)}% ` : done ? 'Ready: ' : ''}Recording Compressor`;
}

function drawDelivery() {
  const item = current;
  const done = item.state === 'done';
  const several = item.parts.length > 1 ? ` ${item.parts.length} parts` : '';
  $('send').hidden = !hook;
  $('send').disabled = !done || item.sending || item.sent === item.parts.length;
  $('send').textContent = done && item.sent === item.parts.length ? 'Sent to Discord' : `Send${several} to Discord`;
  $('download').disabled = !done;
  $('download').textContent = `Download${several}`;
  $('status').textContent = item.status || (done ? '' : 'You can fill this in while the video compresses.');
  $('status').classList.toggle('bad', !!item.bad);
  $('discord-open').textContent = hook ? `Discord: ${hook.name}` : 'Connect Discord';
}

// Laptops slow down a lot on battery, and that is easy to mistake for a slow page.
navigator.getBattery?.().then(battery => {
  const check = () => { $('battery').hidden = battery.charging; };
  battery.addEventListener('chargingchange', check);
  check();
}).catch(() => {});

/* ---------- Sending and saving ---------- */

function say(item, text, bad = false) {
  item.status = text;
  item.bad = bad;
  if (item === current) drawDelivery();
}
const note = item => noteText({ ...item.note, tester: $('tester').value });
const nameOf = (item, i) => item.parts[0].blob === item.file && !item.note.title ? item.file.name : fileName(item.file.name, item.note.title, i, item.parts.length);

async function sendToDiscord(item) {
  item.sending = true;
  try {
    // Starts after the last part that arrived, so a retry never posts the same part twice.
    while (item.sent < item.parts.length) {
      const i = item.sent, many = item.parts.length > 1 ? ` part ${i + 1} of ${item.parts.length}` : '';
      const file = new File([item.parts[i].blob], nameOf(item, i), { type: item.parts[i].blob.type || 'video/mp4' });
      const text = i ? `${item.note.title || 'Recording'}, part ${i + 1} of ${item.parts.length}` : note(item);
      say(item, `Sending${many}`);
      await send(hook.url, file, text, done => say(item, `Sending${many}, ${Math.round(done * 100)}%`));
      item.sent++;
    }
    say(item, 'Sent. Your supervisor can watch it in Discord now.');
  } catch (e) {
    say(item, e.message, true);
  }
  item.sending = false;
  draw();
}

async function download(item) {
  for (let i = 0; i < item.parts.length; i++) {
    Object.assign(document.createElement('a'), { href: item.parts[i].url, download: nameOf(item, i) }).click();
    await new Promise(r => setTimeout(r, 400)); // browsers drop downloads that start at the same moment
  }
  item.saved = true;
  say(item, 'Downloaded. Now drop it in Discord and paste the note.');
  title();
}

async function copy(item) {
  const text = note(item);
  if (!text) return say(item, 'Write what you tested first, then copy the note.', true);
  try { await navigator.clipboard.writeText(text); say(item, 'Note copied. Paste it in Discord.'); }
  catch { say(item, 'The browser blocked copying. Click the page once and try again.', true); }
}

/* ---------- Buttons and fields ---------- */

const MIN = 1; // shortest piece to keep, in seconds
function trim(which, value) {
  const item = current;
  if (which === 'start') item.start = Math.max(0, Math.min(value, item.end - MIN));
  else item.end = Math.min(item.duration, Math.max(value, item.start + MIN));
  if (item.start < .05) item.start = 0;
  $('player').currentTime = item[which];
  drawTrim();
}
for (const which of ['start', 'end']) {
  const slider = $(`trim-${which}`);
  slider.addEventListener('input', () => trim(which, +slider.value));
  slider.addEventListener('keydown', e => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
    if (!step) return;
    e.preventDefault();
    trim(which, current[which] + step * (e.shiftKey ? 10 : 1));
  });
  $(`${which}-here`).addEventListener('click', () => trim(which, $('player').currentTime));
}
$('trim-reset').addEventListener('click', () => { Object.assign(current, { start: 0, end: current.duration }); drawTrim(); });
$('sound').addEventListener('change', e => { current.sound = e.target.checked; drawTrim(); });

// Where the shown video sits on the original timeline.
const offset = () => current.state === 'done' && current.parts[0].blob !== current.file ? current.start + current.parts[current.part].from : 0;
$('player').addEventListener('timeupdate', () => { if (current?.duration) $('playhead').style.left = `${(offset() + $('player').currentTime) / current.duration * 100}%`; });
$('frames').addEventListener('pointerdown', e => {
  const box = $('frames').getBoundingClientRect();
  const at = (e.clientX - box.left) / box.width * current.duration;
  if (current.state === 'done' && current.parts.length > 1) {
    const part = current.parts.findLastIndex(p => at - current.start >= p.from);
    if (part >= 0 && part !== current.part) { current.part = part; play(); draw(); }
  }
  $('player').currentTime = Math.max(0, at - offset());
});

$('run').addEventListener('click', () => run(current));
$('retry').addEventListener('click', () => run(current));
$('run-all').addEventListener('click', () => run(...items.filter(i => i.state === 'ready')));
$('cancel').addEventListener('click', () => { if (current.state === 'waiting') { current.state = 'ready'; draw(); } else current.job?.abort(); });
$('again').addEventListener('click', () => {
  current.parts.forEach(p => URL.revokeObjectURL(p.url));
  Object.assign(current, { state: 'ready', parts: [], sent: 0, saved: false, status: '', bad: false });
  play();
  draw();
});

$('title').addEventListener('input', e => { current.note.title = e.target.value; $('queue-list').querySelector('.on b').textContent = e.target.value || current.file.name; });
$('details').addEventListener('input', e => { current.note.details = e.target.value; });
$('note').addEventListener('change', e => { if (e.target.name === 'result') current.note.result = e.target.value; });
$('note').addEventListener('submit', e => e.preventDefault());
$('tester').value = memory.get('compressor.name');
$('tester').addEventListener('change', e => memory.set('compressor.name', e.target.value.trim()));
$('send').addEventListener('click', () => sendToDiscord(current));
$('download').addEventListener('click', () => download(current));
$('copy').addEventListener('click', () => copy(current));

function setHook(value) {
  hook = value;
  memory.set('compressor.discord', value && JSON.stringify(value));
  $('discord-off').hidden = !!hook;
  $('discord-on').hidden = !hook;
  $('hook-name').textContent = hook?.name ?? '';
  $('discord-open').textContent = hook ? `Discord: ${hook.name}` : 'Connect Discord';
  if (current) drawDelivery();
}
$('discord-open').addEventListener('click', () => { $('hook').value = $('hook-error').textContent = ''; $('discord').showModal(); });
$('hook-forget').addEventListener('click', () => setHook(null));
async function connect() {
  const url = readWebhook($('hook').value);
  $('hook-error').textContent = '';
  if (!url) { $('hook-error').textContent = 'This isn’t a Discord webhook link. It should start with https://discord.com/api/webhooks/'; return $('hook').focus(); }
  $('hook-save').disabled = true;
  try { setHook({ url, name: await checkWebhook(url) }); $('hook').value = ''; }
  catch (e) { $('hook-error').textContent = e.message; }
  $('hook-save').disabled = false;
}
$('hook-save').addEventListener('click', connect);
$('hook').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
setHook(hook);

for (const pick of document.querySelectorAll('.pick')) pick.addEventListener('change', () => { add(pick.files); pick.value = ''; });
// Accept a drop anywhere, so a missed drop never makes the browser leave the page.
const hasFiles = e => e.dataTransfer?.types.includes('Files');
addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); document.body.classList.add('dropping'); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
addEventListener('drop', e => { if (hasFiles(e)) { e.preventDefault(); document.body.classList.remove('dropping'); add(e.dataTransfer.files); } });
addEventListener('beforeunload', e => {
  if (items.some(i => ['waiting', 'working'].includes(i.state) || i.sending || (i.state === 'done' && !i.saved && i.sent < i.parts.length && i.parts[0].blob !== i.file))) e.preventDefault();
});
