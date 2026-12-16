// Executable example for docs/ARCHITECTURE.md#household-task-handoff.
// No network, private account, assistant, named claim or delivery service is involved.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openDatabase } from "../src/core/db.ts";
import { addRecord, changeRecord, listRecords, parseRecords } from "../src/core/records.ts";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const { toMeadow, toAssistant } = read("./fixtures/household-task.v1.json");

test("draft household messages contain only the selected task and its status updates", () => {
  assert.deepEqual(Object.keys(toMeadow).sort(), ["shareId", "sourceRevision", "text", "version"]);
  assert.equal(toMeadow.version, 1);
  assert.equal(toMeadow.sourceRevision, 1);
  assert.ok(typeof toMeadow.shareId === "string" && toMeadow.shareId.length > 0);
  assert.deepEqual(toAssistant, ["open", "accepted", "done"].map((status, index) => ({
    version: 1, shareId: toMeadow.shareId, homeRevision: index + 1, status,
  })));
});

test("a duplicate add leaves the existing list item and its completion intact", (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const kinds = parseRecords("lists", read("../src/extensions/applets/lists/applet.json").records);
  const now = Date.parse("2026-12-14T15:00:00Z");
  const list = addRecord(db, kinds, "lists", "list", "swim", { name: "Swim bag", order: 1 }, now);
  // A real receiver would map (home, connection, shareId) to this local ID and keep that mapping after removal.
  const localId = "local-towel";
  const add = () => addRecord(db, kinds, "lists", "item", localId,
    { list: list.id, text: toMeadow.text, done: false }, now + 1);
  const first = add();
  assert.equal(add().rev, first.rev);
  changeRecord(db, kinds, "lists", "item", localId, { done: true, doneAt: now + 2 }, first.rev, now + 2);
  assert.equal(add().data.done, true);
  assert.throws(() => changeRecord(db, kinds, "lists", "item", localId, { done: false }, first.rev, now + 3),
    (e: unknown) => e instanceof Error && "status" in e && e.status === 409);
  const { records } = listRecords(db, kinds, "lists", "item");
  assert.equal(records.length, 1);
  assert.equal(records[0].data.text, toMeadow.text);
  assert.equal(records[0].data.done, true);
});
