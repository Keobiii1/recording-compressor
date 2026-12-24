import { compress, UserError } from './compress.js';
import { LIMIT } from './parts.js';

const $ = id => document.getElementById(id);
const panels = ['drop', 'working', 'result', 'error'];
const show = name => panels.forEach(p => { $(p).hidden = p !== name; });
const mb = bytes => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
const time = s => s < 60 ? `${Math.max(1, Math.round(s))} sec` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} sec`;
let links = [];
let busy = false;

async function start(file) {
  if (!file || busy) return;
  if (file.size <= LIMIT) return finish(file, [file], 'Already small enough', 'This file is under 20 MB, so you can send it in Discord as it is.');
  busy = true;
  $('working-name').textContent = file.name;
  progress(0, 0);
  show('working');
  const began = performance.now();
  try {
    const { files } = await compress(file, part => progress(part, (performance.now() - began) / 1000));
    const took = time((performance.now() - began) / 1000);
    finish(file, files, files.length === 1 ? 'Ready to send' : `Ready to send, in ${files.length} parts`,
      files.length === 1 ? `Finished in ${took}.` : `Finished in ${took}. It was too long for one file, so send all ${files.length} parts in order.`);
  } catch (e) {
    console.error(e);
    $('error-text').textContent = e instanceof UserError ? e.message : `The video could not be compressed (${e?.message || e}). Try again, or try Microsoft Edge.`;
    show('error');
  } finally {
    busy = false;
  }
}

function progress(part, seconds) {
  $('bar').value = part;
  $('percent').textContent = `${Math.floor(part * 100)}%`;
  $('left').textContent = part >= 1 ? 'Finishing…' : part > .03 ? `About ${time(seconds / part - seconds)} left` : 'Starting…';
}

function finish(original, files, title, note) {
  $('result-title').textContent = title;
  $('sizes').textContent = files[0] === original ? mb(original.size) : `${mb(original.size)} → ${files.map(f => mb(f.size)).join(' + ')}`;
  $('result-note').textContent = note;
  $('files').replaceChildren(...files.map(file => {
    const url = URL.createObjectURL(file);
    links.push(url);
    const box = document.createElement('div');
    box.className = 'file';
    const name = Object.assign(document.createElement('p'), { className: 'name', textContent: file.name });
    const video = Object.assign(document.createElement('video'), { src: url, controls: true, preload: 'metadata' });
    box.append(name, video);
    if (file !== original) box.append(Object.assign(document.createElement('a'), { className: 'button', href: url, download: file.name, textContent: `Download (${mb(file.size)})` }));
    return box;
  }));
  show('result');
  $('result').focus();
}

function reset() {
  links.forEach(URL.revokeObjectURL);
  links = [];
  $('files').replaceChildren();
  $('pick').value = '';
  show('drop');
  $('pick').focus();
}

$('pick').addEventListener('change', e => start(e.target.files[0]));
document.querySelectorAll('.again').forEach(b => b.addEventListener('click', reset));
// Accept a drop anywhere, so a missed drop never makes the browser leave the page.
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', () => $('drop').classList.remove('over'));
addEventListener('drop', e => {
  e.preventDefault();
  $('drop').classList.remove('over');
  if (!$('drop').hidden) start(e.dataTransfer.files[0]);
});
addEventListener('beforeunload', e => { if (busy) e.preventDefault(); });
