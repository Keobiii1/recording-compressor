# Recording Compressor

A web page that gets a screen recording under 20 MB, so it can be sent on Discord for free.

**Open it:** https://keobiii1.github.io/recording-compressor/

## What it does
- **Compress:** a 12-minute recording takes about a minute on a normal laptop. Small text stays readable.
- **Trim:** cut off the start or end before compressing.
- **Several recordings:** add as many as you like. They run one after another.
- **Test note:** write what you tested, passed or failed, while the video compresses. Copy it, or send it with the video.
- **Send to Discord:** connect a channel once with its webhook link, then send with one click. This is optional.

The video is compressed inside the browser and is never uploaded anywhere, except to Discord when you press Send. Needs an up-to-date Chrome or Edge.

## Good to know
- Over 10 minutes the video is saved at 5 frames per second, shorter ones at 10.
- If a recording can't fit in one file, it comes out in parts, each under 20 MB.
- **A webhook link works like a password for that channel. Never put one in this code: the repo is public.** The page keeps it in the user's own browser.

## Files
| File | What it does |
|---|---|
| `index.html`, `style.css` | The page and how it looks |
| `app.js` | Buttons, the timeline, progress and results |
| `compress.js` | Splits the work into chunks, shrinks the sound and puts the final file together |
| `chunk-worker.js` | Compresses one chunk to AV1 in the background. Several run at the same time |
| `parts.js` | The size limit and how a long video is split |
| `note.js` | The note text and the file name |
| `discord.js` | Checks a webhook link and sends the video |
| `*.test.mjs` | Tests. Run with `node --test` |
| `vendor/` | [Mediabunny](https://mediabunny.dev) 1.66.8, reads and writes video files (MPL-2.0) |
| `fonts/` | [Onest](https://github.com/simpals/onest) (OFL 1.1) |

## Run it on your computer
Browsers block modules opened from a file, so serve the folder: `npx serve` or `python -m http.server`, then open the address it shows.

## Publish
GitHub Pages serves the `main` branch. Every change to `main` goes live by itself after about a minute.

## License
[MIT](LICENSE) for the code in this repo. `vendor/` and `fonts/` keep their own licenses.
