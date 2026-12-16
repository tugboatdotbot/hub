// The fonts a household may choose for its wall (Settings, "Colors and type"), and the ready-made pairs.
//
// Taken from Known's brand setup (packages/modules/platform/src/domain/font-pairs.ts, 2026-10-14): the same 36 pairs
// and, of its Google Fonts list, every family those pairs use. ⭐ Bundled, not loaded from Google:
// a wall may have no internet, and nothing about the house should leave it. `node tools/theme-fonts.mjs` fetches
// these families once into src/shell/fonts/ (Latin and Latin Extended only) and writes src/shared/theme-faces.js;
// every family is under the SIL Open Font License (checked by that script; assets/manifests/theme-fonts.md).
//
// `heading`: the one weight the family sets headings in. Meadow's own rules ask for 400 everywhere; the theme's
// stylesheet declares the heading face at this weight only, so every heading on the wall comes out in it.
// `body`: the weights it sets text in, or null for a family made only for headings (display and script faces).

/** @typedef {"serif" | "slab" | "sans" | "display" | "script" | "mono"} FontKind */
/** @typedef {{ slug: string, family: string, kind: FontKind, heading: number, body: number[] | null }} ThemeFont */

/** @type {(slug: string, family: string, kind: FontKind, heading: number, body: number[] | null) => ThemeFont} */
const font = (slug, family, kind, heading, body) => ({ slug, family, kind, heading, body });

/** @type {readonly ThemeFont[]} */
export const THEME_FONTS = [
  // Serif
  font("fraunces", "Fraunces", "serif", 600, null),
  font("playfair", "Playfair Display", "serif", 600, null),
  font("lora", "Lora", "serif", 600, [400, 600]),
  font("merriweather", "Merriweather", "serif", 700, [400, 700]),
  font("eb-garamond", "EB Garamond", "serif", 600, [400, 600]),
  font("cormorant", "Cormorant Garamond", "serif", 600, null),
  font("newsreader", "Newsreader", "serif", 600, [400, 600]),
  font("literata", "Literata", "serif", 600, [400, 600]),
  font("bodoni", "Bodoni Moda", "serif", 600, null),
  font("gelasio", "Gelasio", "serif", 600, [400, 600]),
  font("dm-serif", "DM Serif Display", "serif", 400, null),
  font("young-serif", "Young Serif", "serif", 400, null),
  font("instrument-serif", "Instrument Serif", "serif", 400, null),
  font("cinzel", "Cinzel", "serif", 600, null),
  // Slab
  font("bitter", "Bitter", "slab", 600, [400, 600]),
  font("arvo", "Arvo", "slab", 700, null),
  // Sans
  font("inter", "Inter", "sans", 600, [400, 600]),
  font("nunito", "Nunito", "sans", 600, [400, 600]),
  font("nunito-sans", "Nunito Sans", "sans", 600, [400, 600]),
  font("open-sans", "Open Sans", "sans", 600, [400, 600]),
  font("montserrat", "Montserrat", "sans", 600, [400, 600]),
  font("poppins", "Poppins", "sans", 600, [400, 600]),
  font("lato", "Lato", "sans", 700, [400, 700]),
  font("roboto", "Roboto", "sans", 500, [400, 500]),
  font("source-sans", "Source Sans 3", "sans", 600, [400, 600]),
  font("ibm-plex-sans", "IBM Plex Sans", "sans", 600, [400, 600]),
  font("dm-sans", "DM Sans", "sans", 600, [400, 600]),
  font("work-sans", "Work Sans", "sans", 600, [400, 600]),
  font("outfit", "Outfit", "sans", 600, [400, 600]),
  font("jakarta", "Plus Jakarta Sans", "sans", 600, [400, 600]),
  font("figtree", "Figtree", "sans", 600, [400, 600]),
  font("karla", "Karla", "sans", 600, [400, 600]),
  font("mulish", "Mulish", "sans", 600, [400, 600]),
  font("barlow", "Barlow", "sans", 600, [400, 600]),
  font("space-grotesk", "Space Grotesk", "sans", 600, [400, 600]),
  font("quicksand", "Quicksand", "sans", 600, [400, 600]),
  font("cabin", "Cabin", "sans", 600, [400, 600]),
  font("hanken", "Hanken Grotesk", "sans", 600, [400, 600]),
  font("albert", "Albert Sans", "sans", 600, [400, 600]),
  font("bricolage", "Bricolage Grotesque", "sans", 600, null),
  font("instrument-sans", "Instrument Sans", "sans", 600, [400, 600]),
  font("fira-sans", "Fira Sans", "sans", 600, [400, 600]),
  font("asap", "Asap", "sans", 600, [400, 600]),
  font("titillium", "Titillium Web", "sans", 600, [400, 600]),
  // Display: headings only
  font("syne", "Syne", "display", 700, null),
  font("oswald", "Oswald", "display", 600, null),
  font("bebas", "Bebas Neue", "display", 400, null),
  font("abril", "Abril Fatface", "display", 400, null),
  font("comfortaa", "Comfortaa", "display", 600, null),
  font("fredoka", "Fredoka", "display", 600, null),
  font("righteous", "Righteous", "display", 400, null),
  font("big-shoulders", "Big Shoulders Display", "display", 700, null),
  font("teko", "Teko", "display", 600, null),
  // Script: headings only
  font("caveat", "Caveat", "script", 600, null),
  font("great-vibes", "Great Vibes", "script", 400, null),
  // Mono
  font("jetbrains", "JetBrains Mono", "mono", 600, null),
];

