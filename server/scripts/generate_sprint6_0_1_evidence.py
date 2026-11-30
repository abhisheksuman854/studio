#!/usr/bin/env python3
"""
Auravo Studio - Sprint 6.0.1 Evidence & Benchmark Generator
Facial Animation Visual Quality & Natural Articulation Remediation
"""

import os
import sys
import time
import math
import subprocess

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFont

# Import engine
from server.scripts.generate_facial_motion import LivingCharacterEngine, build_contact_sheet

EVIDENCE_DIR = os.path.abspath("docs/sprint6_0_1_evidence")
os.makedirs(EVIDENCE_DIR, exist_ok=True)


def measure_pipeline(image_path: str):
    """Profile full rendering pipeline across detection, deformation, frame gen, encoding."""
    print(f"\n[Benchmark] Profiling pipeline for {image_path}...")
    
    # 1. Landmark detection
    t0 = time.time()
    engine = LivingCharacterEngine(image_path)
    t_detect = (time.time() - t0) * 1000.0
    
    # 2. Deformation field computation (single frame)
    t0 = time.time()
    disp = engine._compute_displacement_field(
        blink_l=0.5,
        gaze_x=-0.5,
        expression="gentle_smile",
        expr_intensity=1.0,
        head_y=1.0
    )
    t_deform = (time.time() - t0) * 1000.0
    
    # 3. Complete frame generation (including grid_sample & tensor-to-PIL conversion)
    t0 = time.time()
    frame = engine.render_frame(
        blink_l=0.5,
        gaze_x=-0.5,
        expression="gentle_smile",
        expr_intensity=1.0,
        head_y=1.0
    )
    t_frame = (time.time() - t0) * 1000.0
    
    print(f"  Landmark detection time: {t_detect:.2f} ms")
    print(f"  Deformation computation: {t_deform:.2f} ms")
    print(f"  Frame generation total:  {t_frame:.2f} ms")
    print(f"  Execution device:        {engine.device}")
    
    return {
        "detect_ms": t_detect,
        "deform_ms": t_deform,
        "frame_ms": t_frame,
        "device": str(engine.device)
    }


