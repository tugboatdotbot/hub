# ical.js

- **What:** the reader for calendar files (`.ics`): repeating events, their exceptions, and time zones a file
  defines. It is the reader Thunderbird uses. Meadow's own `src/core/ics.ts` calls it; nothing else does.
- **Source:** https://github.com/kewisch/ical.js, version 2.2.1, taken on 2026-12-11 from the npm registry
  (`https://registry.npmjs.org/ical.js/-/ical.js-2.2.1.tgz`, sha1 `f06fe9b32498d948893ec994e6964379dac6a907`, which
  matches the registry's own record). The file is `dist/ical.js` from that package, **unchanged**
  (sha256 `396c1349c899974b1048460e3c7495ec394ff1a86941ab5bf6291b272b8d53c2` with its original LF line endings).
  It has no dependencies of its own, so there is still nothing to install.
- **Where it lives:** `src/core/vendor/ical.js` (committed, 268 KB), with the licence text beside it in
  `src/core/vendor/ical.js.LICENSE`.
- **License:** Mozilla Public License 2.0. Commercial use: yes. It may be copied and shipped inside Meadow. What it
  asks: keep the licence notice at the top of the file, and if we ever change *that file*, publish the changed file
  under the same licence. Meadow's own files are not affected.
- **Rule for us:** don't edit `ical.js`. Anything it gets wrong is mended in `ics.ts`, around it (a time zone a file
  names but doesn't define; "repeats until" for such a zone; one broken event in a file). To update: replace the file
  with a newer `dist/ical.js`, update this record, run `node --test tests/calendar.test.ts`.
