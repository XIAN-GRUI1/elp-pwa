import { LIBRARIES } from "./vocabulary.mjs";
import { spellingCandidates as findSpellingCandidates, missingSpellingPositions, normalizedSpelling, isSpellingCorrect } from "./spelling.mjs";
import { isSpeechSupported } from "./speech.mjs";

function createSpellingUI(deps) {
  const {
    state,
    show,
    setText,
    escapeHtml,
    meanings,
    currentWord,
    progressFor,
    todayKey,
    weightedSample,
    allSelectedWords,
    allVocabularyWords,
    setDefaultSpellingDateRange,
    spellingDateRange,
    markProgress,
    schedulePostRatingRefresh,
    renderCard,
    renderStarRelations,
    maybeAutoSpeak,
    scheduleCardFit,
    refreshQueue,
    next,
    centerStudyPanelAfterChange
  } = deps;

  function syncSpellingControls() {
    show("spelling-controls", state.mode === "spelling");
    show("spelling-learned-range", state.mode === "spelling" && state.spellingScope === "learned");
    document.querySelectorAll("[data-spelling-scope]").forEach(button => {
      const active = button.dataset.spellingScope === state.spellingScope;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll("[data-spelling-kind]").forEach(button => {
      const active = button.dataset.spellingKind === state.spellingKind;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function spellingCandidates() {
    const learned = state.spellingScope === "learned";
    if (learned) setDefaultSpellingDateRange();
    const range = learned ? spellingDateRange() : null;
    const result = findSpellingCandidates(learned ? (range ? allVocabularyWords() : []) : allSelectedWords(), state.events, progressFor, state.spellingScope, range);
    state.spellingRangeValid = result.valid;
    return result.words;
  }

  function refreshSpellingQueue() {
    const candidates = spellingCandidates();
    const unpracticedToday = candidates.filter(word => progressFor(word).last !== todayKey());
    const eligible = unpracticedToday.length ? unpracticedToday : candidates;
    state.spellingAvailableCount = candidates.length;
    state.queue = weightedSample(eligible, Math.min(state.dailyTarget, eligible.length));
    state.queueDirections = state.queue.map(() => "zh-en");
    state.position = 0;
    state.revealed = false;
    state.quizAnswered = false;
    state.currentRated = false;
    state.spellingAttempt = null;
    renderCard();
  }

  function spellingAttemptFor(word) {
    if (!word) return null;
    const key = `${word.source}:${word.word}`;
    if (state.spellingAttempt?.key === key) {
      if (state.spellingKind === "partial" && !state.spellingAttempt.missing.length) state.spellingAttempt.missing = missingSpellingPositions(word);
      return state.spellingAttempt;
    }
    const missing = state.spellingKind === "partial" ? missingSpellingPositions(word) : [];
    state.spellingAttempt = { key, missing, input: "", fuzzy: false, locked: false, result: "" };
    return state.spellingAttempt;
  }

  function renderSpellingCard() {
    const word = currentWord();
    const total = state.queue.length;
    syncSpellingControls();
    setText("queue-label", "拼写练习");
    setText("queue-count", word ? `${state.position + 1} / ${total}` : "0 / 0");
    show("lookup-return", false);
    show("quiz-options", false);
    if (!word) {
      show("study-card", false);
      show("empty-state");
      const noCandidates = state.spellingAvailableCount === 0;
      const noLearnedWords = noCandidates && state.spellingScope === "learned";
      setText("empty-title", !state.spellingRangeValid ? "时间范围无效" : noLearnedWords ? "没有符合时间范围的已学词汇" : noCandidates ? "没有可练习的未学词汇" : "本轮拼写完成");
      setText("empty-description", !state.spellingRangeValid ? "请检查已学词汇的开始日期和结束日期。" : noLearnedWords ? "调整学习时间范围，或先学习一些词汇。" : noCandidates ? "勾选还有未学词汇的词库后即可继续。" : "可以重新抽取一组词继续练习。");
      show("continue-learning", false);
      show("continue-spelling", !noCandidates);
      return;
    }
    show("continue-learning", false);
    show("continue-spelling", false);
    show("study-panel");
    show("study-card");
    show("empty-state", false);
    show("standard-card-content", false);
    show("spelling-card-content");
    const card = document.getElementById("study-card");
    card.classList.toggle("word-transition", state.animateCard);
    state.animateCard = false;
    setText("word-level", LIBRARIES[word.source].label);
    setText("word-index", String(state.position + 1).padStart(2, "0"));
    setText("spelling-meaning", meanings(word).join("；") || "暂无释义");
    show("speak-spelling-button", isSpeechSupported());
    const attempt = spellingAttemptFor(word);
    const partial = state.spellingKind === "partial";
    const pattern = document.getElementById("spelling-pattern");
    show("spelling-pattern", partial);
    if (partial) {
      const hidden = new Set(attempt.missing);
      let missingIndex = 0;
      pattern.innerHTML = [...word.word].map((character, index) => {
        if (!hidden.has(index)) return `<span class="spelling-letter">${escapeHtml(character)}</span>`;
        const slotIndex = missingIndex++;
        const value = attempt.result === "correct" ? character : [...attempt.input][slotIndex] || "";
        return `<input class="spelling-slot-input" type="text" inputmode="text" maxlength="1" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="第 ${slotIndex + 1} 个缺失字母" data-slot="${slotIndex}" value="${escapeHtml(value)}" ${attempt.locked ? "disabled" : ""}>`;
      }).join("");
      setText("spelling-entry-label", "按顺序填写缺失字母");
      document.querySelector(".spelling-entry").classList.add("is-hidden");
      const slots = [...pattern.querySelectorAll(".spelling-slot-input:not(:disabled)")];
      (slots.find(input => !input.value) || slots[0])?.focus({ preventScroll: true });
    } else {
      pattern.replaceChildren();
      setText("spelling-entry-label", "英文拼写");
      document.querySelector(".spelling-entry").classList.remove("is-hidden");
    }
    const input = document.getElementById("spelling-input");
    input.value = attempt.input;
    input.disabled = attempt.locked;
    const fuzzy = document.getElementById("spelling-fuzzy");
    fuzzy.checked = attempt.fuzzy;
    fuzzy.disabled = attempt.locked;
    setText("spelling-answer", attempt.result === "revealed" ? word.word : "");
    show("spelling-answer", attempt.result === "revealed");
    const feedback = document.getElementById("spelling-feedback");
    feedback.classList.toggle("is-correct", attempt.result === "correct");
    feedback.classList.toggle("is-wrong", attempt.result === "wrong" || attempt.result === "revealed");
    setText("spelling-feedback", attempt.result === "correct" ? (attempt.fuzzy ? "拼写正确，已按模糊记录" : "拼写正确") : attempt.result === "wrong" ? "拼写错误，请重试" : attempt.result === "revealed" ? "已揭示答案，本次记录为不认识" : "");
    show("spelling-check", !attempt.locked);
    show("spelling-reveal", !attempt.locked);
    show("spelling-next", attempt.locked);
    renderStarRelations("spelling-star-relations", word, attempt.locked);
    if (!attempt.locked) maybeAutoSpeak(word, `spelling:${state.position}:${word.source}:${word.word}`);
    scheduleCardFit();
  }

  function checkSpelling(event) {
    event.preventDefault();
    const word = currentWord();
    if (!word) return;
    const attempt = spellingAttemptFor(word);
    if (attempt.locked) return;
    attempt.input = state.spellingKind === "partial"
      ? [...document.querySelectorAll(".spelling-slot-input")].map(input => input.value).join("")
      : document.getElementById("spelling-input").value;
    const entered = normalizedSpelling(attempt.input);
    if (!entered) {
      setText("spelling-feedback", "请先输入拼写");
      return;
    }
    const correct = isSpellingCorrect(word, entered, state.spellingKind, attempt.missing);
    if (correct) {
      attempt.locked = true;
      attempt.result = "correct";
      markProgress(word, attempt.fuzzy ? "mid" : "easy");
      schedulePostRatingRefresh();
    } else {
      attempt.result = "wrong";
    }
    renderSpellingCard();
    if (!correct) (state.spellingKind === "partial" ? document.querySelector(".spelling-slot-input:not(:disabled)") : document.getElementById("spelling-input"))?.focus();
  }

  function revealSpellingAnswer() {
    const word = currentWord();
    if (!word) return;
    const attempt = spellingAttemptFor(word);
    if (attempt.locked) return;
    attempt.input = state.spellingKind === "partial"
      ? [...document.querySelectorAll(".spelling-slot-input")].map(input => input.value).join("")
      : document.getElementById("spelling-input").value;
    attempt.locked = true;
    attempt.result = "revealed";
    markProgress(word, "hard");
    schedulePostRatingRefresh();
    renderSpellingCard();
  }

  function toggleSpellingScope() {
    state.spellingScope = state.spellingScope === "learned" ? "library" : "learned";
    syncSpellingControls();
    refreshQueue();
  }

  function changeSpellingKind(kind) {
    const nextKind = kind === "partial" ? "partial" : "full";
    if (nextKind === state.spellingKind) return;
    const word = currentWord();
    const attempt = word ? spellingAttemptFor(word) : null;
    state.spellingKind = nextKind;
    if (attempt && !attempt.locked) {
      attempt.input = "";
      attempt.result = "";
      attempt.missing = nextKind === "partial" ? missingSpellingPositions(word) : [];
    }
    syncSpellingControls();
    renderCard();
    if (word) document.getElementById(attempt?.locked ? "spelling-next" : "spelling-input").focus();
  }

  function handleSpellingKeydown(event) {
    const target = event.target;
    const inSpellingCard = target instanceof Element && target.closest("#spelling-card-content");
    const bodyFocused = target === document.body || target === document.documentElement;
    const studyCardFocused = target instanceof Element && target.closest("#study-card");
    const spellingInputFocused = target instanceof Element && target.id === "spelling-input";
    const spellingActionFocused = target instanceof Element && target.closest(".spelling-actions");
    if (event.key === "Alt" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      revealSpellingAnswer();
      return;
    }
    const isOne = event.key === "1" || event.code === "Digit1" || event.code === "Numpad1";
    if (isOne && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (inSpellingCard || bodyFocused)) {
      event.preventDefault();
      const word = currentWord();
      const attempt = word ? spellingAttemptFor(word) : null;
      if (attempt && !attempt.locked) {
        attempt.fuzzy = !attempt.fuzzy;
        document.getElementById("spelling-fuzzy").checked = attempt.fuzzy;
      }
      return;
    }
    const shortcutKey = event.key.toLowerCase();
    if (event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && (shortcutKey === "s" || shortcutKey === "e")) {
      event.preventDefault();
      if (event.repeat) return;
      if (shortcutKey === "s") changeSpellingKind(state.spellingKind === "full" ? "partial" : "full");
      else toggleSpellingScope();
      return;
    }
    if (event.key === "Enter" && !event.repeat && !event.isComposing && (spellingInputFocused || spellingActionFocused || studyCardFocused || bodyFocused)) {
      event.preventDefault();
      const word = currentWord();
      const attempt = word ? spellingAttemptFor(word) : null;
      if (attempt?.locked) next();
      else checkSpelling(event);
    }
  }

  document.querySelectorAll("[data-spelling-scope]").forEach(button => button.addEventListener("click", toggleSpellingScope));
  document.querySelectorAll("[data-spelling-kind]").forEach(button => button.addEventListener("click", () => changeSpellingKind(button.dataset.spellingKind)));
  document.getElementById("spelling-card-content").addEventListener("submit", checkSpelling);
  document.getElementById("spelling-reveal").addEventListener("click", revealSpellingAnswer);
  document.getElementById("spelling-next").addEventListener("click", next);
  document.getElementById("continue-spelling").addEventListener("click", () => { if (state.mode !== "spelling") return; refreshQueue(); centerStudyPanelAfterChange(); });
  document.getElementById("spelling-input").addEventListener("input", event => {
    const word = currentWord();
    if (!word) return;
    const attempt = spellingAttemptFor(word);
    attempt.input = event.target.value;
    if (attempt.result === "wrong") {
      attempt.result = "";
      const feedback = document.getElementById("spelling-feedback");
      feedback.classList.remove("is-wrong");
      setText("spelling-feedback", "");
    }
  });
  document.getElementById("spelling-pattern").addEventListener("input", event => {
    const input = event.target.closest(".spelling-slot-input");
    if (!input) return;
    const slots = [...document.querySelectorAll(".spelling-slot-input")];
    input.value = [...input.value].filter(character => /[a-z]/i.test(character)).slice(-1)[0] || "";
    const attempt = spellingAttemptFor(currentWord());
    attempt.input = slots.map(slot => slot.value).join("");
    if (attempt.result === "wrong") {
      attempt.result = "";
      setText("spelling-feedback", "");
      document.getElementById("spelling-feedback").classList.remove("is-wrong");
    }
    const nextSlot = slots.slice(slots.indexOf(input) + 1).find(slot => !slot.value) || slots.find(slot => !slot.value);
    if (input.value) nextSlot?.focus({ preventScroll: true });
  });
  document.getElementById("spelling-pattern").addEventListener("keydown", event => {
    const input = event.target.closest(".spelling-slot-input");
    if (!input) return;
    const slots = [...document.querySelectorAll(".spelling-slot-input")];
    const index = slots.indexOf(input);
    if (event.key === "Backspace" && !input.value && index > 0) {
      event.preventDefault();
      slots[index - 1].value = "";
      slots[index - 1].dispatchEvent(new Event("input", { bubbles: true }));
      slots[index - 1].focus({ preventScroll: true });
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      slots[index - 1].focus({ preventScroll: true });
    } else if (event.key === "ArrowRight" && index < slots.length - 1) {
      event.preventDefault();
      slots[index + 1].focus({ preventScroll: true });
    }
  });
  document.getElementById("spelling-fuzzy").addEventListener("change", event => {
    const word = currentWord();
    if (word) spellingAttemptFor(word).fuzzy = event.target.checked;
  });

  return { syncSpellingControls, refreshSpellingQueue, spellingAttemptFor, renderSpellingCard, handleSpellingKeydown };
}

export { createSpellingUI };
