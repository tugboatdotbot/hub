// Original artwork for Meadow. All SVG markup here is fixed artwork. Catalog
// text is only used to choose a motif, never as an SVG fragment.
const paths = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  arrow: "M3 12h17m-7-7 7 7-7 7",
  back: "M21 12H4m7-7-7 7 7 7",
  next: "m9 5 7 7-7 7",
  down: "m5 9 7 7 7-7",
  close: "m6 6 12 12M6 18 18 6",
  spark: "M10 3Q10 11 2 12Q10 13 10 21Q11 13 19 12Q11 11 10 3ZM19 2v6m-3-3h6M19 17v4m-2-2h4",
  import: "M12 16V3M6.5 8.5 12 3l5.5 5.5M4 15v5h16v-5",
  export: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  share: "M8 11l8-5M8 13l8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  locked: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2",
  check: "m4 12 5 5L20 6",
  add: "M4 12h16M12 4v16",
  refresh: "M4 10a8 8 0 0 1 14-3l2 3m0-6v6h-6M20 14a8 8 0 0 1-14 3l-2-3m0 6v-6h6",
  undo: "M3 10h11a6 6 0 1 1 0 12h-3M9 4l-6 6 6 6",
  portrait: "M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M11 19h2",
  enlarge: "M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6",
  landscape: "M2 7q0-2 2-2h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2zM19 11v2",
  filter: "M2 6h6m4 0h10M8 6a2 2 0 1 1 4 0 2 2 0 1 1-4 0M2 17h11m4 0h5m-9 0a2 2 0 1 1 4 0 2 2 0 1 1-4 0",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.1",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7",
  pencil: "M4 15 16 3l5 5L9 20l-6 1zM13 6l5 5",
  cloud: "M7 18h11a4 4 0 0 0 0-8A6 6 0 0 0 6 8a5 5 0 0 0 1 10Z",
};

function svg(markup, viewBox, cls) {
  const image = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  image.setAttribute("viewBox", viewBox);
  image.setAttribute("class", cls);
  image.setAttribute("aria-hidden", "true");
  image.innerHTML = markup;
  return image;
}

export function icon(name) {
  return svg(`<path d="${paths[name]}"/>`, "0 0 24 24", "icon");
}

