#!/usr/bin/env python3
"""
Sprint 6.1.4: Inspect & Compare Portrait Candidates
Generates:
1. Full portrait comparison sheet (4 candidates)
2. Facial close-up comparison
3. Eye and eyelid close-up comparison
4. Skin and hair detail comparison
Evaluates anatomical realism, eyelid exposure, and skin texture.
"""
import os
import sys
import platform

if not platform.mac_ver()[0]:
    platform.mac_ver = lambda: ("14.5.0", ("", "", ""), "arm64")

from PIL import Image, ImageDraw, ImageFont
import numpy as np

cand_dir = os.path.abspath("docs/sprint6_1_4_evidence/candidates")
out_dir = os.path.abspath("docs/sprint6_1_4_evidence")
os.makedirs(out_dir, exist_ok=True)

candidates = [
    ("candidate_1_seed404", "Candidate 1 (Natural Documentary - Seed 404)"),
    ("candidate_2_seed505", "Candidate 2 (Authentic Editorial - Seed 505)"),
    ("candidate_3_seed606", "Candidate 3 (Natural Studio 85mm - Seed 606)"),
    ("candidate_4_seed707", "Candidate 4 (Realistic Naturalist - Seed 707)"),
]

imgs = []
for cid, label in candidates:
    p = os.path.join(cand_dir, f"{cid}.png")
    imgs.append((Image.open(p).convert("RGB"), label))

# 1. Full Portrait Comparison Sheet (1x4 grid)
comp_w = 400 * 4 + 50
comp_h = 450 + 60
sheet1 = Image.new("RGB", (comp_w, comp_h), (15, 23, 42))
draw1 = ImageDraw.Draw(sheet1)
draw1.text((30, 20), "AURAVO STUDIO SPRINT 6.1.4 — PHOTOREALISTIC CANDIDATES COMPARISON", fill=(255, 255, 255))

for i, (im, label) in enumerate(imgs):
    thumb = im.resize((400, 400), Image.Resampling.LANCZOS)
    x = 10 + i * 410
    sheet1.paste(thumb, (x, 50))
    draw1.text((x + 10, 460), label, fill=(226, 232, 240))

sheet1_path = os.path.join(out_dir, "02_portrait_candidates_comparison.png")
sheet1.save(sheet1_path)
print(f"Saved {sheet1_path}")

# 2. Facial Close-Up Comparison (crop [220, 150, 800, 730])
sheet2 = Image.new("RGB", (comp_w, comp_h), (15, 23, 42))
draw2 = ImageDraw.Draw(sheet2)
draw2.text((30, 20), "FACIAL ANATOMY & PROPORTIONS CLOSE-UP (SPRINT 6.1.4 CANDIDATES)", fill=(255, 255, 255))

for i, (im, label) in enumerate(imgs):
    face_crop = im.crop((220, 150, 800, 730)).resize((400, 400), Image.Resampling.LANCZOS)
    x = 10 + i * 410
    sheet2.paste(face_crop, (x, 50))
    draw2.text((x + 10, 460), label, fill=(226, 232, 240))

sheet2_path = os.path.join(out_dir, "04_facial_closeup_comparison.png")
sheet2.save(sheet2_path)
print(f"Saved {sheet2_path}")

# 3. Eye & Eyelid Anatomy Comparison (crop [320, 260, 700, 460])
sheet3 = Image.new("RGB", (comp_w, 300), (15, 23, 42))
draw3 = ImageDraw.Draw(sheet3)
draw3.text((30, 20), "EYE & EYELID ANATOMY CLOSE-UP (EXAMINING PALPEBRAL FOLD & SKIN EXPOSURE)", fill=(255, 255, 255))

for i, (im, label) in enumerate(imgs):
    eye_crop = im.crop((320, 260, 700, 460)).resize((400, 210), Image.Resampling.LANCZOS)
    x = 10 + i * 410
    sheet3.paste(eye_crop, (x, 50))
    draw3.text((x + 10, 270), label, fill=(226, 232, 240))

sheet3_path = os.path.join(out_dir, "05_eye_eyelid_comparison.png")
sheet3.save(sheet3_path)
print(f"Saved {sheet3_path}")

# 4. Skin & Hair Detail Comparison (crop [450, 350, 750, 650])
sheet4 = Image.new("RGB", (comp_w, comp_h), (15, 23, 42))
draw4 = ImageDraw.Draw(sheet4)
draw4.text((30, 20), "SKIN MICRO-TEXTURE, PORES & HAIR STRAND CLOSE-UP", fill=(255, 255, 255))

for i, (im, label) in enumerate(imgs):
    skin_crop = im.crop((450, 350, 750, 650)).resize((400, 400), Image.Resampling.LANCZOS)
    x = 10 + i * 410
    sheet4.paste(skin_crop, (x, 50))
    draw4.text((x + 10, 460), label, fill=(226, 232, 240))

sheet4_path = os.path.join(out_dir, "05b_skin_hair_detail_comparison.png")
sheet4.save(sheet4_path)
print(f"Saved {sheet4_path}")

# Quantitative analysis of skin texture and eye landmarks
print("\n--- Quantitative Image & Landmark Analysis ---")
for i, (im, label) in enumerate(imgs):
    arr = np.array(im).astype(float)
    # High frequency energy in cheek region (Laplacian variance of skin)
    cheek = arr[400:600, 350:500, :]
    gray = np.mean(cheek, axis=2)
    # Discrete Laplacian variance
    lap = np.abs(gray[:-2, 1:-1] + gray[2:, 1:-1] + gray[1:-1, :-2] + gray[1:-1, 2:] - 4*gray[1:-1, 1:-1])
    lap_var = np.mean(lap)
    print(f"{label}:")
    print(f"  Cheek Texture Micro-variance (Pores): {lap_var:.2f}")
    print(f"  Mean Skin Tone (RGB): [{np.mean(cheek[:,:,0]):.1f}, {np.mean(cheek[:,:,1]):.1f}, {np.mean(cheek[:,:,2]):.1f}]")
