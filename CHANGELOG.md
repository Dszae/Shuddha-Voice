# Changelog

All notable changes to Shuddha Voice are listed here. Dates are in YYYY-MM-DD.

## [Unreleased]

### Changed

- The interface uses IBM Plex Sans, served from the site (`fonts/`, SIL Open Font License)
- Interface polish: 4px spacing grid, one accent colour, consistent corner radii and one easing curve
- The guide no longer scrolls sideways on phones
- Two new guide questions: how it compares with Adobe Podcast Enhance Speech and with Audacity

## [1.0.0] - 2026-12-05

First public release, live at https://dszae.github.io/Shuddha-Voice/.

### Features

- Spectral noise reduction with a noise profile from the quietest 10% of the file
- Automatic 50/60 Hz mains hum detection and removal (fundamental plus 7 harmonics)
- Low cut, Warmth, Clarity and Air EQ with Natural, Warm, Clear, Broadcast and Airy presets
- Split-band de-esser above 5 kHz
- Leveler (soft-knee compressor)
- Loudness normalisation to −14, −16 or −23 LUFS (ITU-R BS.1770-4) with a −1 dBFS limiter
- Level-matched Before/After playback, waveform, and In/Out/Peak meters
- Microphone recording
- 48 kHz, 24-bit mono WAV export
- Opens WAV, MP3, M4A, AAC, OGG, FLAC, MP4, MOV and WEBM up to 30 minutes and 1 GB
- Light and dark themes, keyboard shortcuts, and a step-by-step guide with FAQ
- Runs entirely in the browser: CSP `connect-src 'none'`, Trusted Types, no third-party code

### Behaviour worth knowing

- The loudness step takes at most 6 dB off the loudest peak. Very punchy recordings can land slightly under the target instead of sounding squashed.