// Ink, colored paper and a second accent inside each tile.
const motifs = {
  pet: [2, `<path class="white" d="M11 23Q8 10 18 12Q24 8 30 12Q40 10 37 25L34 34Q31 39 24 39T14 35Z"/>
    <path class="wash" d="M17 12Q14 28 7 30Q3 29 6 19T17 12ZM31 12Q34 28 41 30Q45 29 42 19T31 12Z"/>
    <path d="M18 23v1m12-1v1M20 32q2 2 4-1 2 3 4 1M24 31v-3"/><path class="ink" d="M21 27q3-1 6 0l-3 3Z"/>`],
  window: [6, `<path class="white" d="M10 10h27v26H10z"/><path class="wash" d="M10 10l9 5v15l-9 6zm27 0-9 5v15l9 6z"/>
    <path d="M6 38h36M6 19h7M3 23h20q5 0 4-4M9 27h14m10-4h1"/>`],
  plant: [3, `<path class="white" d="M15 29h18l-3 11H18Z"/><path class="wash" d="M24 28Q24 9 40 10q-1 14-16 18ZM24 27Q7 28 7 13q15 0 17 14Z"/>
    <path d="M24 29q0-10-2-12M24 28l9-11M24 28l-10-9"/><path class="white" d="M12 28h24v4H12Z"/><path d="M22 15Q15 11 21 5q6 3 1 10Z" class="wash"/>`],
  list: [2, `<rect x="11" y="9" width="26" height="32" rx="4" class="white"/><rect x="18" y="6" width="12" height="7" rx="2" class="wash"/>
    <path d="m16 20 2 2 3-4m-5 10 2 2 3-4m4-5h7m-7 8h7m-7 6h7"/>`],
  calendar: [4, `<rect x="7" y="10" width="34" height="29" rx="4" class="white"/><path class="wash" d="M7 18v-4q0-4 4-4h26q4 0 4 4v4Z"/>
    <path d="M15 7v6M33 7v6M15 24h1m7 0h1m7 0h1M15 31h1m7 0h1m7 0h1"/><circle cx="24" cy="31" r="3" class="wash"/>`],
  food: [2, `<path class="wash" d="M6 24h36q-1 11-14 14v2h-8v-2Q8 35 6 24Z"/>
    <path class="white" d="M9 24q2-7 10-6t12-3l8 9ZM16 18q-9-4-7-10 8 0 10 9m10 3L40 7q3 0 2 3l-9 11"/><path d="M10 29h28M24 13q-4-3 0-7"/>`],
  clock: [6, `<circle cx="24" cy="27" r="15" class="white"/><path class="wash" d="M19 5h10v4H19z"/><path d="M24 9v3m10 3 3-4m-2-2 4 4M24 17v10l8 4M13 27h1m20 0h1m-11 9v1"/>`],
  sun: [5, `<circle cx="19" cy="20" r="8" class="wash"/><path d="M19 5v3M8 9l3 3M5 20h3m1 10 2-2m17-16 3-3"/>
    <path class="white" d="M17 37h21a6 6 0 0 0-1-12 9 9 0 0 0-17-1 7 7 0 0 0-3 13Z"/>`],
  hills: [3, `<circle cx="31" cy="14" r="6" class="white"/><path class="white" d="M5 28 17 14l10 13 6-5 10 11Q18 41 5 28Z"/>
    <path class="wash" d="M6 29q12-7 26 3l9 2Q23 45 6 29Z"/><path d="M12 24q5 0 8-3M8 34l10 4"/>`],
  night: [1, `<path class="white" d="M26 7a16 16 0 1 0 15 21Q22 32 26 7Z"/>
    <path d="M36 8q0 7 6 7-6 1-6 7-1-6-6-7 6 0 6-7ZM12 10v6m-3-3h6" class="wash"/>`],
  note: [5, `<path d="M8 9h30v21l-9 9H8Z" class="white"/><path class="wash" d="M29 39v-9h9ZM16 28l2-6L34 6l5 5-17 16Z"/><path d="m31 10 4 4M18 22l4 4"/>`],
  star: [5, `<path d="m24 6 6 12 13 1-10 9 3 13-12-7-12 7 3-13-10-9 13-1Z" class="wash"/><path d="M19 20l4-1 2-4"/>`],
  stack: [4, `<path class="wash" d="m5 30 19 10 19-10-19-9Z"/><path class="white" d="m5 23 19 10 19-10-19-9Z"/><path class="white" d="m5 16 19 10 19-10-19-9Z"/><path d="m19 15 4 3 7-4"/>`],
  bolt: [5, `<path class="white" d="M28 5 10 27h11l-2 15 19-23H26l2-14Z"/><path d="M36 10l4-3M10 37l3-4"/>`],
  home: [3, `<path class="white" d="M9 21v17h30V21L24 8Z"/><path class="wash" d="M5 21 24 5l19 16-3 3-16-13L8 24ZM19 38V26h10v12Z"/>`],
};
const matches = [
  [/dog|cat\b|pet|pup/, "pet"], [/window|air quality|breeze/, "window"], [/water|garden|plant/, "plant"],
  [/calendar|schedule|agenda/, "calendar"], [/dinner|cook|recipe|meal|kitchen/, "food"], [/today|weather|sun|rain|forecast|climate/, "sun"],
  [/timer|clock|countdown/, "clock"], [/night|moon|evening|starry|sleep/, "night"], [/chore|shop|list|pack|task|bin/, "list"],
  [/note|message/, "note"], [/star|reward/, "star"], [/landscape|mountain|meadow|nature/, "hills"],
];
export function tile(item) {
  const key = matches.find(([match]) => match.test(item.title.toLowerCase()))?.[1]
    ?? ({ scene: "hills", slide: "stack", collection: "stack", automation: "bolt", card: "note", feed: "sun" })[item.kind] ?? "home";
  const [tone, drawing] = motifs[key];
  const image = svg(drawing, "0 0 48 48", "tile");
  image.style.setProperty("--tone", `var(--person-${tone})`);
  return image;
}

