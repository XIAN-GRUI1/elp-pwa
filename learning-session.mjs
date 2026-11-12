function captureLookupSession(session) {
  if (session.lookupContext || session.mode !== "learn" || !session.queue[session.position]) return null;
  return { mode: session.mode, queue: [...session.queue], queueDirections: [...session.queueDirections], position: session.position, revealed: session.revealed, quizAnswered: session.quizAnswered, currentRated: session.currentRated };
}

function restoreLookupSession(context, directionsFor) {
  if (!context) return null;
  return { mode: context.mode, queue: context.queue, queueDirections: context.queueDirections || directionsFor(context.queue), position: context.position, revealed: context.revealed, quizAnswered: context.quizAnswered, currentRated: context.currentRated, lookupContext: null };
}

export { captureLookupSession, restoreLookupSession };
