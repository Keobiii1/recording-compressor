// Posts straight into a Discord channel through a webhook the user pastes in.
// The link is a password for that channel: it is kept in this browser only and must never go in the code.

const SHAPE = /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)\/?$/;

export function readWebhook(text) {
  const match = SHAPE.exec(text.trim());
  return match && `https://discord.com/api/webhooks/${match[1]}/${match[2]}`;
}

export async function checkWebhook(url) {
  const answer = await fetch(url).catch(() => { throw new Error('Discord can’t be reached. Check your internet connection and try again.'); });
  if (!answer.ok) throw new Error(explain(answer.status));
  return (await answer.json()).name;
}

export function send(url, file, content, onProgress) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('payload_json', JSON.stringify({ content, allowed_mentions: { parse: [] } }));
    form.append('files[0]', file, file.name);
    const request = new XMLHttpRequest(); // fetch can't report upload progress
    request.open('POST', `${url}?wait=true`);
    request.upload.onprogress = e => onProgress(e.loaded / e.total);
    request.onload = () => request.status < 300 ? resolve() : reject(new Error(explain(request.status, request.responseText)));
    request.onerror = () => reject(new Error('The upload stopped. Check your internet connection and send it again.'));
    request.send(form);
  });
}

function explain(status, body = '') {
  if (status === 401 || status === 404) return 'Discord doesn’t know this webhook link. It may have been deleted. Connect a new one.';
  if (status === 413) return 'Discord says the video is too big for this channel. Download it and trim it shorter.';
  if (status === 429) return 'Discord is asking to slow down. Wait a minute, then send it again.';
  let reason = '';
  try { reason = JSON.parse(body).message; } catch { /* not JSON */ }
  return `Discord didn’t accept it${reason ? `: ${reason}` : ` (error ${status})`}.`;
}
