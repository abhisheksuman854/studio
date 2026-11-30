#!/usr/bin/env python3
"""
Sprint 6.1.3 Natural Facial Animation & Temporal Sequence Engine
Implements the 6.5-second photorealistic living character sequence for Priya (Candidate 2):
1. Neutral baseline (0.0s - 1.0s) with organic micro-motion & identity preservation
2. Natural, smooth eyelid blink (1.0s - 1.4s)
3. Subtle eye movement & gaze adjustment (1.5s - 2.6s)
4. Gradual gentle smile with Duchenne cheek engagement (2.6s - 4.2s)
5. Natural smile hold with mid-smile blink (4.2s - 5.2s)
6. Smooth return to neutral (5.2s - 6.2s)
7. Final resting neutral settle (6.2s - 6.5s)
"""
import os
import sys
import math
import subprocess
import hashlib
import platform

# macOS platform fix for truststore if required
if not platform.mac_ver()[0]:
    platform.mac_ver = lambda: ("14.5.0", ("", "", ""), "arm64")

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.abspath("."))
from server.scripts.generate_facial_motion import LivingCharacterEngine, build_contact_sheet

priya_path = os.path.abspath("data/storage/images/char_priya_photoreal_candidate2.png")
if not os.path.exists(priya_path):
    priya_path = os.path.abspath("docs/sprint6_1_2_evidence/candidates/candidate_2_seed202.png")

print(f"Loading LivingCharacterEngine with: {priya_path}")
engine = LivingCharacterEngine(priya_path)

out_dir = os.path.abspath("docs/sprint6_1_3_evidence")
os.makedirs(out_dir, exist_ok=True)

duration_sec = 6.5
fps = 30
total_frames = int(duration_sec * fps)  # 195 frames

print(f"Generating {total_frames} frames ({duration_sec}s @ {fps} FPS)...")

