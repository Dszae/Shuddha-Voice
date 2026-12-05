# Security policy

Shuddha Voice promises that audio never leaves the user's computer. Anything that breaks that promise is a security bug, and so is anything that lets a page or file run code it shouldn't.

## Supported version

Only the latest code on `main`, which is what runs at https://dszae.github.io/Shuddha-Voice/, gets fixes.

## Reporting a vulnerability

Please don't open a public issue. Use one of these instead:

- GitHub's private reporting: the **Report a vulnerability** button on the [Security tab](https://github.com/Dszae/Shuddha-Voice/security)
- Email: contact@dipeshsapkota7.com.np

Include what you found, the steps or a file that reproduces it, and which browser you used. Reports get a reply as soon as possible. Once a fix is live, you'll be credited in the changelog if you want to be.

## In scope

- Any way to send audio, settings or other data off the device despite the CSP (`connect-src 'none'`)
- Script injection or a Trusted Types bypass
- A crafted audio or video file, or crafted localStorage values, that runs code or gets around the input checks
- Clickjacking or framing on hosts that serve the security headers

## Out of scope

- Missing response headers on GitHub Pages, which can't set them (the CSP meta tag still applies there)
- A browser tab running out of memory on a very large file
- Problems that need an already compromised browser or computer
