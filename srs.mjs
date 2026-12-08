const DAY_MS = 86400000;
const DEFAULT_EASE = 2.5;
const MIN_EASE = 1.3;
const MAX_EASE = 3.0;
const MAX_INTERVAL_DAYS = 180;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round2 = value => Math.round(value * 100) / 100;

function readScheduleState(previous) {
  const hasInterval = previous && previous.interval != null && Number.isFinite(Number(previous.interval));
  const interval = hasInterval
    ? Math.max(0, Math.round(Number(previous.interval)))
    : previous?.rating === "easy" ? 7 : previous?.rating === "mid" ? 2 : 0;
  const hasEase = previous && previous.ease != null && Number.isFinite(Number(previous.ease));
  const ease = hasEase ? round2(clamp(Number(previous.ease), MIN_EASE, MAX_EASE)) : DEFAULT_EASE;
  const hasStreak = previous && previous.streak != null && Number.isFinite(Number(previous.streak));
  const streak = hasStreak ? Math.max(0, Math.round(Number(previous.streak))) : (previous?.rating === "easy" ? 1 : 0);
  return { interval, ease, streak, due: Number.isFinite(Number(previous?.due)) ? Math.max(0, Number(previous.due)) : 0 };
}

function nextReviewSchedule(previous, rating, now = Date.now()) {
  const state = readScheduleState(previous);
  const timestamp = Number.isFinite(Number(now)) ? Math.max(0, Math.round(Number(now))) : Date.now();
  if (rating === "skip") {
    return { due: state.due, interval: state.interval, ease: state.ease, streak: state.streak };
  }
  if (rating === "hard") {
    const ease = round2(clamp(state.ease - 0.2, MIN_EASE, MAX_EASE));
    return { due: timestamp, interval: 0, ease, streak: 0 };
  }
  if (rating === "mid") {
    const ease = round2(clamp(state.ease - 0.1, MIN_EASE, MAX_EASE));
    const interval = state.interval >= 4 ? Math.max(2, Math.round(state.interval * 0.5)) : 2;
    return { due: timestamp + interval * DAY_MS, interval, ease, streak: 0 };
  }
  if (rating === "easy") {
    const streak = state.streak + 1;
    const ease = round2(clamp(state.ease + (state.streak >= 1 ? 0.1 : 0), MIN_EASE, MAX_EASE));
    let interval;
    if (streak === 1) {
      interval = state.interval >= 4 ? Math.min(MAX_INTERVAL_DAYS, Math.max(state.interval + 1, Math.round(state.interval * 1.5))) : 3;
    } else if (streak === 2) {
      interval = state.interval < 7 ? 7 : Math.min(MAX_INTERVAL_DAYS, Math.max(state.interval + 1, Math.round(state.interval * ease)));
    } else {
      interval = Math.min(MAX_INTERVAL_DAYS, Math.max(state.interval + 1, Math.round(Math.max(state.interval, 7) * ease)));
    }
    return { due: timestamp + interval * DAY_MS, interval, ease, streak };
  }
  return { due: state.due, interval: state.interval, ease: state.ease, streak: state.streak };
}

function replayScheduleFromEvents(events, initialState = null) {
  let schedule = readScheduleState(initialState);
  let last = typeof initialState?.last === "string" ? initialState.last : "";
  let rating = typeof initialState?.rating === "string" ? initialState.rating : "";
  for (const event of events) {
    if (!event) continue;
    schedule = nextReviewSchedule(schedule, event.rating, event.timestamp);
    last = event.localDay || last;
    rating = event.rating || rating;
  }
  return { ...schedule, last, rating };
}

function formatIntervalLabel(days) {
  const rounded = Math.max(0, Math.round(Number(days) || 0));
  if (rounded <= 0) return "今日再练";
  return `${rounded} 天后`;
}

export { DAY_MS, DEFAULT_EASE, MIN_EASE, MAX_EASE, MAX_INTERVAL_DAYS, readScheduleState, nextReviewSchedule, replayScheduleFromEvents, formatIntervalLabel };