export const fontOf = (slug) => THEME_FONTS.find((f) => f.slug === slug);

/** @typedef {{ key: string, label: string, heading: string, body: string }} FontPair */

/** Known's 36 ready-made pairs, heading then body, by slug. */
/** @type {readonly FontPair[]} */
export const FONT_PAIRS = [
  ["warm", "Warm", "fraunces", "nunito"],
  ["elegant", "Elegant", "playfair", "source-sans"],
  ["clear", "Clear", "montserrat", "open-sans"],
  ["friendly", "Friendly", "poppins", "inter"],
  ["classic", "Classic", "lora", "lato"],
  ["technical", "Technical", "space-grotesk", "ibm-plex-sans"],
  ["boutique", "Boutique", "dm-serif", "dm-sans"],
  ["strong", "Strong", "oswald", "roboto"],
  ["editorial", "Editorial", "instrument-serif", "inter"],
  ["simple", "Simple", "jakarta", "jakarta"],
  ["bookish", "Bookish", "eb-garamond", "lato"],
  ["fresh", "Fresh", "outfit", "figtree"],
  ["studio", "Studio", "syne", "work-sans"],
  ["crafted", "Crafted", "bitter", "karla"],
  ["luxury", "Luxury", "cormorant", "montserrat"],
  ["playful", "Playful", "comfortaa", "nunito"],
  ["bold", "Bold", "bebas", "barlow"],
  ["trusted", "Trusted", "merriweather", "open-sans"],
  ["soft", "Soft", "quicksand", "mulish"],
  ["statement", "Statement", "abril", "lato"],
  ["handmade", "Handmade", "caveat", "cabin"],
  ["precise", "Precise", "jetbrains", "ibm-plex-sans"],
  ["neighborly", "Neighborly", "young-serif", "hanken"],
  ["newsroom", "Newsroom", "newsreader", "inter"],
  ["literary", "Literary", "literata", "source-sans"],
  ["fashion", "Fashion", "bodoni", "montserrat"],
  ["heritage", "Heritage", "cinzel", "lato"],
  ["gentle", "Gentle", "fredoka", "nunito-sans"],
  ["sporty", "Sporty", "big-shoulders", "barlow"],
  ["retro", "Retro", "righteous", "asap"],
  ["artisan", "Artisan", "gelasio", "karla"],
  ["minimal", "Minimal", "albert", "albert"],
  ["startup", "Startup", "bricolage", "instrument-sans"],
  ["romantic", "Romantic", "great-vibes", "lato"],
  ["workshop", "Workshop", "arvo", "fira-sans"],
  ["industrial", "Industrial", "teko", "titillium"],
].map(([key, label, heading, body]) => ({ key, label, heading, body }));

const CUSTOM = /^c--([a-z0-9]+(?:-[a-z0-9]+)*)--([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** The key for a household's own pair: any listed heading font with any listed font made for text. */
export const customPairKey = (heading, body) => `c--${heading}--${body}`;

/**
 * The pair a key names, ready-made or the household's own, or null when it names none (a stored key that is no longer
 * listed is read as Meadow's own fonts, never as an error).
 * @returns {{ key: string, label: string, heading: ThemeFont, body: ThemeFont } | null}
 */
export function fontPairOf(key) {
  if (typeof key !== "string") return null;
  const listed = FONT_PAIRS.find((p) => p.key === key);
  const m = listed ? null : CUSTOM.exec(key);
  const [h, b, label] = listed ? [listed.heading, listed.body, listed.label] : m ? [m[1], m[2], "Your own"] : [];
  const heading = h ? fontOf(h) : undefined;
  const body = b ? fontOf(b) : undefined;
  if (!heading || !body || body.body === null) return null;
  return { key, label, heading, body };
}
