// The text that goes with a recording, and the file name it gets.

const RESULTS = { passed: '✅ Passed', failed: '❌ Failed' };

export function noteText({ title, result, details, tester }) {
  const lines = [
    title && `**${title.trim()}**`,
    RESULTS[result],
    details.trim(),
    tester.trim() && `Tested by ${tester.trim()}`,
  ];
  return lines.filter(Boolean).join('\n').slice(0, 1900); // Discord allows 2,000 characters
}

export function fileName(original, title, part, parts) {
  const base = title.replace(/[\\/:*?"<>|#%\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
    || `${original.replace(/\.[^.]+$/, '')} - small`;
  return `${base}${parts > 1 ? ` (part ${part + 1} of ${parts})` : ''}.mp4`;
}
