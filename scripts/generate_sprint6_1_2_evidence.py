#!/usr/bin/env python3
"""
Generate Complete Sprint 6.1.2 Visual Evidence Assets:
- MP4 demonstration clips (Smile, Blink, Cohesive Sequence)
- High-resolution filmstrips & contact sheets
- Original vs Photoreal side-by-side comparison
"""
import os
import sys
import shutil
import hashlib
import subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, os.path.abspath("."))
from server.scripts.generate_facial_motion import LivingCharacterEngine, build_contact_sheet

evidence_dir = os.path.abspath("docs/sprint6_1_2_evidence")
actions_dir = os.path.join(evidence_dir, "actions")
os.makedirs(evidence_dir, exist_ok=True)
os.makedirs(actions_dir, exist_ok=True)

c2_src = os.path.join(evidence_dir, "candidates", "candidate_2_seed202.png")
selected_dst = os.path.join(evidence_dir, "selected_candidate_priya_photoreal.png")
shutil.copyfile(c2_src, selected_dst)
print("Copied selected candidate to:", selected_dst)

engine = LivingCharacterEngine(selected_dst)

def save_mp4_from_frames(frames: list, mp4_path: str, fps: int = 30):
    ffmpeg_cmd = [
        "ffmpeg", "-y", "-f", "image2pipe", "-vcodec", "png", "-r", str(fps),
        "-i", "-",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18",
        mp4_path
    ]
    p = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for f_img in frames:
        f_img.save(p.stdin, "PNG")
    p.stdin.close()
    p.wait()
    file_size = os.path.getsize(mp4_path)
    with open(mp4_path, "rb") as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    print(f"Exported MP4: {os.path.basename(mp4_path)} ({len(frames)} frames, {file_size} bytes, SHA256={sha[:16]}...)")
    return sha

# 1. Render MP4 Clips
# A. Smile Clip (2.5s, 30fps = 75 frames)
print("\n--- Rendering Gentle Smile Clip (2.5s) ---")
smile_frames = engine.render_behavior_clip(behavior="gentle_smile", duration_sec=2.5, fps=30, intensity=1.0)
smile_mp4 = os.path.join(evidence_dir, "sprint6_1_2_priya_photoreal_smile.mp4")
save_mp4_from_frames(smile_frames, smile_mp4, fps=30)

# B. Blink Clip (2.0s, 30fps = 60 frames)
print("\n--- Rendering Blink Clip (2.0s) ---")
blink_frames = engine.render_behavior_clip(behavior="blink", duration_sec=2.0, fps=30, intensity=1.0)
blink_mp4 = os.path.join(evidence_dir, "sprint6_1_2_priya_photoreal_blink.mp4")
save_mp4_from_frames(blink_frames, blink_mp4, fps=30)

# C. Cohesive Sequence (4.0s, 30fps = 120 frames)
print("\n--- Rendering Cohesive Interaction Sequence (4.0s) ---")
cohesive_frames = engine.render_interaction_sequence(duration_sec=4.0, fps=30)
cohesive_mp4 = os.path.join(evidence_dir, "sprint6_1_2_priya_photoreal_cohesive.mp4")
save_mp4_from_frames(cohesive_frames, cohesive_mp4, fps=30)

# 2. Filmstrips
# A. Smile Transition Filmstrip (8 sampled frames across the 75 frames)
print("\n--- Building Smile Transition Filmstrip ---")
sampled_smile_indices = [0, 10, 20, 32, 45, 55, 65, 74]
fs_smile_frames = [smile_frames[i] for i in sampled_smile_indices]
fs_smile_titles = [f"f={i} (t={i/30.0:.2f}s)" for i in sampled_smile_indices]
fs_smile = build_contact_sheet(fs_smile_frames, fs_smile_titles, cols=4, cell_size=(384, 384))
fs_smile.save(os.path.join(evidence_dir, "03_filmstrip_smile_transition.png"))
print("Saved 03_filmstrip_smile_transition.png")

