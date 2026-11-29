/**
 * Deterministic 2D Visual Essay Timeline & Retention Pacing Engine.
 * Converts voiceover transcript cues into frame-accurate 60fps motion states
 * (typography callouts, nutrient bioavailability comparisons, timelines, metaphors).
 */

export function parseTimecodeSec(raw) {
  const m = String(raw || "").trim().match(/^(\d{1,2}):(\d{2})(?:\.(\d+))?$/);
  if (!m) throw new Error(`Invalid timecode: ${raw}`);
  const mins = Number(m[1]);
  const secs = Number(m[2]);
  const frac = m[3] ? Number(`0.${m[3]}`) : 0;
  if (secs >= 60) throw new Error(`Seconds out of range in timecode: ${raw}`);
  return mins * 60 + secs + frac;
}

export function easeOutCubic(t) {
  const clamped = Math.max(0, Math.min(1, Number(t) || 0));
  return 1 - Math.pow(1 - clamped, 3);
}

export function validateEssayTimeline(scenes, maxHoldSec = 10) {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new Error("Timeline must contain at least one scene");
  }
  const issues = [];
  let prevEnd = 0;
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const start = parseTimecodeSec(s.start);
    const end = parseTimecodeSec(s.end);
    if (end <= start) {
      issues.push({ index: i, id: s.id, code: "NON_POSITIVE_DURATION" });
    }
    if (Math.abs(start - prevEnd) > 0.05) {
      issues.push({ index: i, id: s.id, code: start < prevEnd ? "SCENE_OVERLAP" : "TIMELINE_GAP" });
    }
    const beats = Array.isArray(s.beats) && s.beats.length > 0 ? s.beats.length : 1;
    const avgHold = (end - start) / beats;
    if (avgHold > maxHoldSec) {
      issues.push({ index: i, id: s.id, code: "STATIC_HOLD_EXCEEDS_PACING_TARGET", avgHoldSec: Number(avgHold.toFixed(2)) });
    }
    prevEnd = end;
  }
  return {
    valid: issues.length === 0,
    totalDurationSec: Number(prevEnd.toFixed(2)),
    sceneCount: scenes.length,
    issues,
  };
}

export function evaluateFrameState(scenes, timeSec, fps = 60) {
  const t = Math.max(0, Number(timeSec) || 0);
  let active = scenes[scenes.length - 1];
  let sceneIndex = scenes.length - 1;
  for (let i = 0; i < scenes.length; i++) {
    const start = parseTimecodeSec(scenes[i].start);
    const end = parseTimecodeSec(scenes[i].end);
    if (t >= start && t < end) {
      active = scenes[i];
      sceneIndex = i;
      break;
    }
  }
  const start = parseTimecodeSec(active.start);
  const end = parseTimecodeSec(active.end);
  const dur = Math.max(0.001, end - start);
  const localProgress = Math.max(0, Math.min(1, (t - start) / dur));
  const enterEase = easeOutCubic(Math.min(1, (t - start) / 0.65));

  return {
    frameNumber: Math.round(t * fps),
    timeSec: Number(t.toFixed(3)),
    sceneIndex,
    sceneId: active.id,
    layout: active.layout,
    headline: active.headline,
    voiceover: active.voiceover,
    localProgress: Number(localProgress.toFixed(4)),
    enterEase: Number(enterEase.toFixed(4)),
    metrics: (active.metrics || []).map((m, idx) => {
      const stagger = idx * 0.14;
      const barT = easeOutCubic((localProgress - stagger) / Math.max(0.2, 0.55 - stagger));
      return {
        label: m.label,
        targetValue: m.value,
        unit: m.unit || "%",
        renderedValue: Number((m.value * barT).toFixed(1)),
      };
    }),
  };
}

export const SAMPLE_60S_SCRIPT = [
  {
    id: "hook-label-myth",
    start: "00:00",
    end: "00:14",
    layout: "split-metaphor",
    headline: "Why the Nutrition Label Only Tells Half the Story",
    voiceover: "Two foods can list the exact same milligrams of iron or calcium on the label, yet deliver wildly different amounts into your bloodstream.",
    beats: ["label_card_in", "bloodstream_arrow_split"],
    metrics: [
      { label: "Printed Label Dose", value: 100, unit: "% listed" },
      { label: "Actual Absorbed Share", value: 28, unit: "% absorbed" }
    ]
  },
  {
    id: "food-matrix-eggs",
    start: "00:14",
    end: "00:30",
    layout: "bar-comparison",
    headline: "The Food Matrix Effect: Carotenoids & Dietary Lipids",
    voiceover: "Take whole eggs versus raw greens alone: natural yolk lipids form micelles that multiply lutein and zeaxanthin uptake without changing total intake.",
    beats: ["raw_greens_bar", "lipid_micelle_callout", "whole_egg_multiplier"],
    metrics: [
      { label: "Raw Greens (0g Fat)", value: 18, unit: "% relative uptake" },
      { label: "Greens + Whole Egg Lipids", value: 76, unit: "% relative uptake" }
    ]
  },
  {
    id: "inhibitors-vs-cofactors",
    start: "00:30",
    end: "00:46",
    layout: "timeline-flow",
    headline: "Binders vs. Cofactors Inside One Meal",
    voiceover: "Phytates and oxalates act like molecular locks on non-heme minerals, while vitamin C and gentle heat open those locks before digestion ends.",
    beats: ["phytate_lock", "vit_c_key", "net_uptake_shift"],
    metrics: [
      { label: "Unsoaked Legume Iron", value: 7, unit: "% absorbed" },
      { label: "Paired with 75mg Vitamin C", value: 24, unit: "% absorbed" }
    ]
  },
  {
    id: "practical-takeaway",
    start: "00:46",
    end: "01:00",
    layout: "summary-card",
    headline: "Stop Counting Isolated Nutrients — Pair the Matrix",
    voiceover: "Instead of chasing mega-dose numbers on a chart, pair fat-soluble nutrients with whole-food fats and plant minerals with organic acids.",
    beats: ["pairing_rule_1", "pairing_rule_2"],
    metrics: [
      { label: "Fat-Soluble + Whole Lipids", value: 88, unit: "% retention score" },
      { label: "Non-Heme + Vitamin C", value: 82, unit: "% retention score" }
    ]
  }
];
