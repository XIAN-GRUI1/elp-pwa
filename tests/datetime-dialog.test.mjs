import assert from "node:assert/strict";
import { parseDateTimeInput } from "../src/datetime-dialog.mjs";

const valid = parseDateTimeInput("2026-09-18", "22:14");
assert.ok(valid instanceof Date);
assert.equal(valid.getFullYear(), 2026);
assert.equal(valid.getMonth(), 8);
assert.equal(valid.getDate(), 18);
assert.equal(valid.getHours(), 22);
assert.equal(valid.getMinutes(), 14);

assert.equal(parseDateTimeInput("2026-02-30", "10:00"), null);
assert.equal(parseDateTimeInput("2026-09-18", "25:00"), null);
assert.equal(parseDateTimeInput("invalid", "10:00"), null);
assert.equal(parseDateTimeInput("2026-9-1", "9:05"), null);
console.log("datetime dialog tests passed");
