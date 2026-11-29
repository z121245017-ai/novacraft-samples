import test from "node:test";
import assert from "node:assert/strict";
import {
  SAMPLE_60S_SCRIPT,
  easeOutCubic,
  evaluateFrameState,
  parseTimecodeSec,
  validateEssayTimeline,
} from "./essay_timeline.mjs";

test("parseTimecodeSec parses MM:SS and fractional seconds", () => {
  assert.equal(parseTimecodeSec("00:00"), 0);
  assert.equal(parseTimecodeSec("01:00"), 60);
  assert.equal(parseTimecodeSec("00:14.5"), 14.5);
  assert.throws(() => parseTimecodeSec("00:75"), /Seconds out of range/);
});

test("easeOutCubic clamps strictly within [0, 1]", () => {
  assert.equal(easeOutCubic(-2), 0);
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.equal(easeOutCubic(5), 1);
  assert.ok(easeOutCubic(0.5) > 0.8);
});

test("SAMPLE_60S_SCRIPT passes gap-free continuity and <=8s beat pacing", () => {
  const report = validateEssayTimeline(SAMPLE_60S_SCRIPT, 8.5);
  assert.equal(report.valid, true);
  assert.equal(report.totalDurationSec, 60);
  assert.equal(report.sceneCount, 4);
  assert.deepEqual(report.issues, []);
});

test("validateEssayTimeline catches timeline gaps and static hold violations", () => {
  const broken = [
    { id: "s1", start: "00:00", end: "00:15", beats: ["single_hold"] },
    { id: "s2", start: "00:18", end: "00:25", beats: ["a", "b"] },
  ];
  const report = validateEssayTimeline(broken, 10);
  assert.equal(report.valid, false);
  const codes = report.issues.map((x) => x.code);
  assert.ok(codes.includes("STATIC_HOLD_EXCEEDS_PACING_TARGET"));
  assert.ok(codes.includes("TIMELINE_GAP"));
});

test("evaluateFrameState produces deterministic 60fps interpolated bar metrics", () => {
  const fStart = evaluateFrameState(SAMPLE_60S_SCRIPT, 14.0, 60);
  assert.equal(fStart.sceneId, "food-matrix-eggs");
  assert.equal(fStart.frameNumber, 840);
  assert.equal(fStart.metrics[0].renderedValue, 0);

  const fMid = evaluateFrameState(SAMPLE_60S_SCRIPT, 26.0, 60);
  assert.equal(fMid.sceneId, "food-matrix-eggs");
  assert.equal(fMid.metrics[0].renderedValue, 18);
  assert.equal(fMid.metrics[1].renderedValue, 76);
});
