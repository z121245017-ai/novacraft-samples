# 2D Nutrition Visual Essay — 1080p60 Sample & Motion Graphics Engine

Zero-dependency `1920x1080 @ 60fps` 2D educational visual essay sample (`talon_nutrition_2d_sample_1080p60.mp4`) and timeline engine built strictly from **voiceover audio + rough script cues** (zero raw camera footage).

## Included 48-Second Rendered Sample (`talon_nutrition_2d_sample_1080p60.mp4`)

- **Scene 1 (`00:00–00:12`) — DIAAS Bioavailability Bar Comparison**: Contrasts printed protein label grams against FAO Digestible Indispensable Amino Acid Scores (`Whole Egg 1.13`, `Whey Isolate 1.09`, `Pea Isolate 0.82`, `Wheat Gluten 0.25` lysine bottleneck) alongside a `25g` serving visual metaphor.
- **Scene 2 (`00:12–00:28`) — 5-Hour Plasma Leucine Kinetics (`0h -> 1h -> 3h -> 5h`)**: Compares fast-absorbing whey isolate (`1.0h` MPS spike) against whole-egg / micellar casein matrices (`3h` crossover and `5h` anti-catabolic amino floor).
- **Scene 3 (`00:28–00:48`) — Iconic `S / A / B / C` Nutrition Tier List**: Smooth spring-eased card docking ranked by DIAAS bioavailability, net usable protein per `100 kcal`, and essential micronutrients, closing with practical meal-pairing takeaways.

## Technical & Design Specifications

- **Eye-friendly warm-slate palette**: Lifted dark slate ground (`#14181F`), soft elevated card surfaces (`#1B212B`), crisp large-scale typography with tabular numerals, and restrained semantic accents (`#34D399`, `#38BDF8`, `#F59E0B`, `#FB7185`) — zero harsh pure-black glare or flashy strobes.
- **Broadcast loudness & frame determinism**: Rendered frame-accurately at `1920x1080 @ 60fps` (`H.264 yuv420p`) via headless Chromium + FFmpeg with two-pass linear EBU R128 loudness calibration (`-16.0 LUFS`, `<= -1.5 dBTP`). Exports cleanly to MP4 or ProRes 422 for DaVinci Resolve hybrid finishing.

## Run Unit Tests & Re-Render

```bash
node --test test_essay_timeline.mjs
node render_talon_1080p60.mjs
```