// A little valley in cut layers. The same seed keeps the leaves and wildflowers
// in place when the household returns from a detail page.
export function valley() {
  let seed = 77;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("");
  const tree = (x, y, h, color) => `<g transform="translate(${x} ${y}) scale(${h / 80})">
    <path fill="#455942" d="M-2 0 0-60 2 0Z"/><path fill="${color}" d="M0-80Q-23-18-3-13Q19-11 0-80Z"/>
    <path fill="#f4e3ac" opacity=".22" d="M0-78Q-17-25-4-17Z"/></g>`;
  const clump = (x, y, s, color) => `<g fill="${color}" transform="translate(${x} ${y}) scale(${s})">
    <ellipse rx="34" ry="25"/>${repeat(40, () => {
      const a = rand() * Math.PI * 2;
      return `<circle cx="${(Math.cos(a) * 32).toFixed(1)}" cy="${(Math.sin(a) * 24).toFixed(1)}" r="${Math.floor(3 + 8 * rand())}"/>`;
    })}</g>`;
  const image = svg(`
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#d7e3df"/><stop offset=".56" stop-color="#f8edcd"/></linearGradient>
      <linearGradient id="wash"><stop stop-color="var(--hero)"/><stop offset=".32" stop-color="var(--hero)" stop-opacity="0"/></linearGradient>
      <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".56" numOctaves="3" stitchTiles="stitch"/></filter>
    </defs>
    <path fill="url(#sky)" d="M0 0h760v280H0z"/>
    <circle cx="344" cy="89" r="45" fill="#edb666"/>
    <path fill="#fff9e8" opacity=".86" d="M73 76q22-10 47-9 22-33 53-22 18-32 56-13 17 5 26 22 30-8 43 11 25-3 37 9ZM407 58q20-8 38-6 19-21 36-14 25-35 62-22 24 7 30 23 30-7 47 10l45 4Z"/>
    <path fill="#adc2b1" d="M0 175 197 91q39-10 82 22l37 2q48-15 84-13l114-30 75 12 69 27 102-11v180H0Z"/>
    <path fill="#96ae92" d="M0 170Q80 140 156 135q72-35 169 9 32-3 81-12 46-27 153-24L760 74v206H0Z"/>
    <path fill="#dcd594" d="M0 170q158-44 313-26t244-8l203-11v155H0Z"/>
    <path fill="#aabc79" d="M0 187q194-57 348-39l-63 49Z"/>
    <path fill="#81975d" d="M0 171q161-11 275 18 188-68 310-44l175 45v90H0Z"/>
    ${repeat(25, i => tree(235 + i * 8, 192 - i * 1.7, 22 + rand() * 26, i % 2 ? "#728a63" : "#708a73"))}
    ${tree(496, 162, 80, "#44654e")}${tree(527, 168, 101, "#5a7a58")}${tree(545, 172, 68, "#759052")}
    <g transform="translate(393 110)">
      <path d="M69 14q-2-8 4-10 18-8 2-11t12-15" fill="none" stroke="#fff8df" stroke-width="4" stroke-linecap="round" opacity=".8"/>
      <path fill="#a06042" d="M65 9h9v22h-9z"/>
      <path fill="#f9e5ba" d="M2 35 23 9l21 25v28H2Z"/>
      <path fill="#d6b481" d="M43 34h47v28H43Z"/>
      <path fill="#ac5938" d="M-4 34 21 6h50l24 29H42L22 12 2 35Z"/>
      <path fill="#c97748" d="M21 6h50l20 25H43Z"/>
      <path fill="#455a46" d="M16 62V44q5-7 11 0v18ZM8 42h5v9H8zM31 42h5v9h-5zM55 43h6v9h-6zM72 43h6v9h-6z"/>
      <circle cx="22" cy="28" r="4" fill="#995f37"/>
    </g>
    <path fill="#c7c97d" d="M0 216Q273 187 417 169Q552 151 760 219V280H0Z"/>
    <path fill="#f2d9a0" d="M406 171q-85 12 35 23t-55 86h81q138-87-17-91-124-4-29-19Z"/>
    <path fill="#9eaf60" d="M0 212Q214 159 407 215q-38 2-126 65H0Z"/>
    <path fill="#708a52" d="M760 149Q590 159 474 280h286Z"/>
    <path fill="#507448" d="M760 187Q598 171 489 280h271Z"/>
    <path fill="#534e32" d="M594 236q31-6 26-94l-48-46 51 36 12-83-2 96 51-55-49 68q-7 59 17 74Z"/>
    ${clump(579, 90, 1.13, "#708744")}${clump(651, 81, 1.6, "#577345")}${clump(686, 106, .97, "#345a41")}
    ${clump(605, 54, 1.34, "#a5aa55")}${clump(650, 49, 1, "#818e41")}${clump(567, 79, .7, "#a5ae59")}
    ${clump(731, 197, 1.3, "#344e38")}${clump(675, 224, 1.72, "#385f41")}${clump(584, 257, 1.4, "#426444")}
    <path fill="#31563f" d="M760 200Q616 275 531 268l-13 12h242Z"/>
    <path fill="#72904f" d="M0 257q220-75 390 23H0Z"/>
    <g stroke="#35573f" fill="none" stroke-width="2" stroke-linecap="round"><path d="M406 79q7-4 13 2 3-7 12-9m-46-12q7 0 10 5 2-6 9-8m47 11q4-3 9 1 2-5 8-6"/></g>
    ${repeat(85, i => {
      const x = Math.floor(i < 42 ? 155 + rand() * 167 : 536 + rand() * 232);
      const y = Math.floor(233 + rand() * 65 - (x > 610 ? 24 : 0));
      return `<path stroke="${i % 2 ? "#527148" : "#aeba71"}" stroke-width="1.5" fill="none" d="M${x} ${y}q8 26 3 66"/>
        <circle fill="${["#ebe3b4", "#ffda73", "#f5cb58", "#dea156"][i % 4]}" cx="${x}" cy="${y}" r="${2 + Math.floor(rand() * 4)}"/>`;
    })}
    <path fill="url(#wash)" d="M0 0h760v280H0Z"/>
    <path filter="url(#grain)" opacity=".14" d="M0 0h760v280H0Z"/>
    `, "0 0 760 280", "valley");
  image.setAttribute("preserveAspectRatio", "xMidYMid slice");
  return image;
}