# B. Blink Filmstrip (8 frames across blink event in blink_frames)
print("\n--- Building Blink Articulation Filmstrip ---")
# Blink occurs at 38% - 54% (frames ~23 - 35)
sampled_blink_indices = [0, 20, 24, 26, 28, 30, 34, 45]
fs_blink_frames = [blink_frames[i] for i in sampled_blink_indices]
fs_blink_titles = [f"f={i} (t={i/30.0:.2f}s)" for i in sampled_blink_indices]
fs_blink = build_contact_sheet(fs_blink_frames, fs_blink_titles, cols=4, cell_size=(384, 384))
fs_blink.save(os.path.join(evidence_dir, "04_filmstrip_blink_articulation.png"))
print("Saved 04_filmstrip_blink_articulation.png")

# C. Actions Grid Contact Sheet (6 key actions)
print("\n--- Building Actions Grid Contact Sheet ---")
actions_list = [
    (engine.render_frame(expression="neutral", expr_intensity=0.0), "1. Neutral Baseline (Pristine)"),
    (engine.render_frame(blink_l=1.0, blink_r=1.0), "2. Eyelid Blink (100% Occlusion)"),
    (engine.render_frame(gaze_x=-0.85, gaze_y=-0.1), "3. Gaze Shift Left (-0.85)"),
    (engine.render_frame(gaze_x=0.85, gaze_y=-0.1), "4. Gaze Shift Right (+0.85)"),
    (engine.render_frame(expression="gentle_smile", expr_intensity=1.0), "5. Gentle Smile (Remediated)"),
    (engine.render_frame(expression="thinking", expr_intensity=1.0), "6. Thinking Expression"),
]
fs_actions = build_contact_sheet([a[0] for a in actions_list], [a[1] for a in actions_list], cols=3, cell_size=(384, 384))
fs_actions.save(os.path.join(evidence_dir, "05_actions_grid_contact_sheet.png"))
print("Saved 05_actions_grid_contact_sheet.png")

# D. Original Priya vs Photoreal Priya Side-by-Side Comparison
print("\n--- Building Original vs Photoreal Comparison ---")
orig_path = "data/storage/images/char_priya_1795024716537.png"
orig_engine = LivingCharacterEngine(orig_path)
orig_neut = orig_engine.render_frame(expression="neutral", expr_intensity=0.0)
orig_smile = orig_engine.render_frame(expression="gentle_smile", expr_intensity=1.0)

photo_neut = engine.render_frame(expression="neutral", expr_intensity=0.0)
photo_smile = engine.render_frame(expression="gentle_smile", expr_intensity=1.0)

comp_sheet = Image.new("RGB", (1024, 1140), (15, 23, 42))
draw = ImageDraw.Draw(comp_sheet)
comp_sheet.paste(orig_neut.resize((512, 512), Image.Resampling.LANCZOS), (0, 50))
comp_sheet.paste(photo_neut.resize((512, 512), Image.Resampling.LANCZOS), (512, 50))
comp_sheet.paste(orig_smile.resize((512, 512), Image.Resampling.LANCZOS), (0, 620))
comp_sheet.paste(photo_smile.resize((512, 512), Image.Resampling.LANCZOS), (512, 620))

draw.text((20, 15), "ORIGINAL PRIYA: Neutral (Stylized/Doll-like)", fill=(248, 113, 113))
draw.text((532, 15), "REMEDIATED PRIYA: Neutral (Photorealistic 35mm)", fill=(52, 211, 153))
draw.text((20, 580), "ORIGINAL PRIYA: Smile (Stretched Jaw & Lip Corners)", fill=(248, 113, 113))
draw.text((532, 580), "REMEDIATED PRIYA: Smile (Natural Vermilion Lift)", fill=(52, 211, 153))

comp_sheet.save(os.path.join(evidence_dir, "06_original_vs_photoreal_smile_comparison.png"))
print("Saved 06_original_vs_photoreal_smile_comparison.png")

print("\nALL SPRINT 6.1.2 VISUAL EVIDENCE ASSETS CREATED SUCCESSFULLY!")
