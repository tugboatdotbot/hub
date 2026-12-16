// Picture levels: how much a painting draws, from the most to the least. With the "Automatic" setting the screen
// watches how fast this computer really draws and steps down a level when it can't keep up, so a wall on a box
// around $200 looks calm rather than choppy (decision of 2026-12-09). Plain logic, so the checks can run it too.

export const LEVELS = ["full", "balanced", "light", "lighter", "still"];

/** What each level asks of the meadow (the URL flags of graphics/src/meadow2/main.ts). */
export const LOOK = {
  full: { grass: 1_200_000 },
  balanced: { grass: 700_000 },
  light: { grass: 300_000, noshadow: true },
  lighter: { grass: 150_000, noshadow: true, scale: 0.6 }, // a smaller picture, stretched to fit the screen
  still: { grass: 700_000, still: true }, // the wind stops; a fresh frame each minute as the sun moves
};

export const START = "balanced"; // where Automatic begins on a computer it hasn't watched yet
export const STILL_FPS = 1 / 60; // a still draws one frame a minute

const BAD = 3; // windows in a row too slow before stepping down (about 30 seconds)
const GOOD = 6; // windows in a row with room to spare, alone by day, before trying a level up (about a minute)
const REST = 24 * 3600_000; // after stepping down, wait a day before trying higher again

/** The frame rate a painting should hold under a budget: 80% of it, counting at most 30 (calm motion, not a game). */
export function needed(budgetFps) {
  return Math.min(budgetFps, 30) * 0.8;
}

/**
 * Judge one window (about 10 seconds) of drawing. `w` keeps its counts between windows: start it as {}.
 * Returns { level, fps, why } when the level should change, otherwise null.
 */
export function judge(w, { level, fps, budgetFps, downAt = 0, now }) {
  const i = LEVELS.indexOf(level);
  if (i < 0) return null;
  if (level === "still") {
    // A still can't be timed: after a day, try a moving picture again. If it can't keep up, it comes back.
    return now - downAt > REST ? { level: LEVELS[i - 1], fps: 0, why: "a day as a still, so trying a moving picture again" } : null;
  }
  const need = needed(budgetFps);
  w.bad = fps < need ? (w.bad ?? 0) + 1 : 0;
  w.good = budgetFps >= 55 && fps >= 45 ? (w.good ?? 0) + 1 : 0;
  if (w.bad >= BAD && i < LEVELS.length - 1) {
    w.bad = w.good = 0;
    return { level: LEVELS[i + 1], fps, why: `it drew about ${Math.round(fps)} frames a second, and calm motion needs ${Math.round(need)}` };
  }
  if (w.good >= GOOD && i > 0 && now - downAt > REST) {
    w.bad = w.good = 0;
    return { level: LEVELS[i - 1], fps, why: `it drew about ${Math.round(fps)} frames a second, with room to spare` };
  }
  return null;
}
