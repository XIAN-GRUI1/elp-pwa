import assert from "node:assert/strict";
import { shuffle, weightedSample, queueDirectionList, preserveQueueDirections } from "../src/learning-queue.mjs";

const random = Math.random;
try {
  Math.random = () => 0;
  const input = [{ source: "a", word: "a1" }, { source: "a", word: "a2" }, { source: "b", word: "b1" }];
  assert.deepEqual(shuffle([1, 2, 3]), [2, 3, 1]);
  assert.deepEqual(weightedSample(input, 2, { a: 0, b: 1 }).map(item => item.word), ["b1", "a1"]);
  assert.deepEqual(weightedSample(input, 10, { a: 0, b: 0 }).map(item => item.word), ["a1", "a2", "b1"]);
  assert.equal(input.length, 3);
  assert.deepEqual(weightedSample(input, 0, {}), []);
  assert.deepEqual(queueDirectionList(input, "en-zh", 75), ["en-zh", "en-zh", "en-zh"]);
  assert.deepEqual(queueDirectionList(input, "random", 0), ["en-zh", "en-zh", "en-zh"]);
  assert.deepEqual(queueDirectionList(input, "random", 100), ["zh-en", "zh-en", "zh-en"]);
  assert.equal(queueDirectionList(input, "random", 50).filter(value => value === "zh-en").length, 2);
  assert.deepEqual(preserveQueueDirections(input, ["zh-en", "en-zh", "en-zh"], 1, true, "en-zh", 0), ["zh-en", "en-zh", "en-zh"]);
  assert.deepEqual(preserveQueueDirections(input, ["zh-en", "en-zh", "en-zh"], 1, false, "en-zh", 0), ["en-zh", "en-zh", "en-zh"]);
} finally { Math.random = random; }
console.log("learning queue tests passed");