def generate_side_by_side_visuals():
    priya_path = "data/storage/images/char_priya_1795024716537.png"
    engine = LivingCharacterEngine(priya_path)
    
    # Neutral reference
    neutral = engine.orig_pil
    neutral.save(os.path.join(EVIDENCE_DIR, "01_original_neutral_portrait.png"))
    
    # 1. Blink side-by-side (Neutral vs 50% Blink vs 100% Closed Blink)
    blink_50 = engine.render_frame(blink_l=0.5, blink_r=0.5)
    blink_100 = engine.render_frame(blink_l=1.0, blink_r=1.0)
    blink_sheet = build_contact_sheet(
        [neutral, blink_50, blink_100],
        ["Neutral Baseline (Open Eye)", "Remediated Blink 50% (Descending Eyelid)", "Remediated Blink 100% (Natural Eyelid Closure)"],
        cols=3,
        cell_size=(384, 384)
    )
    blink_sheet.save(os.path.join(EVIDENCE_DIR, "02_side_by_side_blink_comparison.png"))
    print("Saved 02_side_by_side_blink_comparison.png")

    # 2. Eye Gaze side-by-side (Neutral vs Look Left vs Look Right)
    gaze_l = engine.render_frame(gaze_x=-0.85, gaze_y=-0.1)
    gaze_r = engine.render_frame(gaze_x=0.85, gaze_y=-0.1)
    gaze_sheet = build_contact_sheet(
        [gaze_l, neutral, gaze_r],
        ["Gaze: Glance Left (Rigid Iris Body)", "Gaze: Center (Neutral Baseline)", "Gaze: Glance Right (Rigid Iris Body)"],
        cols=3,
        cell_size=(384, 384)
    )
    gaze_sheet.save(os.path.join(EVIDENCE_DIR, "03_side_by_side_gaze_comparison.png"))
    print("Saved 03_side_by_side_gaze_comparison.png")

    # 3. Gentle Smile side-by-side (Neutral vs Gentle Smile 50% vs Gentle Smile 100%)
    smile_50 = engine.render_frame(expression="gentle_smile", expr_intensity=0.5)
    smile_100 = engine.render_frame(expression="gentle_smile", expr_intensity=1.0)
    smile_sheet = build_contact_sheet(
        [neutral, smile_50, smile_100],
        ["Neutral Rest", "Gentle Smile 50% (Warming Lip Arc)", "Gentle Smile 100% (Coordinated Lip & Cheek Arc)"],
        cols=3,
        cell_size=(384, 384)
    )
    smile_sheet.save(os.path.join(EVIDENCE_DIR, "04_side_by_side_smile_comparison.png"))
    print("Saved 04_side_by_side_smile_comparison.png")

    # 4. Neutral-to-Smile-to-Neutral Transition Filmstrip (7 keyframes)
    transition_intensities = [0.0, 0.25, 0.60, 1.0, 0.60, 0.25, 0.0]
    t_imgs = [engine.render_frame(expression="gentle_smile", expr_intensity=val) for val in transition_intensities]
    t_titles = [
        "1. Neutral (0%)",
        "2. Smile Warmup (25%)",
        "3. Smile Expanding (60%)",
        "4. Full Smile (100%)",
        "5. Softening (60%)",
        "6. Settling (25%)",
        "7. Clean Neutral (0%)"
    ]
    transition_sheet = build_contact_sheet(t_imgs, t_titles, cols=7, cell_size=(240, 240))
    transition_sheet.save(os.path.join(EVIDENCE_DIR, "05_neutral_to_smile_transition_filmstrip.png"))
    print("Saved 05_neutral_to_smile_transition_filmstrip.png")

    # 5. Render full 6.0-second cohesive sequence & encode to MP4
    print("\nRendering remediated 6.0s sequence (180 frames)...")
    frames_dir = os.path.join(EVIDENCE_DIR, "raw_frames")
    t_seq_start = time.time()
    frames = engine.render_interaction_sequence(duration_sec=6.0, fps=30, output_dir=frames_dir)
    t_render_total = time.time() - t_seq_start
    print(f"Rendered 180 frames in {t_render_total:.2f} s ({t_render_total / 180.0 * 1000.0:.2f} ms/frame)")

    # Sample keyframes for combined sequence contact sheet
    sample_indices = [
        (0, "0.0s: Neutral Rest"),
        (36, "1.2s: Natural Blink (Closed)"),
        (63, "2.1s: Look Left (Rigid Iris)"),
        (114, "3.8s: Gentle Smile (Lip Arc)"),
        (130, "4.35s: Smile + Blink"),
        (179, "6.0s: Clean Return Neutral")
    ]
    seq_imgs = [frames[idx] for idx, _ in sample_indices]
    seq_titles = [t for _, t in sample_indices]
    seq_sheet = build_contact_sheet(seq_imgs, seq_titles, cols=6, cell_size=(280, 280))
    seq_sheet.save(os.path.join(EVIDENCE_DIR, "06_remediated_combined_sequence.png"))
    print("Saved 06_remediated_combined_sequence.png")

    # 6. Encode MP4 with FFmpeg
    mp4_path = os.path.join(EVIDENCE_DIR, "sprint6_0_1_exported_living_character.mp4")
    t_enc_start = time.time()
    ffmpeg_cmd = [
        "ffmpeg", "-y",
        "-framerate", "30",
        "-i", os.path.join(frames_dir, "frame_%04d.png"),
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-crf", "18",
        "-preset", "fast",
        mp4_path
    ]
    subprocess.run(ffmpeg_cmd, check=True, capture_output=True)
    t_enc_total = time.time() - t_enc_start
    print(f"Encoded MP4 in {t_enc_total:.2f} s: {mp4_path}")

    # 7. Secondary Character Verification: Maya
    print("\nVerifying secondary character: Maya...")
    maya_path = "data/storage/images/maya_portrait.jpg"
    maya_engine = LivingCharacterEngine(maya_path)
    maya_neutral = maya_engine.orig_pil
    maya_blink = maya_engine.render_frame(blink_l=1.0, blink_r=1.0)
    maya_gaze = maya_engine.render_frame(gaze_x=-0.85)
    maya_smile = maya_engine.render_frame(expression="gentle_smile", expr_intensity=1.0)
    
    maya_sheet = build_contact_sheet(
        [maya_neutral, maya_blink, maya_gaze, maya_smile],
        ["Maya: Neutral Baseline", "Maya: Remediated Blink (Closed)", "Maya: Remediated Gaze (Look Left)", "Maya: Remediated Gentle Smile"],
        cols=4,
        cell_size=(320, 320)
    )
    maya_sheet.save(os.path.join(EVIDENCE_DIR, "07_maya_character_compatibility.png"))
    print("Saved 07_maya_character_compatibility.png")


if __name__ == "__main__":
    priya_path = "data/storage/images/char_priya_1795024716537.png"
    bench = measure_pipeline(priya_path)
    generate_side_by_side_visuals()
    print("\n[Done] All Sprint 6.0.1 visual evidence generated successfully.")
