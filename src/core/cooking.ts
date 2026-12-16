// Where the cook is in a recipe. One cooking session at a time. The session keeps the recipe
// revision it started with, so editing the recipe can't move the cook to a different step.

import { randomUUID } from "node:crypto";
import { tx, type DB } from "./db.ts";
import { now } from "./clock.ts";

export type Recipe = {
  id: string; revision: number; title: string; servings?: number; ingredients: string[];
  steps: { id: string; title: string; instruction: string; timer?: { label: string; minutes: number } }[];
};
export type Session = { id: string; recipeId: string; revision: number; stepId: string; status: "active" | "finished" | "idle"; updatedAt: number };

export function getSession(db: DB): Session | null {
  const r = db.prepare("SELECT * FROM cooking WHERE id = 1").get() as
    { session_id: string | null; recipe_id: string | null; recipe_revision: number | null; step_id: string | null; status: string; updated_at: number };
  if (!r.session_id || r.status === "idle") return null;
  return { id: r.session_id, recipeId: r.recipe_id!, revision: r.recipe_revision!, stepId: r.step_id!, status: r.status as Session["status"], updatedAt: r.updated_at };
}

export function openRecipe(db: DB, recipes: Map<string, Recipe>, p: { recipeId?: unknown }): Session {
  const recipe = typeof p.recipeId === "string" ? recipes.get(p.recipeId) : undefined;
  if (!recipe) throw new Error("That recipe isn't on this wall.");
  return tx(db, () => {
    const s = getSession(db);
    if (s && s.status === "active" && s.recipeId === recipe.id) return s; // resume where the cook left off
    db.prepare("UPDATE cooking SET session_id = ?, recipe_id = ?, recipe_revision = ?, step_id = ?, status = 'active', updated_at = ? WHERE id = 1")
      .run(randomUUID(), recipe.id, recipe.revision, recipe.steps[0].id, now());
    return getSession(db)!;
  });
}

export function goToStep(db: DB, recipes: Map<string, Recipe>, p: { sessionId?: unknown; stepId?: unknown }): Session {
  return tx(db, () => {
    const s = current(db, p.sessionId);
    const recipe = recipes.get(s.recipeId);
    if (!recipe || !recipe.steps.some((x) => x.id === p.stepId)) throw new Error("That step isn't in this recipe.");
    db.prepare("UPDATE cooking SET step_id = ?, updated_at = ? WHERE id = 1").run(p.stepId as string, now());
    return getSession(db)!;
  });
}

export function finishCooking(db: DB, p: { sessionId?: unknown }): Session | null {
  return tx(db, () => {
    current(db, p.sessionId);
    db.prepare("UPDATE cooking SET status = 'finished', updated_at = ? WHERE id = 1").run(now());
    return null;
  });
}

/** The active session, checked against the one the screen was showing. */
function current(db: DB, sessionId: unknown): Session {
  const s = getSession(db);
  if (!s || s.status !== "active") throw new Error("No recipe is open.");
  if (sessionId !== s.id) throw new Error("That recipe view is out of date. Look again.");
  return s;
}
