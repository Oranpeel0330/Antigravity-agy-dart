import { parseExplicitStepIndex } from "./cache/usage-normalizer.js";

const preamble = "The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.";
const header = /^\[Message\]\s+timestamp=\S+\s+sender=system\s+(?:priority=\S+\s+)?content=/;
const notice = /^\[Notice\]\s+The conversation has been idle for (\d+)m with background tasks or subagents still running\.(?: You can check their status or stop anything that is stuck or no longer needed\.)?$/;

function idleNoticeMatch(text) {
  if (typeof text !== "string") return null;
  let body = text.trim();
  if (body.startsWith(preamble)) body = body.slice(preamble.length).trim();
  if (body.startsWith("<SYSTEM_MESSAGE>") && body.endsWith("</SYSTEM_MESSAGE>")) {
    body = body.slice("<SYSTEM_MESSAGE>".length, -"</SYSTEM_MESSAGE>".length).trim();
  }
  return notice.exec(body.replace(header, ""));
}

export function isHostIdleWakeupNoticeText(text) {
  return Boolean(idleNoticeMatch(text));
}

export function idleWakeupMinutes(step) {
  if (step?.type !== "SYSTEM_MESSAGE" || (step.source && step.source !== "SYSTEM")) return null;
  const match = idleNoticeMatch(step.content ?? step.text);
  return match ? Number(match[1]) : null;
}

export function inspectTrailingStepsForIdleWakeup(steps) {
  const boundary = steps.findLastIndex(step => step?.type === "PLANNER_RESPONSE");
  let hasOtherTraffic = false;
  let hasUserInput = false;
  let idleMinutes = null;
  let noticeStepIndex = null;
  let noticeCreatedAt = null;
  let prevIndex = parseExplicitStepIndex(steps[boundary]);
  for (let i = boundary + 1; i < steps.length; i++) {
    const step = steps[i];
    const index = parseExplicitStepIndex(step);
    const minutes = idleWakeupMinutes(step);
    if (prevIndex !== null && index !== null && index !== prevIndex + 1) hasOtherTraffic = true;
    prevIndex = index;
    if (minutes === null) {
      hasOtherTraffic = true;
      if (step?.type === "USER_INPUT") hasUserInput = true;
    } else {
      idleMinutes = minutes;
      noticeStepIndex = index;
      noticeCreatedAt = step.created_at ?? null;
    }
  }
  const knownStart = boundary >= 0 || parseExplicitStepIndex(steps[0]) === 0;
  return { matched: knownStart && idleMinutes !== null && !hasOtherTraffic,
    idleMinutes, noticeStepIndex, noticeCreatedAt, hasOtherTraffic, hasUserInput,
    lastStepIndex: parseExplicitStepIndex(steps.at(-1)) };
}

export function recheckTranscriptAfterFlushGap(steps, initialNumSteps, read, sleep = waitMs) {
  let tail = inspectTrailingStepsForIdleWakeup(steps);
  for (const ms of [40, 80]) {
    if (tail.hasUserInput || tail.lastStepIndex === null || !(initialNumSteps > tail.lastStepIndex + 1)) break;
    sleep(ms);
    steps = read();
    tail = inspectTrailingStepsForIdleWakeup(steps);
  }
  const incomplete = initialNumSteps !== null &&
    (tail.lastStepIndex === null || initialNumSteps > tail.lastStepIndex + 1);
  return { steps, matched: tail.matched && !incomplete };
}

function waitMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function emptyHostIdleWakeups() {
  return { count: 0, coldMissCount: 0, estimatedInputTokens: 0, estimatedCostUsd: 0, latestAt: null };
}
