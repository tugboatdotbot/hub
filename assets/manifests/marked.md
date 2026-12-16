# marked

- **What:** the reader that turns Markdown pages into web pages. Only the documentation site (`docs/site/`) uses
  it. Nothing that runs on a wall or a phone does.
- **Source:** https://github.com/markedjs/marked, version 18.4.1, taken on 2026-12-11 from the npm registry
  (`https://registry.npmjs.org/marked/-/marked-18.4.1.tgz`, sha1 `6995c1640ccf109ace4100492d8224187d9f14ea`, which
  matches the registry's own record). The file is `lib/marked.esm.js` from that package, **unchanged**
  (sha256 `3a488bed1b0b13e29306b669ce92ad8cbaac56671d755231b3768affb1507e89`). It has no dependencies of its own.
- **Where it lives:** `docs/site/vendor/marked.esm.js` (committed, 59 KB), with the licence text beside it in
  `docs/site/vendor/marked.LICENSE`.
- **License:** MIT. Commercial use: yes. It may be copied and shipped. What it asks: keep the copyright notice,
  which is at the top of the file and in the licence text beside it.
- **Rule for us:** don't edit the file. To update: replace it with a newer `lib/marked.esm.js`, update this record,
  run `node docs/site/serve.mjs --check`.
