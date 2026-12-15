import assert from "node:assert/strict";
import { normalizeSpeechAccent, isSpeechSupported, pickSpeechVoice, speakText, stopSpeech } from "../src/speech.mjs";

assert.equal(normalizeSpeechAccent("en-GB"), "en-GB");
assert.equal(normalizeSpeechAccent("en-US"), "en-US");
assert.equal(normalizeSpeechAccent("invalid"), "en-US");

assert.equal(isSpeechSupported({}), false);
assert.equal(speakText("vigorous", {}, {}), false);
assert.equal(stopSpeech({}), false);

const voices = [
  { name: "Remote US", lang: "en-US", localService: false },
  { name: "Local US", lang: "en_US", localService: true },
  { name: "UK Voice", lang: "en-GB", localService: true },
  { name: "French", lang: "fr-FR", localService: true }
];
assert.equal(pickSpeechVoice(voices, "en-US").name, "Local US");
assert.equal(pickSpeechVoice(voices, "en-GB").name, "UK Voice");
assert.equal(pickSpeechVoice([{ name: "AU", lang: "en-AU", localService: false }], "en-GB").name, "AU");
assert.equal(pickSpeechVoice([{ name: "FR", lang: "fr-FR", localService: true }], "en-US"), null);

const calls = [];
class FakeUtterance {
  constructor(text) { this.text = text; this.lang = ""; this.rate = 1; this.voice = null; }
}
const fakeWindow = {
  SpeechSynthesisUtterance: FakeUtterance,
  speechSynthesis: {
    cancel() { calls.push({ type: "cancel" }); },
    getVoices() { return voices; },
    speak(utterance) { calls.push({ type: "speak", utterance }); }
  }
};
assert.equal(isSpeechSupported(fakeWindow), true);
assert.equal(speakText("  vigorous  ", { accent: "en-GB", rate: 0.95 }, fakeWindow), true);
assert.equal(calls.length, 2);
assert.equal(calls[0].type, "cancel");
assert.equal(calls[1].utterance.text, "vigorous");
assert.equal(calls[1].utterance.lang, "en-GB");
assert.equal(calls[1].utterance.voice.name, "UK Voice");
assert.equal(speakText("   ", {}, fakeWindow), false);
assert.equal(stopSpeech(fakeWindow), true);
console.log("speech tests passed");