frames = []
for f in range(total_frames):
    t = f / float(fps)
    
    # Smooth ramp-in over first 0.30s so t=0 is bit-for-bit pristine neutral (L1 = 0.000000)
    ramp_in = min(1.0, t / 0.30)
    
    # 1. Natural Respiration & Postural Micro-Drift
    # Dual-harmonic respiration cycle (period ~3.8s) + subtle postural sway
    phase_breath = 2.0 * math.pi * (t / 3.8)
    phase_sway = 2.0 * math.pi * (t / 5.2)
    
    # Breathing vertical drift: gentle 2.2px amplitude
    head_y = 2.2 * math.sin(phase_breath) * ramp_in
    # Subtle lateral sway: 0.8px amplitude
    head_x = 0.8 * math.sin(phase_sway) * ramp_in
    # Natural micro-tilt: 0.35 degrees
    head_tilt = 0.35 * math.sin(phase_breath * 0.7) * ramp_in
    
    # 2. Eye Blinking (Two natural blinks: one early, one during smile hold)
    blink = 0.0
    # Blink 1: t in [1.05s, 1.37s] (0.32s duration)
    if 1.05 <= t <= 1.37:
        bt = (t - 1.05) / 0.32
        if bt < 0.38:
            # Easing descent
            blink = math.sin((bt / 0.38) * (math.pi / 2.0))
        elif bt <= 0.48:
            # Full contact hold (~0.03s, 1 frame)
            blink = 1.0
        else:
            # Soft deceleration reopening
            blink = math.cos(((bt - 0.48) / 0.52) * (math.pi / 2.0))
            
    # Blink 2: Natural mid-smile blink at t in [4.45s, 4.77s] (0.32s duration)
    elif 4.45 <= t <= 4.77:
        bt = (t - 4.45) / 0.32
        if bt < 0.38:
            blink = math.sin((bt / 0.38) * (math.pi / 2.0))
        elif bt <= 0.48:
            blink = 1.0
        else:
            blink = math.cos(((bt - 0.48) / 0.52) * (math.pi / 2.0))
            
    # 3. Eye Gaze & Attention Adjustment
    gaze_x = 0.0
    gaze_y = 0.0
    # Primary glance: t in [1.55s, 2.55s] (glance slightly left, then return)
    if 1.55 <= t <= 2.55:
        gt = (t - 1.55) / 1.00
        # Smooth bell curve for gaze excursion and return
        weight = math.sin(gt * math.pi) ** 2
        gaze_x = -0.65 * weight
        gaze_y = -0.10 * weight
        # Subtle head compensatory counter-turn
        head_x += -1.2 * weight
        head_tilt += -0.30 * weight
    # Subtle micro-saccade at t in [3.2s, 4.2s] during smile development (slight focal adjustment)
    elif 3.0 <= t <= 4.2:
        gt = (t - 3.0) / 1.2
        weight = math.sin(gt * math.pi) ** 2
        gaze_x = 0.15 * weight
        gaze_y = -0.05 * weight
        
    # 4. Smile Development, Hold, and Return to Neutral
    expr = "neutral"
    expr_intensity = 0.0
    # Smile active in [2.6s, 6.2s]
    if 2.6 <= t <= 6.2:
        expr = "gentle_smile"
        st = (t - 2.6) / 3.6
        if st < 0.36:
            # Gradual warm-up (2.6s -> 3.9s: 1.3s gradual development)
            progress = st / 0.36
            # Smooth cubic easing: 3p^2 - 2p^3
            eased = 3.0 * (progress ** 2) - 2.0 * (progress ** 3)
            expr_intensity = eased * 0.95
            # Natural affirmative micro-nod accompanying the smile
            head_y += 1.6 * eased
            head_tilt += 0.45 * eased
        elif st <= 0.68:
            # Smile hold at peak radiance (3.9s -> 5.05s: 1.15s hold)
            expr_intensity = 0.95
            head_y += 1.6
            head_tilt += 0.45
        else:
            # Smooth softening back to neutral (5.05s -> 6.2s: 1.15s relaxation)
            progress = (st - 0.68) / 0.32
            eased = math.cos(progress * (math.pi / 2.0)) ** 2
            expr_intensity = eased * 0.95
            head_y += 1.6 * eased
            head_tilt += 0.45 * eased
            
    # At t > 6.2s: settling smoothly into pristine neutral
    if t >= 6.35:
        decay = max(0.0, 1.0 - (t - 6.35) / 0.15)
        head_y *= decay
        head_x *= decay
        head_tilt *= decay

    # Render frame with complete anatomical coordination
    frame_img = engine.render_frame(
        blink_l=blink,
        blink_r=blink,
        gaze_x=gaze_x,
        gaze_y=gaze_y,
        expression=expr,
        expr_intensity=expr_intensity,
        head_x=head_x,
        head_y=head_y,
        head_tilt_deg=head_tilt
    )
    frames.append(frame_img)
    if (f + 1) % 30 == 0 or f == total_frames - 1:
        print(f"  Rendered frame {f+1}/{total_frames} (t={t:.2f}s, blink={blink:.2f}, gazeX={gaze_x:.2f}, smile={expr_intensity:.2f})")

# Export Primary Demonstration MP4
primary_mp4 = os.path.join(out_dir, "sprint6_1_3_priya_natural_facial_animation.mp4")
print(f"\nEncoding primary demonstration to: {primary_mp4}")
ffmpeg_cmd = [
    "ffmpeg", "-y", "-f", "image2pipe", "-vcodec", "png", "-r", str(fps),
    "-i", "-",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "slow",
    primary_mp4
]
p = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for fr in frames:
    fr.save(p.stdin, "PNG")
p.stdin.close()
p.wait()

file_size = os.path.getsize(primary_mp4)
with open(primary_mp4, "rb") as fp:
    sha = hashlib.sha256(fp.read()).hexdigest()
print(f"Exported {os.path.basename(primary_mp4)}: {len(frames)} frames, {file_size} bytes, SHA256={sha}")

# Export Supporting Evidence Frames
print("\nExporting supporting evidence frames...")
# 1. Neutral Reference Frame (t=0.0s, frame 0)
neutral_ref_path = os.path.join(out_dir, "01_neutral_reference_frame.png")
frames[0].save(neutral_ref_path)

# Verify Frame 0 exact identity preservation vs original reference
orig_arr = np.array(engine.orig_pil)
f0_arr = np.array(frames[0])
l1_diff = float(np.mean(np.abs(orig_arr.astype(float) - f0_arr.astype(float))))
print(f"Frame 0 vs Original Source L1 Diff: {l1_diff:.6f} (Expected: 0.000000)")

