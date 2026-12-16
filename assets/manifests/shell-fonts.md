# Fonts for the wall on Linux (src/shell/fonts/)

The screen asks for Segoe UI and Georgia. Windows has both; Linux has neither. `src/shell/fonts.css` names
these free fonts under the same family names, behind `local()`, so Windows keeps its own fonts and Linux
gets close matches in shape and spacing.

| File | Font | Stands in for | Source | License |
|---|---|---|---|---|
| selawk.woff2, selawksb.woff2, selawkb.woff2 | Selawik 1.01 (regular, semibold, bold) | Segoe UI | Microsoft, https://github.com/microsoft/Selawik/releases/tag/1.01 | SIL Open Font License 1.1 ([SELAWIK-OFL.txt](../../src/shell/fonts/SELAWIK-OFL.txt)) |
| gelasio.ttf, gelasio-italic.ttf | Gelasio (variable weight, roman and italic) | Georgia | Google Fonts, https://github.com/google/fonts/tree/main/ofl/gelasio | SIL Open Font License 1.1 ([GELASIO-OFL.txt](../../src/shell/fonts/GELASIO-OFL.txt)) |

Commercial use and redistribution with software are allowed under the OFL; the license files travel with
the fonts. "Selawik" is a Reserved Font Name: the files are shipped unmodified. Downloaded 2026-12-08.
