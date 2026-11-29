# 2D Nutrition Visual Essay — Timeline & Motion Graphics Prototype

Zero-dependency 60fps HTML5 Canvas + ES module timeline prototype illustrating clean, calm, data-driven 2D motion graphics built strictly from **voiceover timestamps + rough script notes** (zero raw camera footage).

## Design Principles

- **Easy-on-the-eyes palette & typography**: Soft dark slate-sage canvas (`#18221e`), warm mineral accents, tabular numerals, and unhurried cubic-bezier transitions without flashy distractions.
- **Pacing verification**: `validateEssayTimeline()` checks scene continuity (zero gaps/overlaps) and enforces an average visual-beat hold ceiling (`<= 8.5s`) so conceptual explanations maintain retention.
- **Export pipeline**: Renders frame-deterministically at `1920x1080 @ 60fps` via headless Chromium + FFmpeg (`ProRes 422` / `H.264 MP4`) for direct drop-in or hybrid finishing in DaVinci Resolve.

## Run Unit Tests

```bash
node --test test_essay_timeline.mjs
```
