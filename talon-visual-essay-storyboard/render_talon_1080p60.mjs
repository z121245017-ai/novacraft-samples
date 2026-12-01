#!/usr/bin/env node
/**
 * Deterministic 1920x1080 @ 60fps 2D Nutrition Visual Essay Renderer
 * Tailored for voiceover-driven educational essays (zero camera footage).
 *
 * Pipeline:
 * 1. Synthesizes English narration cues via macOS `say` (Samantha) + subtle ambient synth bed
 * 2. Two-pass linear EBU R128 loudness calibration to exact -16.0 LUFS (True Peak <= -1.5 dBTP)
 * 3. Drives a 1920x1080 HTML5 Canvas 2D engine frame-by-frame (2,880 frames @ 60fps) via headless Chromium CDP
 * 4. Encodes H.264 (yuv420p, 60fps) + 48kHz stereo AAC MP4 with +faststart
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FPS = 60;
const DURATION_SEC = 48;
const TOTAL_FRAMES = FPS * DURATION_SEC; // 2880 frames
const WIDTH = 1920;
const HEIGHT = 1080;
const SAMPLE_RATE = 48000;

function resolveOutPaths(argv) {
  const outs = [path.join(__dirname, "talon_nutrition_2d_sample_1080p60.mp4")];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out" && argv[i + 1]) {
      outs.push(path.resolve(argv[i + 1]));
      i += 1;
    }
  }
  return outs;
}

function findBinary(envKey, candidates) {
  const list = [process.env[envKey], ...candidates].filter(Boolean);
  for (const c of list) {
    if (c.includes("/")) {
      if (fs.existsSync(c)) return c;
    } else {
      const r = spawnSync("which", [c], { encoding: "utf8" });
      if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
    }
  }
  throw new Error(`Required binary not found (${envKey})`);
}

const CHROME_BIN = findBinary("CHROME_PATH", [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "google-chrome",
  "chromium",
]);
const FFMPEG_BIN = findBinary("FFMPEG_PATH", [
  "/opt/homebrew/bin/ffmpeg",
  "/usr/local/bin/ffmpeg",
  "ffmpeg",
]);

const VOICE_CUES = [
  {
    id: "c1_hook",
    startSec: 0.35,
    maxEndSec: 3.85,
    scene: 1,
    caption: "Label protein grams rarely equal absorbed amino acids.",
    text: "Label protein grams rarely equal absorbed amino acids.",
  },
  {
    id: "c2_diaas",
    startSec: 4.15,
    maxEndSec: 11.75,
    scene: 1,
    caption: "DIAAS bioavailability: Whole Egg 1.13 · Whey 1.09 · Pea 0.82 · Wheat Gluten 0.25",
    text: "By DIAAS score, whole eggs hit one point one three and whey one point zero nine, while pea scores zero point eight two and gluten zero point two five.",
  },
  {
    id: "c3_curve1",
    startSec: 12.40,
    maxEndSec: 19.55,
    scene: 2,
    caption: "Fast-absorbing whey spikes plasma leucine at 1h to trigger muscle protein synthesis.",
    text: "Digestion kinetics then shape your five-hour plasma leucine curve. Fast whey spikes sharply at hour one to trigger synthesis.",
  },
  {
    id: "c4_curve2",
    startSec: 19.95,
    maxEndSec: 26.85,
    scene: 2,
    caption: "Whole eggs & micellar casein hold a steady 3h–5h anti-catabolic amino floor.",
    text: "Meanwhile, whole eggs and micellar casein release steadily through hours three to five, holding an anti-catabolic floor.",
  },
  {
    id: "c5_tier1",
    startSec: 28.40,
    maxEndSec: 38.65,
    scene: 3,
    caption: "S-Tier: Whole Eggs & Whey Isolate · A-Tier: 0% Greek Yogurt & Wild Salmon",
    text: "Scoring usable protein per hundred calories alongside micronutrients builds our tier list: whole eggs and whey isolate take S-tier, with Greek yogurt and wild salmon in A-tier.",
  },
  {
    id: "c6_tier2",
    startSec: 39.05,
    maxEndSec: 45.60,
    scene: 3,
    caption: "B-Tier: Blended Plant Proteins · C-Tier: Standalone Collagen & Unblended Gluten",
    text: "Blended plant proteins land in B-tier, while standalone collagen and unblended wheat gluten stay in C-tier.",
  },
];

const UI_CUE_TICKS = [
  // Scene 1 bar reveals
  { sec: 1.15, freq: 587.33, gain: 0.055 },
  { sec: 2.35, freq: 659.25, gain: 0.055 },
  { sec: 3.55, freq: 523.25, gain: 0.050 },
  { sec: 4.75, freq: 440.00, gain: 0.050 },
  // Scene 2 metabolic milestones
  { sec: 15.20, freq: 783.99, gain: 0.065 },
  { sec: 19.80, freq: 659.25, gain: 0.055 },
  { sec: 22.80, freq: 880.00, gain: 0.065 },
  // Scene 3 Tier List card snaps (8 cards)
  { sec: 29.60, freq: 783.99, gain: 0.060 },
  { sec: 31.20, freq: 880.00, gain: 0.060 },
  { sec: 32.90, freq: 659.25, gain: 0.055 },
  { sec: 34.60, freq: 739.99, gain: 0.055 },
  { sec: 36.50, freq: 587.33, gain: 0.050 },
  { sec: 38.30, freq: 659.25, gain: 0.050 },
  { sec: 40.20, freq: 493.88, gain: 0.048 },
  { sec: 41.90, freq: 440.00, gain: 0.048 },
];

function trimSilence(samples, threshold = 0.0035) {
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start += 1;
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end -= 1;
  const pad = Math.floor(0.025 * SAMPLE_RATE);
  start = Math.max(0, start - pad);
  end = Math.min(samples.length, end + pad);
  return samples.subarray(start, end);
}

function synthesizeCuePcm(tmpDir, cue) {
  const budgetSec = cue.maxEndSec - cue.startSec - 0.12;
  let rate = 184;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const aiffPath = path.join(tmpDir, `${cue.id}_${rate}.aiff`);
    const rawPath = path.join(tmpDir, `${cue.id}_${rate}.f32`);
    const sRes = spawnSync("say", ["-v", "Samantha", "-r", String(rate), "-o", aiffPath, cue.text]);
    if (sRes.status !== 0) {
      spawnSync("say", ["-r", String(rate), "-o", aiffPath, cue.text]);
    }
    spawnSync(FFMPEG_BIN, [
      "-y", "-v", "error",
      "-i", aiffPath,
      "-af", "highpass=f=85,lowpass=f=11500,acompressor=threshold=-19dB:ratio=2.4:attack=8:release=90:makeup=1.5",
      "-ar", String(SAMPLE_RATE),
      "-ac", "1",
      "-f", "f32le",
      rawPath,
    ]);
    if (fs.existsSync(rawPath)) {
      const buf = fs.readFileSync(rawPath);
      const raw = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
      const trimmed = trimSilence(raw);
      const dur = trimmed.length / SAMPLE_RATE;
      if (dur <= budgetSec || attempt === 3) {
        console.log(`  [VO] ${cue.id} @ rate=${rate}: ${dur.toFixed(2)}s (window ${budgetSec.toFixed(2)}s)`);
        return { samples: trimmed, durationSec: dur };
      }
    }
    rate += 12;
  }
  throw new Error(`Failed to synthesize speech for ${cue.id}`);
}

function writeStereoWav16(wavPath, left, right) {
  const totalSamples = left.length;
  const dataBytes = totalSamples * 4;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataBytes, 40);

  const pcm16 = Buffer.alloc(dataBytes);
  for (let i = 0; i < totalSamples; i += 1) {
    const cl = Math.max(-0.96, Math.min(0.96, left[i]));
    const cr = Math.max(-0.96, Math.min(0.96, right[i]));
    pcm16.writeInt16LE(Math.round(cl * 32767), i * 4);
    pcm16.writeInt16LE(Math.round(cr * 32767), i * 4 + 2);
  }
  fs.writeFileSync(wavPath, Buffer.concat([header, pcm16]));
}

function buildCalibratedMasterWav(tmpDir) {
  const totalSamples = SAMPLE_RATE * DURATION_SEC;
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const voiceEnv = new Float32Array(totalSamples);
  const cueTimings = [];

  for (const cue of VOICE_CUES) {
    const { samples, durationSec } = synthesizeCuePcm(tmpDir, cue);
    const startIdx = Math.floor(cue.startSec * SAMPLE_RATE);
    const fadeLen = Math.min(Math.floor(0.018 * SAMPLE_RATE), Math.floor(samples.length / 4));
    let peak = 0.001;
    for (let i = 0; i < samples.length; i += 1) {
      if (Math.abs(samples[i]) > peak) peak = Math.abs(samples[i]);
    }
    const normGain = 0.56 / peak;
    for (let i = 0; i < samples.length && startIdx + i < totalSamples; i += 1) {
      let g = normGain;
      if (i < fadeLen) g *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeLen));
      if (i > samples.length - fadeLen) g *= 0.5 * (1 - Math.cos((Math.PI * (samples.length - i)) / fadeLen));
      const v = samples[i] * g;
      left[startIdx + i] += v;
      right[startIdx + i] += v;
      voiceEnv[startIdx + i] = 1.0;
    }
    cueTimings.push({
      startSec: cue.startSec,
      endSec: Number((cue.startSec + durationSec).toFixed(3)),
      caption: cue.caption,
    });
  }

  // Smooth sidechain envelope for warm documentary synth pad
  const smoothEnv = new Float32Array(totalSamples);
  let env = 0;
  const atk = Math.exp(-1 / (0.045 * SAMPLE_RATE));
  const rel = Math.exp(-1 / (0.28 * SAMPLE_RATE));
  for (let i = 0; i < totalSamples; i += 1) {
    const target = voiceEnv[i];
    env = target > env ? atk * env + (1 - atk) * target : rel * env + (1 - rel) * target;
    smoothEnv[i] = env;
  }

  // Calm documentary warm pad (no harsh frequencies, soft silent breather at 26.9s - 28.2s)
  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    const freqs =
      t < 12.0
        ? [130.81, 196.00, 246.94, 293.66] // Cmaj9 warm foundation
        : t < 28.0
          ? [110.00, 164.81, 220.00, 261.63] // Am7 analytical flow
          : [146.83, 220.00, 293.66, 369.99]; // Dmaj resolve for Tier List

    let padL = 0;
    let padR = 0;
    for (let k = 0; k < freqs.length; k += 1) {
      const f = freqs[k];
      const det = k % 2 === 0 ? 1.0012 : 0.9988;
      const lfo = 0.8 + 0.2 * Math.sin(2 * Math.PI * (0.09 + k * 0.02) * t + k);
      padL += Math.sin(2 * Math.PI * f * t) * lfo * 0.22;
      padR += Math.sin(2 * Math.PI * f * det * t + 0.35) * lfo * 0.22;
    }

    let bgGain = 0.085 * (1.0 - 0.68 * smoothEnv[i]);
    // Gentle breather right before Tier List transition
    if (t >= 26.9 && t <= 28.25) {
      const dip =
        t < 27.15
          ? 1.0 - (t - 26.9) / 0.25
          : t > 28.0
            ? (t - 28.0) / 0.25
            : 0.15;
      bgGain *= Math.max(0.15, dip);
    }
    if (t < 0.35) bgGain *= t / 0.35;
    if (t > DURATION_SEC - 0.85) bgGain *= Math.max(0, (DURATION_SEC - t) / 0.85);

    left[i] += padL * bgGain;
    right[i] += padR * bgGain;
  }

  // Subtle marimba-like harmonic ticks on bar/node/card reveals
  for (const ev of UI_CUE_TICKS) {
    const startIdx = Math.floor(ev.sec * SAMPLE_RATE);
    const len = Math.floor(0.16 * SAMPLE_RATE);
    for (let i = 0; i < len && startIdx + i < totalSamples; i += 1) {
      const u = i / SAMPLE_RATE;
      const envTick = Math.sin(Math.min(1, u / 0.006) * (Math.PI / 2)) * Math.exp(-u * 26);
      const tone =
        (Math.sin(2 * Math.PI * ev.freq * u) + 0.25 * Math.sin(2 * Math.PI * ev.freq * 2 * u)) *
        envTick *
        ev.gain;
      left[startIdx + i] += tone * 0.95;
      right[startIdx + i] += tone * 1.05;
    }
  }

  const rawWav = path.join(tmpDir, "master_raw.wav");
  writeStereoWav16(rawWav, left, right);

  // Two-pass linear EBU R128 calibration to exact -16.0 LUFS
  const pass1 = spawnSync(
    FFMPEG_BIN,
    ["-nostats", "-i", rawWav, "-filter_complex", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8" }
  );
  const stderr1 = String(pass1.stderr || "");
  const matchI = [...stderr1.matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)];
  const measuredI = matchI.length > 0 ? Number(matchI[matchI.length - 1][1]) : -18.5;
  const gainDb = Number((-16.0 - measuredI).toFixed(2));
  console.log(`  [Audio] Pass-1 EBU R128 measured I = ${measuredI.toFixed(2)} LUFS -> applying linear ${gainDb >= 0 ? "+" : ""}${gainDb} dB`);

  const normWav = path.join(tmpDir, "master_16lufs.wav");
  const pass2 = spawnSync(
    FFMPEG_BIN,
    [
      "-y", "-v", "error",
      "-i", rawWav,
      "-af", `volume=${gainDb}dB,alimiter=limit=-1.5dB:level=false:attack=5:release=50,aresample=48000`,
      "-c:a", "pcm_s16le",
      normWav,
    ],
    { encoding: "utf8" }
  );
  if (pass2.status !== 0) {
    throw new Error(`Audio calibration failed: ${pass2.stderr}`);
  }
  return { normWav, cueTimings };
}

function launchHeadlessChrome(userDataDir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      CHROME_BIN,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--mute-audio",
        "--no-first-run",
        "--no-default-browser-check",
        `--window-size=${WIDTH},${HEIGHT}`,
        "--force-device-scale-factor=1",
        `--user-data-dir=${userDataDir}`,
        "--remote-debugging-port=0",
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let stderr = "";
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) resolve({ proc, wsUrl: m[1] });
    });
    proc.on("error", reject);
    setTimeout(() => reject(new Error(`Chrome launch timeout: ${stderr}`)), 12000);
  });
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

function buildStageHtml(cueTimings) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background: #14181F;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif;
  }
  canvas {
    display: block;
    width: 1920px;
    height: 1080px;
  }
</style>
</head>
<body>
<canvas id="stage" width="1920" height="1080"></canvas>
<script>
const CUES = ${JSON.stringify(cueTimings)};
const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d", { alpha: false });

const W = 1920;
const H = 1080;
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif';

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function easeOutCubic(x) { const t = clamp(x, 0, 1); return 1 - Math.pow(1 - t, 3); }
function easeInOutCubic(x) {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function easeOutBack(x) {
  const t = clamp(x, 0, 1);
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function rrect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function fillRRect(x, y, w, h, r, fill, stroke, lineW = 1) {
  rrect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineW; ctx.stroke(); }
}

function drawBackground(t) {
  // Warm slate eye-friendly base (#14181F)
  ctx.fillStyle = "#14181F";
  ctx.fillRect(0, 0, W, H);

  // Gentle ambient lighting gradients (anti-banding + subtle life)
  const gx = 960 + Math.sin(t * 0.45) * 90;
  const gy = 260 + Math.cos(t * 0.35) * 40;
  const g1 = ctx.createRadialGradient(gx, gy, 40, gx, gy, 920);
  g1.addColorStop(0, "rgba(56, 189, 248, 0.055)");
  g1.addColorStop(0.6, "rgba(52, 211, 153, 0.022)");
  g1.addColorStop(1, "rgba(20, 24, 31, 0)");
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, H);

  // Drifting subtle architectural grid (prevents static frame holds without distraction)
  const driftX = (t * 8) % 64;
  const driftY = (t * 5) % 64;
  ctx.strokeStyle = "rgba(226, 232, 240, 0.026)";
  ctx.lineWidth = 1;
  for (let x = -64 + driftX; x < W + 64; x += 64) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = -64 + driftY; y < H + 64; y += 64) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
}

function drawTopBar(t) {
  const sceneIdx = t < 12 ? 0 : t < 28 ? 1 : 2;
  const chapters = [
    { num: "01", label: "DIAAS BIOAVAILABILITY", start: 0, end: 12, color: "#34D399" },
    { num: "02", label: "5H LEUCINE KINETICS", start: 12, end: 28, color: "#38BDF8" },
    { num: "03", label: "PROTEIN TIER LIST (S–C)", start: 28, end: 48, color: "#F59E0B" }
  ];

  // Left brand/topic badge
  fillRRect(84, 38, 396, 44, 22, "#1C222D", "rgba(226,232,240,0.10)", 1.2);
  ctx.beginPath();
  ctx.arc(110, 60, 6, 0, Math.PI * 2);
  ctx.fillStyle = chapters[sceneIdx].color;
  ctx.fill();

  ctx.fillStyle = "#E2E8F0";
  ctx.font = "700 15px " + FONT;
  ctx.textAlign = "left";
  ctx.fillText("EVIDENCE-BASED NUTRITION · 2D ESSAY", 128, 65);

  // Right segmented chapter progress bars
  let cx = 1036;
  chapters.forEach((ch, idx) => {
    const w = 256;
    const active = idx === sceneIdx;
    const fillFrac = clamp((t - ch.start) / (ch.end - ch.start), 0, 1);
    fillRRect(cx, 38, w, 44, 12, active ? "#1F2735" : "#181E28", active ? "rgba(226,232,240,0.16)" : "rgba(226,232,240,0.06)", 1);

    // Bottom progress underline inside pill
    fillRRect(cx + 12, 72, w - 24, 4, 2, "rgba(255,255,255,0.08)");
    if (fillFrac > 0) {
      fillRRect(cx + 12, 72, Math.max(4, (w - 24) * fillFrac), 4, 2, ch.color);
    }

    ctx.fillStyle = active ? "#F8FAFC" : "#64748B";
    ctx.font = (active ? "700 " : "600 ") + "13.5px " + FONT;
    ctx.fillText(ch.num + " · " + ch.label, cx + 14, 59);
    cx += w + 16;
  });
}

function drawCaptionBar(t) {
  let active = null;
  for (const c of CUES) {
    if (t >= c.startSec - 0.12 && t <= c.endSec + 0.28) {
      active = c;
      break;
    }
  }
  if (!active) return;

  const fadeIn = easeOutCubic((t - (active.startSec - 0.12)) / 0.22);
  const fadeOut = easeOutCubic(((active.endSec + 0.28) - t) / 0.24);
  const alpha = clamp(Math.min(fadeIn, fadeOut), 0, 1);
  if (alpha <= 0.02) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  fillRRect(210, 984, 1500, 58, 14, "rgba(24, 30, 40, 0.94)", "rgba(226, 232, 240, 0.12)", 1.2);
  const accent = t < 12 ? "#34D399" : t < 28 ? "#38BDF8" : "#F59E0B";
  fillRRect(224, 998, 5, 30, 2.5, accent);

  ctx.fillStyle = "#F8FAFC";
  ctx.font = "600 24px " + FONT;
  ctx.textAlign = "center";
  ctx.fillText(active.caption, 968, 1021);
  ctx.restore();
}

// ============================================================================
// SCENE 1 (0.0s - 12.0s): DIAAS BIOAVAILABILITY HORIZONTAL BARS + SCOOP METAPHOR
// ============================================================================
function drawScene1(t) {
  const enter = easeOutCubic(t / 0.65);
  const exit = t > 11.45 ? 1 - easeInOutCubic((t - 11.45) / 0.55) : 1;
  const alpha = clamp(enter * exit, 0, 1);
  const yShift = (1 - enter) * 24 - (1 - exit) * 18;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(0, yShift);

  // Headline & Subtitle
  ctx.textAlign = "left";
  ctx.fillStyle = "#F8FAFC";
  ctx.font = "800 47px " + FONT;
  ctx.fillText('25g on the Nutrition Label  ≠  25g Usable Amino Acids', 84, 148);

  ctx.fillStyle = "#94A3B8";
  ctx.font = "500 22px " + FONT;
  ctx.fillText("FAO Digestible Indispensable Amino Acid Score (DIAAS) — Ileal Amino Acid Absorption vs. Printed Grams", 84, 188);

  // Left Main Card: Horizontal Bar Comparison
  const cardX = 84, cardY = 218, cardW = 1176, cardH = 736;
  fillRRect(cardX, cardY, cardW, cardH, 20, "#1B212B", "rgba(226,232,240,0.09)", 1.5);

  ctx.fillStyle = "#CBD5E1";
  ctx.font = "700 20px " + FONT;
  ctx.fillText("DIAAS SCORE BY PROTEIN SOURCE (1.00 = COMPLETE ESSENTIAL AMINO REFERENCE)", cardX + 34, cardY + 46);

  const barLeft = cardX + 34;
  const barTrackW = 860;
  const maxScale = 1.25;
  const refX = barLeft + (1.00 / maxScale) * barTrackW;

  const items = [
    {
      name: "Whole Egg",
      sub: "Complete Yolk Lipid Matrix · High Digestibility",
      score: 1.13,
      color: "#34D399",
      badge: "+13% Above Reference",
      delay: 0.95
    },
    {
      name: "Whey Protein Isolate",
      sub: "11% Leucine Share · Rapid Ileal Clearance",
      score: 1.09,
      color: "#38BDF8",
      badge: "Complete Dairy Isolate",
      delay: 2.15
    },
    {
      name: "Pea Protein Isolate",
      sub: "Clean Plant Isolate · Mild Methionine Dip",
      score: 0.82,
      color: "#F59E0B",
      badge: "82% Net Tissue Score",
      delay: 3.35
    },
    {
      name: "Wheat Gluten (Seitan)",
      sub: "Unblended Grain Protein · Severe Lysine Deficit",
      score: 0.25,
      color: "#FB7185",
      badge: "Bottleneck: Lysine (-75%)",
      delay: 4.55
    }
  ];

  items.forEach((it, idx) => {
    const rowY = cardY + 78 + idx * 154;
    const grow = easeOutCubic((t - it.delay) / 1.85);
    const val = it.score * grow;

    fillRRect(barLeft, rowY, cardW - 68, 136, 14, "#212836", "rgba(255,255,255,0.05)", 1);

    // Source Title + Sub
    ctx.textAlign = "left";
    ctx.fillStyle = "#F1F5F9";
    ctx.font = "700 26px " + FONT;
    ctx.fillText(it.name, barLeft + 24, rowY + 42);

    ctx.fillStyle = "#94A3B8";
    ctx.font = "500 17px " + FONT;
    ctx.fillText(it.sub, barLeft + 24, rowY + 68);

    // Badge pill
    const badgeAlpha = easeOutCubic((t - (it.delay + 1.0)) / 0.55);
    if (badgeAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha *= badgeAlpha;
      fillRRect(barLeft + 610, rowY + 20, 238, 34, 17, "rgba(15,23,42,0.65)", it.color, 1.2);
      ctx.fillStyle = it.color;
      ctx.font = "700 15px " + FONT;
      ctx.textAlign = "center";
      ctx.fillText(it.badge, barLeft + 729, rowY + 42);
      ctx.restore();
    }

    // Track & Animated Bar
    const trackX = barLeft + 24;
    const trackY = rowY + 88;
    fillRRect(trackX, trackY, barTrackW, 28, 14, "#14181F");

    const fillW = Math.max(14, (val / maxScale) * barTrackW);
    if (grow > 0.01) {
      const grad = ctx.createLinearGradient(trackX, 0, trackX + fillW, 0);
      grad.addColorStop(0, it.color + "CC");
      grad.addColorStop(1, it.color);
      fillRRect(trackX, trackY, fillW, 28, 14, grad);

      // Subtle animated specular shimmer at bar tip
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.2 + idx);
      ctx.beginPath();
      ctx.arc(trackX + fillW - 10, trackY + 14, 5 + pulse * 2, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.fill();
    }

    // Tabular Numeric Score on Right
    ctx.textAlign = "right";
    ctx.fillStyle = it.color;
    ctx.font = "800 42px " + FONT;
    ctx.fillText(val.toFixed(2), cardX + cardW - 58, rowY + 92);
    ctx.fillStyle = "#64748B";
    ctx.font = "600 14px " + FONT;
    ctx.fillText("DIAAS", cardX + cardW - 58, rowY + 116);
  });

  // 1.00 Reference Dashed Vertical Line
  const refLineX = barLeft + 24 + (1.00 / maxScale) * barTrackW;
  ctx.save();
  ctx.strokeStyle = "rgba(250, 204, 21, 0.72)";
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 6]);
  ctx.beginPath();
  ctx.moveTo(refLineX, cardY + 70);
  ctx.lineTo(refLineX, cardY + cardH - 22);
  ctx.stroke();
  ctx.setLineDash([]);
  fillRRect(refLineX - 78, cardY + cardH - 40, 156, 26, 13, "#2A2618", "#FACC15", 1);
  ctx.fillStyle = "#FDE047";
  ctx.font = "700 13px " + FONT;
  ctx.textAlign = "center";
  ctx.fillText("1.00 COMPLETE REF", refLineX, cardY + cardH - 22);
  ctx.restore();

  // Right Visual Metaphor Panel: "Same 25g Scoop" Reality Check
  const rightX = 1288, rightY = 218, rightW = 548, rightH = 736;
  fillRRect(rightX, rightY, rightW, rightH, 20, "#1B212B", "rgba(226,232,240,0.09)", 1.5);

  ctx.textAlign = "left";
  ctx.fillStyle = "#F1F5F9";
  ctx.font = "700 24px " + FONT;
  ctx.fillText("VISUAL METAPHOR: SAME 25g SERVING", rightX + 32, rightY + 48);
  ctx.fillStyle = "#94A3B8";
  ctx.font = "500 17px " + FONT;
  ctx.fillText("Usable muscle synthesis blocks vs. oxidized surplus", rightX + 32, rightY + 78);

  // Two cylinder/column metaphors side by side
  const cols = [
    { title: "Whey / Egg", printed: 25, usable: 25.0, color: "#34D399", x: rightX + 66, delay: 2.2 },
    { title: "Gluten Alone", printed: 25, usable: 6.3, color: "#FB7185", x: rightX + 308, delay: 5.0 }
  ];

  cols.forEach((c, idx) => {
    const boxY = rightY + 118;
    const boxW = 174;
    const boxH = 380;
    fillRRect(c.x, boxY, boxW, boxH, 16, "#14181F", "rgba(255,255,255,0.10)", 1.5);

    // 10 block segments representing 25g (2.5g per block)
    const reveal = easeOutCubic((t - c.delay) / 1.6);
    const activeBlocks = (c.usable / 25) * 10 * reveal;

    for (let b = 0; b < 10; b += 1) {
      const by = boxY + boxH - 16 - (b + 1) * 34;
      const fillAmt = clamp(activeBlocks - b, 0, 1);
      if (fillAmt > 0.05) {
        ctx.save();
        ctx.globalAlpha *= fillAmt;
        fillRRect(c.x + 16, by, boxW - 32, 28, 7, c.color);
        ctx.restore();
      } else {
        // Dashed hollow unutilized amino block
        ctx.save();
        ctx.strokeStyle = "rgba(148,163,184,0.25)";
        ctx.setLineDash([4, 4]);
        rrect(c.x + 16, by, boxW - 32, 28, 7);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.textAlign = "center";
    ctx.fillStyle = "#E2E8F0";
    ctx.font = "700 21px " + FONT;
    ctx.fillText(c.title, c.x + boxW / 2, boxY + boxH + 36);

    const shownUsable = (c.usable * reveal).toFixed(1);
    ctx.fillStyle = c.color;
    ctx.font = "800 30px " + FONT;
    ctx.fillText(shownUsable + "g net", c.x + boxW / 2, boxY + boxH + 72);
    ctx.fillStyle = "#64748B";
    ctx.font = "500 15px " + FONT;
    ctx.fillText("of 25g label dose", c.x + boxW / 2, boxY + boxH + 96);
  });

  // Bottom callout card inside right panel + live differential meter (7.0s - 11.5s)
  const gapPop = easeOutCubic((t - 6.8) / 0.8);
  ctx.save();
  ctx.globalAlpha *= clamp(gapPop, 0, 1);
  fillRRect(rightX + 32, rightY + 624, rightW - 64, 92, 14, "#232B3A", "rgba(52,211,153,0.40)", 1.3);
  ctx.textAlign = "left";
  ctx.fillStyle = "#34D399";
  ctx.font = "800 22px " + FONT;
  ctx.fillText("4.5× Bioavailability Spread", rightX + 52, rightY + 656);
  ctx.fillStyle = "#CBD5E1";
  ctx.font = "500 16px " + FONT;
  ctx.fillText("Pair grain proteins w/ lysine-rich legumes or dairy.", rightX + 52, rightY + 682);

  // Live animated synthesis comparison sweep bar so hold stays dynamically alive
  const sweepFrac = 0.5 + 0.5 * Math.sin((t - 6.8) * 2.6);
  fillRRect(rightX + 52, rightY + 696, rightW - 104, 8, 4, "#14181F");
  fillRRect(rightX + 52, rightY + 696, 80 + (rightW - 196) * sweepFrac, 8, 4, "#34D399");
  ctx.restore();

  // Subtle traveling reference scanband across DIAAS bars after t = 6.5s
  if (t > 6.5) {
    const scanP = ((t - 6.5) * 0.32) % 1;
    const sx = barLeft + 24 + scanP * barTrackW;
    const sGrad = ctx.createLinearGradient(sx - 60, 0, sx + 60, 0);
    sGrad.addColorStop(0, "rgba(56,189,248,0)");
    sGrad.addColorStop(0.5, "rgba(56,189,248,0.12)");
    sGrad.addColorStop(1, "rgba(56,189,248,0)");
    ctx.fillStyle = sGrad;
    ctx.fillRect(sx - 60, cardY + 78, 120, cardH - 120);
  }

  ctx.restore();
}

// ============================================================================
// SCENE 2 (12.0s - 28.0s): 0h -> 5h PLASMA LEUCINE ABSORPTION CURVE
// ============================================================================
function sampleCurve(points, hour) {
  if (hour <= points[0][0]) return points[0][1];
  for (let i = 0; i < points.length - 1; i += 1) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (hour >= x0 && hour <= x1) {
      const u = (hour - x0) / (x1 - x0);
      const s = u * u * (3 - 2 * u); // smoothstep interpolation
      return y0 + (y1 - y0) * s;
    }
  }
  return points[points.length - 1][1];
}

function drawScene2(t) {
  const local = t - 12.0;
  const enter = easeOutCubic(local / 0.65);
  const exit = t > 27.45 ? 1 - easeInOutCubic((t - 27.45) / 0.55) : 1;
  const alpha = clamp(enter * exit, 0, 1);
  const yShift = (1 - enter) * 24 - (1 - exit) * 18;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(0, yShift);

  ctx.textAlign = "left";
  ctx.fillStyle = "#F8FAFC";
  ctx.font = "800 47px " + FONT;
  ctx.fillText("Digestion Kinetics: 5-Hour Plasma Leucine Curve", 84, 148);

  ctx.fillStyle = "#94A3B8";
  ctx.font = "500 22px " + FONT;
  ctx.fillText("Bloodstream Amino Acid Timing (0h → 1h → 3h → 5h) · Rapid Whey Isolate vs. Whole Egg / Casein Matrix", 84, 188);

  // Main Graph Panel
  const gx = 84, gy = 216, gw = 1752, gh = 640;
  fillRRect(gx, gy, gw, gh, 20, "#1B212B", "rgba(226,232,240,0.09)", 1.5);

  // Legend top right
  fillRRect(gx + gw - 680, gy + 24, 305, 40, 20, "#14181F", "#38BDF8", 1.2);
  ctx.fillStyle = "#38BDF8";
  ctx.font = "700 16px " + FONT;
  ctx.fillText("● Fast Whey Isolate (25g)", gx + gw - 658, gy + 50);

  fillRRect(gx + gw - 355, gy + 24, 325, 40, 20, "#14181F", "#F59E0B", 1.2);
  ctx.fillStyle = "#F59E0B";
  ctx.fillText("● Whole Egg / Casein Matrix", gx + gw - 333, gy + 50);

  const plotL = gx + 116;
  const plotR = gx + gw - 64;
  const plotT = gy + 92;
  const plotB = gy + gh - 74;
  const plotW = plotR - plotL;
  const plotH = plotB - plotT;

  const mapX = (hr) => plotL + (hr / 5.0) * plotW;
  const mapY = (val) => plotB - ((val - 80) / (580 - 80)) * plotH;

  // Horizontal Y gridlines & labels
  const yTicks = [100, 250, 400, 550];
  yTicks.forEach((yv) => {
    const py = mapY(yv);
    ctx.strokeStyle = yv === 250 ? "rgba(52, 211, 153, 0.55)" : "rgba(255,255,255,0.06)";
    ctx.lineWidth = yv === 250 ? 2 : 1;
    if (yv === 250) ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(plotL, py); ctx.lineTo(plotR, py); ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = "right";
    ctx.fillStyle = yv === 250 ? "#34D399" : "#64748B";
    ctx.font = (yv === 250 ? "700 " : "600 ") + "16px " + FONT;
    ctx.fillText(yv + " µM", plotL - 18, py + 6);
  });

  // MPS Trigger Threshold Tag (placed cleanly on right above dashed line)
  const threshY = mapY(250);
  fillRRect(plotR - 308, threshY + 10, 296, 26, 8, "rgba(16, 185, 129, 0.16)", "rgba(52,211,153,0.45)", 1);
  ctx.textAlign = "center";
  ctx.fillStyle = "#6EE7B7";
  ctx.font = "700 13px " + FONT;
  ctx.fillText("MPS LEUCINE TRIGGER THRESHOLD", plotR - 160, threshY + 28);

  // Vertical Hour Gridlines (0h..5h)
  for (let hr = 0; hr <= 5; hr += 1) {
    const px = mapX(hr);
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, plotT); ctx.lineTo(px, plotB); ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = (hr === 0 || hr === 1 || hr === 3 || hr === 5) ? "#E2E8F0" : "#64748B";
    ctx.font = ((hr === 1 || hr === 3 || hr === 5) ? "700 " : "600 ") + "18px " + FONT;
    ctx.fillText(hr === 0 ? "0h (Meal)" : hr + "h", px, plotB + 36);
  }

  const wheyPts = [
    [0.0, 115], [0.4, 310], [1.0, 535], [1.6, 430], [2.3, 275], [3.0, 198], [4.0, 148], [5.0, 124]
  ];
  const slowPts = [
    [0.0, 115], [0.6, 225], [1.0, 290], [1.8, 332], [2.5, 326], [3.0, 312], [4.0, 286], [5.0, 262]
  ];

  // Sweep progress from 0h -> 5h across local = 0.8s .. 11.8s, then live hover scan
  const sweepHour = local < 11.8
    ? 5.0 * easeInOutCubic((local - 0.7) / 10.8)
    : 5.0;

  if (sweepHour > 0.02) {
    const steps = 160;
    // Draw Slow Matrix area + curve
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const h = (sweepHour * i) / steps;
      const x = mapX(h);
      const y = mapY(sampleCurve(slowPts, h));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "#F59E0B";
    ctx.lineWidth = 4.5;
    ctx.stroke();

    ctx.lineTo(mapX(sweepHour), plotB);
    ctx.lineTo(mapX(0), plotB);
    ctx.closePath();
    const slowGrad = ctx.createLinearGradient(0, plotT, 0, plotB);
    slowGrad.addColorStop(0, "rgba(245, 158, 11, 0.24)");
    slowGrad.addColorStop(1, "rgba(245, 158, 11, 0.01)");
    ctx.fillStyle = slowGrad;
    ctx.fill();

    // Draw Fast Whey area + curve
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const h = (sweepHour * i) / steps;
      const x = mapX(h);
      const y = mapY(sampleCurve(wheyPts, h));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "#38BDF8";
    ctx.lineWidth = 4.5;
    ctx.stroke();

    ctx.lineTo(mapX(sweepHour), plotB);
    ctx.lineTo(mapX(0), plotB);
    ctx.closePath();
    const wheyGrad = ctx.createLinearGradient(0, plotT, 0, plotB);
    wheyGrad.addColorStop(0, "rgba(56, 189, 248, 0.26)");
    wheyGrad.addColorStop(1, "rgba(56, 189, 248, 0.01)");
    ctx.fillStyle = wheyGrad;
    ctx.fill();

    // Live vertical time probe + floating readout pill
    const probeHour = local < 11.8 ? sweepHour : 3.4 + 1.45 * Math.sin((local - 11.8) * 1.85);
    const px = mapX(probeHour);
    const wVal = sampleCurve(wheyPts, probeHour);
    const sVal = sampleCurve(slowPts, probeHour);
    const wy = mapY(wVal);
    const sy = mapY(sVal);

    const pGrad = ctx.createLinearGradient(px - 28, 0, px + 28, 0);
    pGrad.addColorStop(0, "rgba(56,189,248,0)");
    pGrad.addColorStop(0.5, "rgba(56,189,248,0.11)");
    pGrad.addColorStop(1, "rgba(56,189,248,0)");
    ctx.fillStyle = pGrad;
    ctx.fillRect(px - 28, plotT, 56, plotH);

    ctx.strokeStyle = "rgba(248,250,252,0.45)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, plotT); ctx.lineTo(px, plotB); ctx.stroke();

    ctx.beginPath(); ctx.arc(px, wy, 8, 0, Math.PI * 2); ctx.fillStyle = "#38BDF8"; ctx.fill();
    ctx.beginPath(); ctx.arc(px, sy, 8, 0, Math.PI * 2); ctx.fillStyle = "#F59E0B"; ctx.fill();

    // Dynamic live readout pill at top-left header bar of graph panel
    fillRRect(gx + 34, gy + 24, 530, 40, 20, "#14181F", "rgba(226,232,240,0.16)", 1.2);
    ctx.textAlign = "left";
    ctx.fillStyle = "#E2E8F0";
    ctx.font = "700 15px " + FONT;
    ctx.fillText(
      "LIVE PROBE @ " + probeHour.toFixed(1) + "h  ·  Whey " + Math.round(wVal) + " µM  |  Matrix " + Math.round(sVal) + " µM",
      gx + 54,
      gy + 50
    );
  }

  // Metabolic Node Callout Cards (1h, 3h, 5h)
  const nodes = [
    {
      appearAt: 2.9,
      hx: mapX(1.0),
      hy: mapY(535),
      boxX: mapX(1.0) + 26,
      boxY: plotT + 10,
      w: 365,
      color: "#38BDF8",
      title: "1.0h Rapid Leucine Spike (535 µM)",
      desc: "Fast gastric clearance flips the post-workout MPS switch."
    },
    {
      appearAt: 7.4,
      hx: mapX(2.45),
      hy: mapY(318),
      boxX: mapX(2.45) - 180,
      boxY: plotT + 118,
      w: 372,
      color: "#E2E8F0",
      title: "2.5h–3.0h Kinetic Crossover",
      desc: "Whey drops below threshold while egg/casein stays elevated."
    },
    {
      appearAt: 10.4,
      hx: mapX(5.0),
      hy: mapY(262),
      boxX: mapX(5.0) - 398,
      boxY: mapY(262) - 108,
      w: 382,
      color: "#F59E0B",
      title: "5.0h Anti-Catabolic Floor (262 µM)",
      desc: "Sustained amino drip protects muscle across long meal gaps."
    }
  ];

  nodes.forEach((nd) => {
    const a = easeOutBack((local - nd.appearAt) / 0.6);
    if (a <= 0.02) return;
    ctx.save();
    ctx.globalAlpha *= clamp(a, 0, 1);

    ctx.beginPath();
    ctx.arc(nd.hx, nd.hy, 9, 0, Math.PI * 2);
    ctx.fillStyle = nd.color;
    ctx.fill();

    ctx.font = "700 17.5px " + FONT;
    const titleW = ctx.measureText(nd.title).width;
    ctx.font = "500 15px " + FONT;
    const descW = ctx.measureText(nd.desc).width;
    const boxW = Math.ceil(Math.max(nd.w, titleW + 36, descW + 36));
    const boxX = Math.min(plotR - boxW - 12, Math.max(plotL + 12, nd.boxX));

    fillRRect(boxX, nd.boxY, boxW, 78, 12, "rgba(20, 24, 31, 0.94)", nd.color, 1.5);
    ctx.textAlign = "left";
    ctx.fillStyle = nd.color;
    ctx.font = "700 17.5px " + FONT;
    ctx.fillText(nd.title, boxX + 18, nd.boxY + 30);
    ctx.fillStyle = "#CBD5E1";
    ctx.font = "500 15px " + FONT;
    ctx.fillText(nd.desc, boxX + 18, nd.boxY + 56);
    ctx.restore();
  });

  // Bottom Practical Protocol Pills
  const pillAlpha = easeOutCubic((local - 11.2) / 0.7);
  if (pillAlpha > 0.02) {
    ctx.save();
    ctx.globalAlpha *= pillAlpha;
    fillRRect(84, 878, 860, 80, 16, "#1B212B", "rgba(56,189,248,0.35)", 1.2);
    ctx.textAlign = "left";
    ctx.fillStyle = "#38BDF8";
    ctx.font = "700 19px " + FONT;
    ctx.fillText("POST-TRAINING WINDOW (0–90 MIN)", 112, 911);
    ctx.fillStyle = "#E2E8F0";
    ctx.font = "500 17px " + FONT;
    ctx.fillText("Prioritize Rapid Isolate (Whey) for immediate leucine threshold spike", 112, 940);

    fillRRect(976, 878, 860, 80, 16, "#1B212B", "rgba(245,158,11,0.35)", 1.2);
    ctx.fillStyle = "#F59E0B";
    ctx.font = "700 19px " + FONT;
    ctx.fillText("OVERNIGHT / 5-HOUR FASTING GAP", 1004, 911);
    ctx.fillStyle = "#E2E8F0";
    ctx.font = "500 17px " + FONT;
    ctx.fillText("Prioritize Whole-Food Matrix (Eggs, Yogurt, Casein) for steady retention", 1004, 940);
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// SCENE 3 (28.0s - 48.0s): ICONIC S / A / B / C NUTRITION TIER LIST
// ============================================================================
function drawScene3(t) {
  const local = t - 28.0;
  const enter = easeOutCubic(local / 0.65);

  ctx.save();
  ctx.globalAlpha = clamp(enter, 0, 1);
  ctx.translate(0, (1 - enter) * 22);

  ctx.textAlign = "left";
  ctx.fillStyle = "#F8FAFC";
  ctx.font = "800 46px " + FONT;
  ctx.fillText("Net Bioavailable Protein & Micronutrient Tier List", 84, 146);

  ctx.fillStyle = "#94A3B8";
  ctx.font = "500 21.5px " + FONT;
  ctx.fillText("Composite Ranking: DIAAS Digestibility  ×  Net Usable Grams per 100 kcal  +  Co-Nutrient Density", 84, 184);

  const tiers = [
    { letter: "S", color: "#34D399", ink: "#052E1E", desc: "Optimal" },
    { letter: "A", color: "#38BDF8", ink: "#08263A", desc: "Whole Food" },
    { letter: "B", color: "#F59E0B", ink: "#331D04", desc: "Pair Blend" },
    { letter: "C", color: "#FB7185", ink: "#380A15", desc: "Incomplete" }
  ];

  const boardX = 84;
  const boardY = 212;
  const rowH = 172;
  const rowGap = 16;
  const boardW = 1236;

  tiers.forEach((tr, rIdx) => {
    const ry = boardY + rIdx * (rowH + rowGap);
    fillRRect(boardX, ry, boardW, rowH, 18, "#1B212B", "rgba(226,232,240,0.08)", 1.4);
    fillRRect(boardX + 10, ry + 10, 132, rowH - 20, 14, tr.color);

    ctx.textAlign = "center";
    ctx.fillStyle = tr.ink;
    ctx.font = "900 66px " + FONT;
    ctx.fillText(tr.letter, boardX + 76, ry + 96);

    ctx.font = "800 13px " + FONT;
    ctx.fillText(tr.desc.toUpperCase(), boardX + 76, ry + 132);
  });

  const cards = [
    { tier: 0, slot: 0, at: 1.4, name: "Whole Eggs", metric: "DIAAS 1.13 · 96 pts", detail: "Choline + B12 + Lutein Lipids", tag: "COMPLETE", color: "#34D399" },
    { tier: 0, slot: 1, at: 3.0, name: "Whey Isolate", metric: "DIAAS 1.09 · 95 pts", detail: "23g Net Protein / 100 kcal", tag: "HIGH LEUCINE", color: "#34D399" },
    { tier: 1, slot: 0, at: 4.7, name: "0% Greek Yogurt", metric: "DIAAS 1.08 · 90 pts", detail: "18g / 100 kcal · Slow Casein + Ca", tag: "CASEIN MATRIX", color: "#38BDF8" },
    { tier: 1, slot: 1, at: 6.4, name: "Wild Salmon", metric: "DIAAS 1.07 · 88 pts", detail: "EPA / DHA Omega-3 + Vitamin D", tag: "BIOACTIVE LIPIDS", color: "#38BDF8" },
    { tier: 2, slot: 0, at: 8.3, name: "Pea + Rice Blend", metric: "Combined 0.96 · 82 pts", detail: "70:30 Ratio Fixes Methionine/Lysine", tag: "COMPLEMENTARY", color: "#F59E0B" },
    { tier: 2, slot: 1, at: 10.1, name: "Cooked Lentils", metric: "DIAAS 0.73 · 76 pts", detail: "Prebiotic Fiber + Folate (Pair Vit C)", tag: "WHOLE LEGUME", color: "#F59E0B" },
    { tier: 3, slot: 0, at: 12.0, name: "Wheat Seitan Alone", metric: "DIAAS 0.25 · 39 pts", detail: "Severe Lysine Bottleneck Unpaired", tag: "LYSINE DEFICIT", color: "#FB7185" },
    { tier: 3, slot: 1, at: 13.7, name: "Collagen Peptides", metric: "DIAAS 0.00 · 28 pts", detail: "0g Tryptophan · Connective Tissue Only", tag: "NON-MPS SOURCE", color: "#FB7185" }
  ];

  // Draw flying & snapped cards
  let activeInspect = cards[cards.length - 1];
  cards.forEach((c, idx) => {
    if (local >= c.at - 0.6) activeInspect = c;
    const p = clamp((local - c.at) / 0.75, 0, 1);
    if (p <= 0.01) return;

    const ease = easeOutBack(p);
    const targetX = boardX + 162 + c.slot * 532;
    const targetY = boardY + c.tier * (rowH + rowGap) + 16;
    const startX = 1368;
    const startY = 330;

    const curX = startX + (targetX - startX) * clamp(ease, 0, 1.03);
    const curY = startY + (targetY - startY) * clamp(ease, 0, 1.03);
    const cardW = 514;
    const cardH = rowH - 32;

    ctx.save();
    ctx.globalAlpha *= clamp(p * 1.8, 0, 1);
    const pulseGlow = p >= 1 ? 0.14 + 0.06 * Math.sin(t * 3.2 + idx) : 0.45;
    fillRRect(curX, curY, cardW, cardH, 14, "#232B3A", c.color, 1.4);

    // Subtle left accent bar
    fillRRect(curX + 12, curY + 16, 6, cardH - 32, 3, c.color);

    ctx.textAlign = "left";
    ctx.fillStyle = "#F8FAFC";
    ctx.font = "800 25px " + FONT;
    ctx.fillText(c.name, curX + 30, curY + 44);

    // Tag pill
    fillRRect(curX + cardW - 176, curY + 18, 158, 30, 15, "rgba(20,24,31,0.8)", "rgba(255,255,255,0.12)", 1);
    ctx.textAlign = "center";
    ctx.fillStyle = c.color;
    ctx.font = "700 12.5px " + FONT;
    ctx.fillText(c.tag, curX + cardW - 97, curY + 38);

    ctx.textAlign = "left";
    ctx.fillStyle = c.color;
    ctx.font = "700 20px " + FONT;
    ctx.fillText(c.metric, curX + 30, curY + 80);

    ctx.fillStyle = "#94A3B8";
    ctx.font = "500 16.5px " + FONT;
    ctx.fillText(c.detail, curX + 30, curY + 114);

    // Subtle shimmer dot
    ctx.beginPath();
    ctx.arc(curX + cardW - 24, curY + cardH - 24, 4, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255," + pulseGlow.toFixed(2) + ")";
    ctx.fill();
    ctx.restore();
  });

  // Right Inspector / Takeaway Panel
  const rx = 1348, ry = 212, rw = 488, rh = 736;
  fillRRect(rx, ry, rw, rh, 20, "#1B212B", "rgba(226,232,240,0.10)", 1.5);

  if (local < 15.8) {
    ctx.textAlign = "left";
    ctx.fillStyle = "#94A3B8";
    ctx.font = "700 15px " + FONT;
    ctx.fillText("LIVE NUTRIENT SCORING INSPECTOR", rx + 30, ry + 44);

    ctx.fillStyle = "#F8FAFC";
    ctx.font = "800 34px " + FONT;
    ctx.fillText(activeInspect.name, rx + 30, ry + 96);

    fillRRect(rx + 30, ry + 118, rw - 60, 108, 14, "#14181F", activeInspect.color, 1.4);
    ctx.fillStyle = activeInspect.color;
    ctx.font = "800 28px " + FONT;
    ctx.fillText(activeInspect.metric, rx + 50, ry + 164);
    ctx.fillStyle = "#CBD5E1";
    ctx.font = "500 17px " + FONT;
    ctx.fillText(activeInspect.detail, rx + 50, ry + 198);

    // Scoring formula breakdown bars
    const criteria = [
      { label: "Ileal Digestibility (DIAAS)", w: activeInspect.tier === 0 ? 0.95 : activeInspect.tier === 1 ? 0.90 : activeInspect.tier === 2 ? 0.78 : 0.25 },
      { label: "Protein per 100 kcal Efficiency", w: activeInspect.tier === 0 ? 0.92 : activeInspect.tier === 1 ? 0.86 : activeInspect.tier === 2 ? 0.74 : 0.55 },
      { label: "Essential Micronutrient Co-Matrix", w: activeInspect.tier === 0 ? 0.90 : activeInspect.tier === 1 ? 0.94 : activeInspect.tier === 2 ? 0.84 : 0.30 }
    ];
    criteria.forEach((cr, ci) => {
      const cy = ry + 266 + ci * 102;
      ctx.fillStyle = "#E2E8F0";
      ctx.font = "600 17.5px " + FONT;
      ctx.fillText(cr.label, rx + 30, cy);
      fillRRect(rx + 30, cy + 16, rw - 60, 20, 10, "#14181F");
      const breathe = 0.98 + 0.02 * Math.sin(t * 4 + ci);
      fillRRect(rx + 30, cy + 16, (rw - 60) * cr.w * breathe, 20, 10, activeInspect.color);
    });

    // Live animated bioavailability synthesis wave at bottom of inspector
    fillRRect(rx + 30, ry + 580, rw - 60, 124, 14, "#14181F", "rgba(255,255,255,0.06)", 1);
    ctx.fillStyle = "#94A3B8";
    ctx.font = "600 14px " + FONT;
    ctx.fillText("AMINO ACID UTILIZATION PROFILE", rx + 48, ry + 608);
    ctx.beginPath();
    for (let x = 0; x <= rw - 96; x += 6) {
      const amp = activeInspect.tier <= 1 ? 22 : activeInspect.tier === 2 ? 15 : 6;
      const py = ry + 658 + Math.sin(x * 0.035 - t * 5.2) * amp * Math.sin((x / (rw - 96)) * Math.PI);
      if (x === 0) ctx.moveTo(rx + 48 + x, py); else ctx.lineTo(rx + 48 + x, py);
    }
    ctx.strokeStyle = activeInspect.color;
    ctx.lineWidth = 3;
    ctx.stroke();
  } else {
    // Clean Closing Takeaway Summary (43.8s - 48.0s)
    const sumIn = easeOutCubic((local - 15.8) / 0.65);
    ctx.save();
    ctx.globalAlpha *= sumIn;
    ctx.textAlign = "left";
    ctx.fillStyle = "#34D399";
    ctx.font = "800 16px " + FONT;
    ctx.fillText("PRACTICAL NUTRITION TAKEAWAYS", rx + 30, ry + 48);

    ctx.fillStyle = "#F8FAFC";
    ctx.font = "800 32px " + FONT;
    ctx.fillText("Build Around the Matrix", rx + 30, ry + 94);

    const rules = [
      { num: "01", title: "Anchor Meals w/ >=1.00 DIAAS", body: "Eggs, whey, Greek yogurt, or fish guarantee full essential amino thresholds.", col: "#34D399" },
      { num: "02", title: "Match Speed to Meal Gap", body: "Fast whey post-training; whole-food matrices before 4–6h fasting windows.", col: "#38BDF8" },
      { num: "03", title: "Pair Plant Proteins Intentionally", body: "Combine pea/legumes (lysine) + rice/grains (methionine) to reach ~0.96 DIAAS.", col: "#F59E0B" }
    ];
    rules.forEach((rl, ri) => {
      const cy = ry + 128 + ri * 158;
      fillRRect(rx + 28, cy, rw - 56, 138, 14, "#14181F", rl.col, 1.3);
      ctx.fillStyle = rl.col;
      ctx.font = "800 20px " + FONT;
      ctx.fillText(rl.num + " · " + rl.title, rx + 48, cy + 40);
      ctx.fillStyle = "#CBD5E1";
      ctx.font = "500 16.5px " + FONT;
      const words = rl.body.split(" ");
      let line = "", ly = cy + 74;
      words.forEach((w) => {
        const test = line ? line + " " + w : w;
        if (ctx.measureText(test).width > rw - 96) {
          ctx.fillText(line, rx + 48, ly);
          line = w;
          ly += 24;
        } else {
          line = test;
        }
      });
      if (line) ctx.fillText(line, rx + 48, ly);
    });

    // Subtle animated waveform signature at bottom so closing hold remains fluid @ 60fps
    ctx.beginPath();
    for (let x = 0; x <= rw - 60; x += 6) {
      const py = ry + 662 + Math.sin(x * 0.03 - t * 4.8) * 12 * Math.sin((x / (rw - 60)) * Math.PI);
      if (x === 0) ctx.moveTo(rx + 30 + x, py); else ctx.lineTo(rx + 30 + x, py);
    }
    ctx.strokeStyle = "#34D399";
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.fillStyle = "#94A3B8";
    ctx.font = "600 13px " + FONT;
    ctx.textAlign = "center";
    ctx.fillText("1080p60 · ZERO CAMERA FOOTAGE · SCRIPT-TO-MOTION", rx + rw / 2, ry + 708);
    ctx.restore();
  }

  ctx.restore();
}

window.__renderFrameAt = function(sec) {
  const t = clamp(Number(sec) || 0, 0, 48);
  drawBackground(t);
  drawTopBar(t);
  if (t < 12.0) {
    drawScene1(t);
  } else if (t < 28.0) {
    drawScene2(t);
  } else {
    drawScene3(t);
  }
  drawCaptionBar(t);
};

window.__renderFrameAt(0);
</script>
</body>
</html>`;
}

async function main() {
  const outPaths = resolveOutPaths(process.argv.slice(2));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talon-60fps-render-"));
  const chromeProfile = path.join(tmpDir, "chrome-profile");
  fs.mkdirSync(chromeProfile, { recursive: true });

  console.log("[1/3] Synthesizing English narration + documentary pad & calibrating to -16.0 LUFS...");
  const { normWav, cueTimings } = buildCalibratedMasterWav(tmpDir);

  let chromeProc = null;
  try {
    console.log("[2/3] Launching headless Chrome (1920x1080 @ 1x DPR)...");
    const launched = await launchHeadlessChrome(chromeProfile);
    chromeProc = launched.proc;

    const targetsRes = await fetch(
      launched.wsUrl.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "/json/list")
    );
    const targets = await targetsRes.json();
    const pageTarget = targets.find((x) => x.type === "page") || targets[0];

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", rej, { once: true });
    });

    const cdp = new CdpSession(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const frameTree = await cdp.send("Page.getFrameTree");
    await cdp.send("Page.setDocumentContent", {
      frameId: frameTree.frameTree.frame.id,
      html: buildStageHtml(cueTimings),
    });

    // Warm up canvas fonts
    await cdp.send("Runtime.evaluate", { expression: "window.__renderFrameAt(0.5)" });

    console.log(`[3/3] Rendering ${TOTAL_FRAMES} deterministic frames (${DURATION_SEC}s @ ${FPS}fps) -> H.264 MP4...`);
    const primaryOut = outPaths[0];
    fs.mkdirSync(path.dirname(primaryOut), { recursive: true });

    const ffArgs = [
      "-y",
      "-v", "error",
      "-f", "image2pipe",
      "-vcodec", "mjpeg",
      "-framerate", String(FPS),
      "-i", "-",
      "-i", normWav,
      "-vf", "scale=in_range=full:out_range=tv,format=yuv420p",
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "20",
      "-pix_fmt", "yuv420p",
      "-color_range", "tv",
      "-colorspace", "bt709",
      "-color_primaries", "bt709",
      "-color_trc", "bt709",
      "-r", String(FPS),
      "-g", "120",
      "-c:a", "aac",
      "-ar", "48000",
      "-ac", "2",
      "-b:a", "192k",
      "-shortest",
      "-movflags", "+faststart",
      primaryOut,
    ];

    const ff = spawn(FFMPEG_BIN, ffArgs, { stdio: ["pipe", "inherit", "pipe"] });
    let ffErr = "";
    ff.stderr.on("data", (d) => { ffErr += d.toString(); });

    for (let f = 0; f < TOTAL_FRAMES; f += 1) {
      const t = f / FPS;
      await cdp.send("Runtime.evaluate", { expression: `window.__renderFrameAt(${t.toFixed(5)})` });
      const shot = await cdp.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: 93,
        optimizeForSpeed: true,
      });
      const buf = Buffer.from(shot.data, "base64");
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => ff.stdin.once("drain", r));
      }
      if ((f + 1) % 480 === 0) {
        console.log(`  rendered ${f + 1}/${TOTAL_FRAMES} frames (${((f + 1) / FPS).toFixed(1)}s)...`);
      }
    }

    ff.stdin.end();
    const exitCode = await new Promise((res) => ff.on("close", res));
    if (exitCode !== 0) {
      throw new Error(`FFmpeg exited with ${exitCode}: ${ffErr}`);
    }

    for (const extra of outPaths.slice(1)) {
      fs.mkdirSync(path.dirname(extra), { recursive: true });
      fs.copyFileSync(primaryOut, extra);
    }

    const sizeMiB = fs.statSync(primaryOut).size / (1024 * 1024);
    console.log(`SUCCESS: Rendered ${primaryOut} (${sizeMiB.toFixed(2)} MiB)`);
    ws.close();
  } finally {
    if (chromeProc) chromeProc.kill("SIGKILL");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("TALON_RENDER_ERROR:", err);
  process.exit(1);
});
