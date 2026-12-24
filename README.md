# Recording Compressor

A web page that shrinks a screen recording to under 20 MB, so it can be sent on Discord for free.

**How to use it:** choose a recording → wait → play it to check → download → drop it in Discord.

- The video is compressed inside the browser. It is never uploaded anywhere.
- Needs an up-to-date Chrome or Edge.
- Recordings over 10 minutes are saved at 5 frames per second, shorter ones at 10.
- If a recording can't fit in one file, it comes out in parts, each under 20 MB.

## Files
| File | What it does |
|---|---|
| `index.html` | The page and its styles |
| `app.js` | Buttons, progress and results |
| `compress.js` | Splits the work into one-minute chunks, shrinks the sound and puts the final file together |
| `chunk-worker.js` | Compresses one chunk to AV1 in the background. Several run at the same time |
| `parts.js` | The size limit and how a long video is split |
| `parts.test.mjs` | Test for the splitting. Run with `node --test` |
| `mediabunny.min.js` | [Mediabunny](https://mediabunny.dev) 1.66.8, reads and writes video files (MPL-2.0, see `mediabunny-LICENSE.txt`) |

## Run it on your computer
Browsers block modules opened from a file, so serve the folder: `npx serve` or `python -m http.server`, then open the address it shows.

## Publish
GitHub Pages serves the `main` branch. Every change to `main` goes live by itself after about a minute.
