# అరుణాచలం గైడ్ · Arunachalam Family Guide

A simple, Telugu-first (English toggle) pilgrim guide for one family's visit to
Arunachalam (Tiruvannamalai): **special darshan** step by step, then **Giri Pradakshina
by auto** with a live GPS map that notices when you reach each of the 8 lingams.

**Open:** https://sathwik-katepally.github.io/arunachalam/
(add `?lang=te` or `?lang=en` to skip the language screen; `?reset` clears everything)

## Design
- Progressive disclosure: one line → "More" (2–3 points) → "Story". One main button per screen.
- 🔊 Listen on every card (phone's built-in voice, Telugu/English).
- Content is only temple, history, knowledge and prayer — logistics (tickets, timings, autos) are handled by the family, not shown to parents.
- Phones may not be usable inside the temple, so Darshan works as a preview (and also step-by-step if the phone is allowed): "Before you go in" + the 7 places one by one + "How to pray inside", then a "Darshan done ✓" button after coming out.
- Each lingam shows its own chant on arrival (e.g. ఓం ఇంద్ర లింగేశ్వరాయ నమః).
- Giri: map + Now/Next card, gentle buzz + chime on arrival, manual "We are here ✓" if GPS is off.
- Help: call family, bigger text, language.
- Works offline after first open (service worker caches the app and every map tile already viewed).

## Tech
Static site, no build step: vanilla ES modules + Leaflet 1.9.4 (vendored), OpenStreetMap tiles
(© OpenStreetMap contributors; light personal use, no bulk prefetch), Noto Sans Telugu (SIL OFL, vendored).
Content lives in `data/content.js`; sources in `data/SOURCES.md`.
Bump `VERSION` in `sw.js` on every deploy.
