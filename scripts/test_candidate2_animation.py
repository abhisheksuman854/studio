#!/usr/bin/env python3
"""
Test Living Character Articulation on Candidate 2.
Evaluates blink, gaze, smile, thinking, and cohesive sequence.
"""
import os
import sys
import time
import json
import torch
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.abspath("."))
from server.scripts.generate_facial_motion import LivingCharacterEngine

c2_path = os.path.abspath("docs/sprint6_1_2_evidence/candidates/candidate_2_seed202.png")
out_dir = os.path.abspath("docs/sprint6_1_2_evidence/actions")
os.makedirs(out_dir, exist_ok=True)

print(f"Initializing LivingCharacterEngine with {c2_path}...")
engine = LivingCharacterEngine(c2_path)
print("Engine initialized successfully!")
print(f"Face Bounding Box: {engine.face_bb}")
print(f"Left Eye Box: {engine.leye_box}, Width: {engine.leye_width:.1f}, Height: {engine.leye_height:.1f}")
print(f"Right Eye Box: {engine.reye_box}, Width: {engine.reye_width:.1f}, Height: {engine.reye_height:.1f}")
print(f"Mouth Box: {engine.mouth_box}, Width: {engine.mouth_width:.1f}, Height: {engine.mouth_height:.1f}")

# 1. Neutral (0 displacement)
img_neutral = engine.render_frame(expression="neutral", expr_intensity=0.0)
neutral_path = os.path.join(out_dir, "01_action_neutral.png")
img_neutral.save(neutral_path)

# Verify identity match (L1 difference with original must be 0)
orig_arr = np.array(engine.orig_pil)
neut_arr = np.array(img_neutral)
l1_diff = float(np.mean(np.abs(orig_arr.astype(float) - neut_arr.astype(float))))
print(f"Neutral vs Original L1 diff: {l1_diff:.6f} (Must be exactly 0.0)")

# 2. Blink (100% closed)
img_blink = engine.render_frame(blink_l=1.0, blink_r=1.0)
blink_path = os.path.join(out_dir, "02_action_blink_closed.png")
img_blink.save(blink_path)
print("Blink rendered!")

# 3. Gaze Left
img_gaze_l = engine.render_frame(gaze_x=-0.85, gaze_y=-0.1)
gaze_l_path = os.path.join(out_dir, "03_action_gaze_left.png")
img_gaze_l.save(gaze_l_path)
print("Gaze Left rendered!")

# 4. Gaze Right
img_gaze_r = engine.render_frame(gaze_x=0.85, gaze_y=-0.1)
gaze_r_path = os.path.join(out_dir, "04_action_gaze_right.png")
img_gaze_r.save(gaze_r_path)
print("Gaze Right rendered!")

# 5. Gentle Smile
img_smile = engine.render_frame(expression="gentle_smile", expr_intensity=1.0)
smile_path = os.path.join(out_dir, "05_action_gentle_smile.png")
img_smile.save(smile_path)
print("Gentle Smile rendered!")

# 6. Thinking Expression
img_thinking = engine.render_frame(expression="thinking", expr_intensity=1.0)
thinking_path = os.path.join(out_dir, "06_action_thinking.png")
img_thinking.save(thinking_path)
print("Thinking rendered!")

print("\nAll action preview frames successfully generated!")
