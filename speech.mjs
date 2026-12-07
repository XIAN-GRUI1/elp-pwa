const SPEECH_ACCENTS = Object.freeze(["en-US", "en-GB"]);

function normalizeSpeechAccent(value) {
  return value === "en-GB" ? "en-GB" : "en-US";
}

function isSpeechSupported(win = globalThis) {
  return Boolean(win && typeof win.speechSynthesis?.speak === "function" && typeof win.SpeechSynthesisUtterance === "function");
}

function pickSpeechVoice(voices, accent = "en-US") {
  if (!Array.isArray(voices) || !voices.length) return null;
  const target = normalizeSpeechAccent(accent).toLowerCase();
  const exact = voices.filter(voice => String(voice?.lang || "").toLowerCase().replace("_", "-") === target);
  if (exact.length) return exact.find(voice => voice.localService) || exact[0];
  const prefix = target.split("-")[0];
  const sameLang = voices.filter(voice => String(voice?.lang || "").toLowerCase().startsWith(prefix));
  if (sameLang.length) return sameLang.find(voice => voice.localService) || sameLang[0];
  return null;
}

function stopSpeech(win = globalThis) {
  if (!isSpeechSupported(win)) return false;
  try {
    win.speechSynthesis.cancel();
    return true;
  } catch {
    return false;
  }
}

function speakText(text, options = {}, win = globalThis) {
  const clean = String(text || "").trim();
  if (!clean || !isSpeechSupported(win)) return false;
  const accent = normalizeSpeechAccent(options.accent);
  const rate = Number.isFinite(Number(options.rate)) ? Math.min(1.5, Math.max(0.6, Number(options.rate))) : 0.96;
  try {
    win.speechSynthesis.cancel();
    const utterance = new win.SpeechSynthesisUtterance(clean);
    utterance.lang = accent;
    utterance.rate = rate;
    const voices = typeof win.speechSynthesis.getVoices === "function" ? win.speechSynthesis.getVoices() : [];
    const voice = pickSpeechVoice(voices, accent);
    if (voice) utterance.voice = voice;
    win.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export { SPEECH_ACCENTS, normalizeSpeechAccent, isSpeechSupported, pickSpeechVoice, stopSpeech, speakText };