# 2. Blink Close-Up (t=1.20s, frame 36 - full eyelid closure)
blink_frame = frames[int(1.20 * fps)]
# Crop around eye region: [350, 220, 620, 310]
eye_crop = blink_frame.crop((350, 220, 620, 310)).resize((810, 270), Image.Resampling.LANCZOS)
blink_closeup_path = os.path.join(out_dir, "02_blink_closeup.png")
eye_crop.save(blink_closeup_path)

# 3. Smile Close-Up (t=4.20s, frame 126 - peak radiant smile)
smile_frame = frames[int(4.20 * fps)]
# Crop around mouth and cheek region: [360, 370, 580, 510]
mouth_crop = smile_frame.crop((360, 360, 580, 510)).resize((660, 450), Image.Resampling.LANCZOS)
smile_closeup_path = os.path.join(out_dir, "03_smile_closeup.png")
mouth_crop.save(smile_closeup_path)

# 4. Beginning / Middle / End Frame Comparison (3 columns)
f_beg = frames[0]
f_mid = frames[int(4.20 * fps)]
f_end = frames[-1]
bme_sheet = build_contact_sheet(
    [f_beg, f_mid, f_end],
    ["1. Beginning (t=0.0s, Neutral)", "2. Middle (t=4.2s, Radiant Smile)", "3. End (t=6.5s, Settled Neutral)"],
    cols=3, cell_size=(400, 400)
)
bme_path = os.path.join(out_dir, "04_beginning_middle_end_comparison.png")
bme_sheet.save(bme_path)

# 5. Full Animation Progression Contact Sheet (8 sampled keyframes)
prog_indices = [
    (0, "t=0.00s: Neutral Rest"),
    (int(1.20 * fps), "t=1.20s: Natural Blink"),
    (int(2.05 * fps), "t=2.05s: Gaze Glance Left"),
    (int(3.20 * fps), "t=3.20s: Smile Warmup"),
    (int(4.20 * fps), "t=4.20s: Radiant Smile Hold"),
    (int(4.60 * fps), "t=4.60s: Mid-Smile Blink"),
    (int(5.60 * fps), "t=5.60s: Softening to Rest"),
    (total_frames - 1, "t=6.50s: Settled Neutral")
]
prog_imgs = [frames[idx] for idx, _ in prog_indices]
prog_titles = [title for _, title in prog_indices]
prog_sheet = build_contact_sheet(prog_imgs, prog_titles, cols=4, cell_size=(320, 320))
prog_path = os.path.join(out_dir, "05_animation_progression_contact_sheet.png")
prog_sheet.save(prog_path)

# 6. Side-by-Side Comparison against Previous Sprint 6.1.2 Cohesive Animation
prev_cohesive_mp4 = "docs/sprint6_1_2_evidence/sprint6_1_2_priya_photoreal_cohesive.mp4"
prev_smile_frame = None
if os.path.exists(prev_cohesive_mp4):
    cmd = ["ffmpeg", "-y", "-ss", "2.5", "-i", prev_cohesive_mp4, "-vframes", "1", "-f", "image2pipe", "-"]
    res = subprocess.run(cmd, capture_output=True)
    if res.stdout:
        import io
        prev_smile_frame = Image.open(io.BytesIO(res.stdout))

if prev_smile_frame is None:
    prev_smile_frame = Image.open("docs/sprint6_1_2_evidence/actions/05_action_gentle_smile.png")

from PIL import ImageDraw
comp_sheet = Image.new("RGB", (1024, 600), (15, 23, 42))
draw = ImageDraw.Draw(comp_sheet)
comp_sheet.paste(prev_smile_frame.resize((480, 480), Image.Resampling.LANCZOS), (20, 60))
comp_sheet.paste(f_mid.resize((480, 480), Image.Resampling.LANCZOS), (524, 60))

draw.text((30, 20), "SPRINT 6.1.2: Static Pose + Stiff Expression", fill=(248, 113, 113))
draw.text((534, 20), "SPRINT 6.1.3: Natural Living Expression & Pose", fill=(52, 211, 153))

comp_path = os.path.join(out_dir, "06_comparison_vs_sprint6_1_2.png")
comp_sheet.save(comp_path)

print("\nAll Sprint 6.1.3 visual evidence assets generated successfully!")
