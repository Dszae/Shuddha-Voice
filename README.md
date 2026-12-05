# Shuddha Voice

**Free voice cleanup that runs in your browser.** Drop in a voice recording and Shuddha Voice takes out background noise and electrical hum, softens harsh S sounds, evens out the level and sets the loudness for YouTube or podcasts. You get back a 48 kHz, 24-bit WAV. Nothing is uploaded: the page isn't allowed to send your audio anywhere.

[**Open Shuddha Voice →**](https://dszae.github.io/Shuddha-Voice/) &nbsp;·&nbsp; [Two-minute guide](https://dszae.github.io/Shuddha-Voice/guide/) &nbsp;·&nbsp; [Report a bug](https://github.com/Dszae/Shuddha-Voice/issues/new?template=bug_report.md)

[![Live site](https://img.shields.io/badge/live-dszae.github.io%2FShuddha--Voice-c8402a)](https://dszae.github.io/Shuddha-Voice/)
[![License: MIT](https://img.shields.io/badge/license-MIT-1c1a16)](LICENSE)
![No dependencies](https://img.shields.io/badge/dependencies-0-6b655a)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/app-dark.png">
  <img src="docs/screenshots/app.png" alt="Shuddha Voice with a cleaned recording: the red cleaned waveform over the grey original, loudness meters reading -30.5 LUFS in and -14.0 LUFS out, and the Clean, Tone and Finish settings panels">
</picture>

## What it fixes

- **Background noise**: fans, air conditioning, computer hum and mic hiss. Spectral noise reduction learns the noise from the quietest 10% of the file, then removes it everywhere.
- **Mains hum**: the 50 Hz or 60 Hz buzz from wiring and chargers. Auto mode detects which one is there and notches it out along with 7 harmonics.
- **Muddy or thin tone**: a low cut (80 Hz by default), Warmth at 200 Hz, Clarity at 3 kHz and Air at 9 kHz, with five presets: Natural, Warm, Clear, Broadcast and Airy.
- **Harsh S sounds**: a split-band de-esser that turns down only the band above 5 kHz, and only when it outweighs the rest.
- **Uneven levels**: a leveler (soft-knee compressor) that sits just under your median speech level.
- **Loudness**: integrated loudness per ITU-R BS.1770-4, set to −14 LUFS (YouTube, Reels, TikTok), −16 LUFS (podcasts) or −23 LUFS (broadcast), with peaks held at −1 dBFS.

It opens WAV, MP3, M4A, AAC, OGG and FLAC, plus MP4, MOV and WEBM video (it uses the sound track), up to 30 minutes and 1 GB. You can also record straight from the mic. Before/After playback is level-matched so the louder version doesn't win just for being louder.

## How to use it

1. Open [dszae.github.io/Shuddha-Voice](https://dszae.github.io/Shuddha-Voice/) and drop a file anywhere on the page, or press **Record from mic**.
2. It cleans the file with sensible defaults straight away. The progress pill on the waveform shows which step it is on and has a **Cancel** button. Press Space to play and B to flip between Before and After.
3. Adjust if you want (Ctrl+Z and Ctrl+Shift+Z undo and redo settings), then press **Download WAV**. The file is saved as `<your-file>-clean.wav`; your original isn't touched.

The [guide](https://dszae.github.io/Shuddha-Voice/guide/) explains every setting, gives starting points for common mics (phone, laptop, USB, lavalier) and covers recording tips.

<table>
  <tr>
    <td width="30%"><img src="docs/screenshots/mobile.png" alt="Shuddha Voice on a phone, showing a cleaned recording and the Clean settings"></td>
    <td><img src="docs/screenshots/guide.png" alt="The Shuddha Voice guide: How to clean up a voice recording with Shuddha Voice"></td>
  </tr>
</table>

## Your audio stays on your computer

Everything runs in the browser tab and a Web Worker. There's no server doing the processing, and the page's Content Security Policy sets `connect-src 'none'`, so the browser blocks every fetch, upload and beacon even if some code tried. No analytics, cookies, ads or CDNs, and the fonts (IBM Plex Sans and IBM Plex Mono) are served from the site itself. Settings are kept in your browser's local storage. Once the page has loaded, it works offline.

## How it works

The processing chain lives in [`dsp.js`](dsp.js), in this order:

| Step | What it does |
|---|---|
| Low cut | Two cascaded RBJ high-pass biquads at the low-cut frequency |
| Hum notches | Goertzel detection compares the first three 50/60 Hz harmonics with their neighbours, then 8 narrow notches remove the fundamental and 7 harmonics |
| Noise reduction | 2048-point STFT at 75% overlap, noise profile from the quietest 10% of frames, decision-directed Wiener gain with a gain floor so the room never sounds dead |
| EQ | Low shelf at 200 Hz, peak at 3 kHz, high shelf at 9 kHz |
| De-esser | Envelope-followed split band above 5 kHz |
| Leveler | Soft-knee RMS compressor, threshold 2 dB under the median speech level |
| Loudness | BS.1770-4 K-weighting with absolute and relative gating, a secant search for the gain that hits the target, and a look-ahead limiter at −1 dBFS |

The loudness step won't take more than 6 dB off the loudest peak. A very punchy recording can land a little under −14 LUFS rather than get its words squashed; the Out meter shows where it landed.

The rest is plain HTML, CSS and JavaScript with no build step and no dependencies:

| File | What it does |
|---|---|
| `index.html` | The app, with a CSP meta tag and structured data |
| `guide/index.html` | The guide and FAQ |
| `app.js` | UI, decoding, playback, waveform, recording, WAV export |
| `dsp.js` | Web Worker with all the audio processing |
| `dsp.test.js` | Self-check for the DSP |
| `style.css`, `theme.js` | Styles (light and dark) and the theme switch |
| `fonts/` | IBM Plex Sans (variable weight) and IBM Plex Mono (400, 500), Latin subsets, with their SIL Open Font License |
| `1edc62b7e199b00b5f8c271a641c165b.txt` | IndexNow key, so the site can tell Bing and other IndexNow search engines about updates |
| `_headers`, `vercel.json` | Security headers for Cloudflare Pages, Netlify or Vercel |

## Run it locally

Workers don't load from `file://`, so serve the folder:

```sh
git clone https://github.com/Dszae/Shuddha-Voice.git
cd Shuddha-Voice
python -m http.server 5173
```

Then open http://localhost:5173. To check the audio processing, run `node dsp.test.js`. It tests loudness measurement against the BS.1770 reference, hum detection, noise reduction, loudness targets and the limiter ceiling.

## Deploying

The live site is GitHub Pages serving the `main` branch as-is. Any static host works. Cloudflare Pages and Netlify read `_headers`, and Vercel reads `vercel.json`. GitHub Pages can't set response headers, so there the CSP comes from the meta tag alone, and `frame-ancestors` (which only works as a header) doesn't apply.

## Questions

**Is it really free?** Yes. No account, no watermark, no limit on files.

**Can it remove echo, music or other voices?** No. It removes steady noise and hum. Echo and overlapping sound need different tools, and it can't repair clipped audio.

**Why 48 kHz?** It's the standard rate for video, so the WAV drops into Premiere Pro, DaVinci Resolve or CapCut without resampling.

**What does the name mean?** Shuddha (शुद्ध) is Nepali and Sanskrit for "pure", so Shuddha Voice is "pure voice". You'll also see it spelled Suddha Voice or Shudha Voice.

## Contributing

Bug reports, fixes and ideas are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. The short version: keep it dependency-free, keep audio on the device, and make sure `node dsp.test.js` passes. Security problems go through [SECURITY.md](SECURITY.md), not public issues.

If Shuddha Voice saved you some editing time, a star helps other people find it.

## Author

Made by **Dipesh Sapkota**, a computer engineering student at IOE Thapathali Campus, Tribhuvan University, Kathmandu, Nepal.

[Website](https://www.dipeshsapkota7.com.np/) · [GitHub](https://github.com/dszae) · [LinkedIn](https://linkedin.com/in/dipeshsapkota7) · [YouTube](https://youtube.com/@dszae) · [X](https://x.com/DszAe18) · [ORCID](https://orcid.org/0009-0001-7595-5114)

To cite it, use the "Cite this repository" button on GitHub, which reads [CITATION.cff](CITATION.cff).

## License

[MIT](LICENSE) © 2026 Dipesh Sapkota
