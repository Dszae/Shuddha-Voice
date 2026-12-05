# Contributing to Shuddha Voice

Thanks for wanting to help. Shuddha Voice is small on purpose: plain HTML, CSS and JavaScript, no build step, no dependencies, and audio that never leaves the user's computer. Contributions that keep it that way are the easiest to merge.

## Reporting a bug

Open an [issue](https://github.com/Dszae/Shuddha-Voice/issues/new?template=bug_report.md) and include:

- your browser and version, and your operating system
- the file type and roughly how long it is (please don't attach private recordings)
- the settings you used, if you changed any
- what you expected and what happened, plus anything from the browser console (F12)

If something sounds wrong rather than breaks, describe what you hear: "the voice warbles in quiet parts" is more useful than "it sounds bad".

## Suggesting a feature

Open a [feature request](https://github.com/Dszae/Shuddha-Voice/issues/new?template=feature_request.md) and describe the recording problem you're trying to fix. Things already on the list: click and mouth-noise repair, undo history and a synced video preview.

## Working on the code

```sh
git clone https://github.com/Dszae/Shuddha-Voice.git
cd Shuddha-Voice
python -m http.server 5173
```

Open http://localhost:5173. Web Workers don't load from `file://`, so you need a local server. Any static server works.

Where things live:

- `dsp.js`: all audio processing, running in a Web Worker
- `app.js`: UI, decoding, playback, waveform drawing, recording and WAV export
- `style.css` and `theme.js`: styles and the light/dark switch
- `index.html` and `guide/index.html`: markup, metadata and structured data

## Before you open a pull request

- Run `node dsp.test.js`. It must print `ok`.
- If you change anything in `dsp.js`, add or update a check in `dsp.test.js` that would fail without your change.
- Try it in at least Chrome and Firefox, with a real voice recording, in both light and dark themes.
- Check a phone width (360 px) if you touched layout.
- Don't add network requests, third-party scripts, fonts from other sites, analytics or CDNs. The fonts, IBM Plex Sans and IBM Plex Mono, live in `fonts/`. The CSP blocks them on purpose (`connect-src 'none'`).
- Don't add a dependency or a build step. If you think one is really needed, open an issue first so we can talk it through.
- Keep the Trusted Types rules intact: no `innerHTML`, no `eval`, no inline scripts.
- If you change visible text or behaviour, update the guide (`guide/index.html`) and `llms.txt` to match.

Keep pull requests focused on one thing. A short description of what changed and how you tested it is enough.

## Code style

Match the code around you: two-space indentation, `const` by default, short functions, and a comment only where the code can't explain why. Names for DSP values follow the usual audio terms (`sr` for sample rate, `db`, `lufs`).

## Code of conduct

By taking part you agree to follow the [code of conduct](CODE_OF_CONDUCT.md).

## License

Contributions are released under the [MIT License](LICENSE), the same as the rest of the project.
