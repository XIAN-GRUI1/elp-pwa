import assert from "node:assert/strict";
import { captureLookupSession, restoreLookupSession } from "../src/learning-session.mjs";

const session = { mode: "learn", queue: [{ word: "one" }, { word: "two" }], queueDirections: ["en-zh", "zh-en"], position: 1, revealed: true, quizAnswered: false, currentRated: false, lookupContext: null };
const saved = captureLookupSession(session);
session.queue.pop();
session.queueDirections.pop();
assert.equal(saved.queue.length, 2);
assert.equal(saved.queueDirections.length, 2);
assert.equal(captureLookupSession({ ...session, mode: "quiz" }), null);
assert.equal(captureLookupSession({ ...session, position: 8 }), null);
assert.equal(captureLookupSession({ ...session, lookupContext: saved }), null);
const restored = restoreLookupSession(saved, () => { throw new Error("unexpected fallback"); });
assert.equal(restored.position, 1);
assert.equal(restored.revealed, true);
assert.deepEqual(restored.queueDirections, ["en-zh", "zh-en"]);
assert.deepEqual(restoreLookupSession({ ...saved, queueDirections: null }, () => ["zh-en", "zh-en"]).queueDirections, ["zh-en", "zh-en"]);
assert.equal(restoreLookupSession(null, () => []), null);
console.log("learning session tests passed");
