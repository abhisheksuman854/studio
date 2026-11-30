#!/usr/bin/env python3
"""
Sprint 5.4 Natural Wave Prototype Generator (Layer Decomposition & Piece-Wise Rigid Kinematics).
Implements Approach B:
  1. Base Plate Inpainting: Reconstructs the clean trouser hip and studio background behind the arm.
  2. Multi-Layer Skeletal Rig:
     - Upper Arm Layer (Shoulder J0 -> Elbow J1)
     - Forearm Layer (Elbow J1 -> Wrist J2)
     - Hand Layer (Wrist J2 -> Hand Tip J3)
  3. Forward Kinematic Articulation:
     - Shoulder rotates arm outward & upward
     - Elbow flexes forearm into greeting height
     - Hand articulates a natural side-to-side greeting wave
  4. Layer Compositing & Anti-Aliased Alpha Blending:
     - Renders clean base plate, then articulated arm segments in depth order.
     - 100% preserves face, hair, torso, legs, and background.
"""
import os
import sys
import math
import subprocess
import json
import hashlib
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

def main():
    evidence_dir = os.path.abspath("docs/sprint5_4_evidence")
    os.makedirs(evidence_dir, exist_ok=True)
    src_path = os.path.abspath("docs/sprint5_3_evidence/neutral_candidate_1.png")

    src_img = Image.open(src_path).convert("RGBA")
    W, H = src_img.size  # 768, 1024

    # 1. Landmarks
    J0 = np.array([300.0, 192.0])  # Shoulder
    J1 = np.array([245.0, 348.0])  # Elbow
    J2 = np.array([315.0, 452.0])  # Wrist
    J3 = np.array([328.0, 545.0])  # Hand Tip

    # Save Landmark Overlay
    overlay = src_img.convert("RGB").copy()
    draw_ov = ImageDraw.Draw(overlay)
    pts = [tuple(J0), tuple(J1), tuple(J2), tuple(J3)]
    for i in range(len(pts) - 1):
        draw_ov.line([pts[i], pts[i+1]], fill=(255, 69, 0), width=6)
    names = ["J0: Shoulder (300, 192)", "J1: Elbow (245, 348)", "J2: Wrist (315, 452)", "J3: Hand Tip (328, 545)"]
    for pt, name in zip(pts, names):
        x, y = int(pt[0]), int(pt[1])
        draw_ov.ellipse([x - 9, y - 9, x + 9, y + 9], fill=(255, 215, 0), outline=(0, 0, 0), width=2)
        draw_ov.rectangle([x + 14, y - 12, x + 14 + len(name)*8.5, y + 12], fill=(24, 24, 27, 230))
        draw_ov.text((x + 18, y - 8), name, fill=(255, 255, 255))
    overlay_path = os.path.join(evidence_dir, "sprint5_4_pose_landmark_overlay.png")
    overlay.save(overlay_path)
    print(f"[Sprint 5.4] Saved landmark overlay to {overlay_path}")

    # 2. Reconstruct Clean Base Plate (Inpainted hip & background)
    base_plate = src_img.convert("RGB").copy()
    base_arr = np.array(base_plate)

    # Inpaint the resting arm area on the base plate
    # For rows y in [200, 590]:
    for y in range(200, 590):
        # Trouser contour starts around y=380
        if y < 380:
            # Above waist: background is smooth grey
            bg_col = base_arr[y, 100:150].mean(axis=0)
            for x in range(200, 310):
                base_arr[y, x] = bg_col.astype(np.uint8)
        else:
            # Waist and thigh: trousers on the right, background on the left
            t_norm = (y - 380) / 210.0
            x_hip = int(322 - 8 * math.sin(t_norm * math.pi))
            bg_col = base_arr[y, 100:150].mean(axis=0)
            trouser_col = base_arr[y, 360:410].mean(axis=0)
            for x in range(200, 360):
                if x >= x_hip:
                    # Subtle trouser texture
                    n = (hash(y * 1337 + x) % 5) - 2
                    base_arr[y, x] = np.clip(trouser_col + n, 0, 255).astype(np.uint8)
                else:
                    n = (hash(y * 1337 + x) % 3) - 1
                    base_arr[y, x] = np.clip(bg_col + n, 0, 255).astype(np.uint8)

    base_plate_clean = Image.fromarray(base_arr)
    # Light smooth filter over the reconstructed inpaint patch
    patch_box = (195, 200, 365, 595)
    patch_blur = base_plate_clean.crop(patch_box).filter(ImageFilter.GaussianBlur(radius=1.0))
    base_plate_clean.paste(patch_blur, patch_box)

    # 3. Create High-Precision Alpha Masks for Limb Segments
    # A. Entire Right Arm Mask
    full_arm_mask = Image.new("L", (W, H), 0)
    draw_fam = ImageDraw.Draw(full_arm_mask)
    arm_contour = [
        (295, 192), (250, 220), (220, 280), (212, 335), (235, 390), (280, 440),
        (300, 475), (312, 520), (335, 575), (348, 560), (345, 510), (335, 460),
        (320, 410), (295, 360), (290, 310), (315, 250), (305, 205)
    ]
    draw_fam.polygon(arm_contour, fill=255)
    full_arm_mask = full_arm_mask.filter(ImageFilter.GaussianBlur(radius=1.5))

    # B. Upper Arm Segment (Shoulder to Elbow)
    upper_mask = Image.new("L", (W, H), 0)
    draw_um = ImageDraw.Draw(upper_mask)
    draw_um.polygon([
        (295, 192), (250, 220), (220, 280), (210, 340),
        (230, 370), (265, 370), (295, 355), (290, 310), (315, 250), (305, 205)
    ], fill=255)
    draw_um.ellipse([J1[0]-35, J1[1]-30, J1[0]+35, J1[1]+30], fill=255)  # Rounded elbow joint
    upper_mask = upper_mask.filter(ImageFilter.GaussianBlur(radius=1.5))

    # C. Forearm Segment (Elbow to Wrist)
    forearm_mask = Image.new("L", (W, H), 0)
    draw_fm = ImageDraw.Draw(forearm_mask)
    draw_fm.polygon([
        (215, 335), (235, 390), (280, 440), (315, 465),
        (335, 460), (320, 410), (295, 360), (260, 330)
    ], fill=255)
    draw_fm.ellipse([J1[0]-30, J1[1]-25, J1[0]+30, J1[1]+25], fill=255)  # Elbow cap
    draw_fm.ellipse([J2[0]-25, J2[1]-20, J2[0]+25, J2[1]+20], fill=255)  # Wrist cap
    forearm_mask = forearm_mask.filter(ImageFilter.GaussianBlur(radius=1.5))

    # D. Hand Segment (Wrist to Fingers)
    hand_mask = Image.new("L", (W, H), 0)
    draw_hm = ImageDraw.Draw(hand_mask)
    draw_hm.polygon([
        (280, 440), (300, 475), (312, 520), (335, 575),
        (348, 560), (345, 510), (335, 460), (310, 445)
    ], fill=255)
    draw_hm.ellipse([J2[0]-25, J2[1]-20, J2[0]+25, J2[1]+20], fill=255)  # Wrist overlap
    hand_mask = hand_mask.filter(ImageFilter.GaussianBlur(radius=1.5))

    # Save Character Segmentation Visual
    seg_vis = Image.new("RGB", (W, H), (24, 24, 27))
    seg_vis.paste(src_img.convert("RGB"), (0, 0))
    tint_layer = Image.new("RGBA", (W, H), (0, 255, 255, 140))
    seg_vis.paste(Image.composite(tint_layer, Image.new("RGBA", (W, H), (0,0,0,0)), full_arm_mask), (0, 0), full_arm_mask)
    seg_path = os.path.join(evidence_dir, "sprint5_4_character_segmentation.png")
    seg_vis.save(seg_path)
    print(f"[Sprint 5.4] Saved character segmentation to {seg_path}")

    # Extract Segmented Image Layers
    upper_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    upper_layer.paste(src_img, (0, 0), upper_mask)

    forearm_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    forearm_layer.paste(src_img, (0, 0), forearm_mask)

    hand_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    hand_layer.paste(src_img, (0, 0), hand_mask)

    full_arm_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    full_arm_layer.paste(src_img, (0, 0), full_arm_mask)

    # Save Layer Visualization (4 columns)
    thumb_w, thumb_h = 240, 320
    layer_vis = Image.new("RGB", (4 * thumb_w + 50, thumb_h + 60), (24, 24, 27))
    draw_lv = ImageDraw.Draw(layer_vis)
    layers_preview = [
        (base_plate_clean, "1. Clean Base Plate"),
        (upper_layer, "2. Upper Arm Layer"),
        (forearm_layer, "3. Forearm Layer"),
        (hand_layer, "4. Hand Layer")
    ]
    for i, (l_img, l_title) in enumerate(layers_preview):
        lx = 10 + i * (thumb_w + 10)
        th = l_img.resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
        layer_vis.paste(th, (lx, 40))
        draw_lv.rectangle([lx - 1, 39, lx + thumb_w + 1, 40 + thumb_h + 1], outline=(80, 80, 90), width=1)
        draw_lv.rectangle([lx, 10, lx + thumb_w, 35], fill=(39, 39, 42))
        draw_lv.text((lx + 10, 15), l_title, fill=(240, 240, 245))
    layer_vis_path = os.path.join(evidence_dir, "sprint5_4_layer_visualization.png")
    layer_vis.save(layer_vis_path)
    print(f"[Sprint 5.4] Saved layer visualization to {layer_vis_path}")

    # 4. Synthesize Natural Greeting Wave Animation
    fps = 30
    duration = 2.0
    total_frames = int(fps * duration)  # 60 frames
    frames = []

    print(f"[Sprint 5.4] Synthesizing {total_frames} frames of natural greeting wave...")

    # Helper function to rotate an image layer around a specific pivot point
    def rotate_layer_at_pivot(img_layer, pivot_xy, degrees, translate_xy=(0.0, 0.0)):
        """Rotates RGBA image around pivot_xy by degrees and translates by translate_xy with bicubic filtering."""
        # Formulate affine matrix:
        # P' = T * R * T_inv * P
        rad = math.radians(-degrees)  # PIL affine uses inverse mapping
        cos_a = math.cos(rad)
        sin_a = math.sin(rad)
        px, py = pivot_xy
        tx, ty = translate_xy

        # Forward transform:
        # x' = cos(a)*(x - px) - sin(a)*(y - py) + px + tx
        # y' = sin(a)*(x - px) + cos(a)*(y - py) + py + ty
        # Inverse transform for PIL (maps destination x', y' to source x, y):
        # x = cos(-a)*(x' - px - tx) - sin(-a)*(y' - py - ty) + px
        # y = sin(-a)*(x' - px - tx) + cos(-a)*(y' - py - ty) + py
        cos_inv = math.cos(rad)
        sin_inv = math.sin(rad)

        a = cos_inv
        b = -sin_inv
        c = - (px + tx) * cos_inv + (py + ty) * sin_inv + px
        d = sin_inv
        e = cos_inv
        f = - (px + tx) * sin_inv - (py + ty) * cos_inv + py

        return img_layer.transform(
            img_layer.size,
            Image.Transform.AFFINE,
            (a, b, c, d, e, f),
            resample=Image.Resampling.BICUBIC
        )

    for i in range(total_frames):
        u = float(i) / max(1, total_frames - 1)
        env = math.sin(math.pi * u) ** 2  # Raised-cosine C^1 bell curve

        # Natural Greeting Wave Kinematics:
        # Phase 1: Shoulder Abduction: Upper arm lifts outward and upward by ~28 degrees
        theta_upper = -28.0 * env

        # Shoulder Pivot J0 = (300, 192)
        # Compute deformed position of Elbow J1:
        rad_u = math.radians(theta_upper)
        vec_elbow = J1 - J0
        J1_prime = J0 + np.array([
            vec_elbow[0] * math.cos(rad_u) - vec_elbow[1] * math.sin(rad_u),
            vec_elbow[0] * math.sin(rad_u) + vec_elbow[1] * math.cos(rad_u)
        ])
        trans_elbow = J1_prime - J1

        # Phase 2: Forearm Flexion & Wave Oscillation:
        # Forearm flexes upward by -42 degrees + 2 cycles of greeting wave oscillation (+/- 14 degrees)
        elbow_flex = -42.0 * env
        wave_osc = 14.0 * math.sin(4.0 * math.pi * u) * env
        theta_forearm = theta_upper + elbow_flex + wave_osc

        # Compute deformed position of Wrist J2:
        rad_f = math.radians(theta_forearm)
        vec_wrist = J2 - J1
        J2_prime = J1_prime + np.array([
            vec_wrist[0] * math.cos(rad_f) - vec_wrist[1] * math.sin(rad_f),
            vec_wrist[0] * math.sin(rad_f) + vec_wrist[1] * math.cos(rad_f)
        ])
        trans_wrist = J2_prime - J2

        # Phase 3: Hand Articulation:
        # Wrist articulates with natural phase lag (0.20 pi)
        wrist_osc = 12.0 * math.sin(4.0 * math.pi * u - 0.20 * math.pi) * env
        theta_hand = theta_forearm + wrist_osc

        # Render Deformed Layers:
        # A. Upper Arm: Rotated at Shoulder J0
        upper_deformed = rotate_layer_at_pivot(upper_layer, (J0[0], J0[1]), theta_upper)

        # B. Forearm: Rotated around original J1, then translated by trans_elbow
        forearm_deformed = rotate_layer_at_pivot(forearm_layer, (J1[0], J1[1]), theta_forearm, (trans_elbow[0], trans_elbow[1]))

        # C. Hand: Rotated around original J2, then translated by trans_wrist
        hand_deformed = rotate_layer_at_pivot(hand_layer, (J2[0], J2[1]), theta_hand, (trans_wrist[0], trans_wrist[1]))

        # Composite in Depth Order:
        # 1. Base Plate (Inpainted clean hip & background)
        frame_comp = base_plate_clean.copy()
        # 2. Upper Arm
        frame_comp.paste(upper_deformed, (0, 0), upper_deformed)
        # 3. Forearm
        frame_comp.paste(forearm_deformed, (0, 0), forearm_deformed)
        # 4. Hand
        frame_comp.paste(hand_deformed, (0, 0), hand_deformed)

        frames.append(np.array(frame_comp))

    # Encode Video using FFmpeg
    output_video_path = os.path.join(evidence_dir, "aria_natural_wave_sprint5_4.mp4")
    temp_dir = "/tmp/sprint5_4_frames"
    os.makedirs(temp_dir, exist_ok=True)
    for idx, f in enumerate(frames):
        Image.fromarray(f).save(os.path.join(temp_dir, f"frame_{idx:04d}.png"))

    subprocess.run([
        "ffmpeg", "-y", "-framerate", "30",
        "-i", os.path.join(temp_dir, "frame_%04d.png"),
        "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", "18",
        output_video_path
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"[Sprint 5.4] Video written to {output_video_path}")

    # Build Direct Before/After & Progression Contact Sheet
    # Row 1: Direct comparison with Sprint 5.3:
    #   Col 1: Sprint 5.4 Initial Neutral (t=0.00s)
    #   Col 2: Sprint 5.3 Sheared Hip Seam Defect (t=1.00s)
    #   Col 3: Sprint 5.4 Natural Greeting Wave Peak (t=1.00s)
    # Row 2: Sprint 5.4 Motion Progression:
    #   Col 1: Arm Rising (t=0.40s)
    #   Col 2: Waving Oscillation (t=1.40s)
    #   Col 3: Return to Neutral (t=2.00s)
    sprint5_3_video = os.path.abspath("docs/sprint5_3_evidence/aria_neutral_pose_wave_sprint5_3.mp4")
    s5_3_peak_path = "/tmp/s5_3_peak_frame.png"
    subprocess.run([
        "ffmpeg", "-y", "-ss", "1.00", "-i", sprint5_3_video, "-vframes", "1", s5_3_peak_path
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    s5_3_peak_img = Image.open(s5_3_peak_path).convert("RGB")

    sheet_cells = [
        (Image.fromarray(frames[0]), "1. Sprint 5.4: Initial Neutral (t=0.00s)"),
        (s5_3_peak_img, "2. Sprint 5.3: Hip Seam Distortion Defect"),
        (Image.fromarray(frames[30]), "3. Sprint 5.4: Natural Wave Peak (Chest Height)"),
        (Image.fromarray(frames[12]), "4. Sprint 5.4: Arm Rising (t=0.40s)"),
        (Image.fromarray(frames[42]), "5. Sprint 5.4: Waving Oscillation (t=1.40s)"),
        (Image.fromarray(frames[59]), "6. Sprint 5.4: Smooth Return to Neutral (t=2.00s)")
    ]

    cell_w, cell_h = 256, 341
    margin = 15
    header_h = 45
    sheet_w = 3 * cell_w + 4 * margin
    sheet_h = 2 * cell_h + 3 * margin + 2 * header_h

    sheet = Image.new("RGB", (sheet_w, sheet_h), (24, 24, 27))
    draw_sheet = ImageDraw.Draw(sheet)

    for i, (thumb_img, label) in enumerate(sheet_cells):
        row = i // 3
        col = i % 3
        th = thumb_img.resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        x = margin + col * (cell_w + margin)
        y = margin + row * (cell_h + margin + header_h) + header_h
        sheet.paste(th, (x, y))
        draw_sheet.rectangle([x - 1, y - 1, x + cell_w + 1, y + cell_h + 1], outline=(80, 80, 90), width=2)
        header_y = y - header_h
        header_bg = (130, 30, 30) if "Sprint 5.3" in label else (39, 39, 42)
        draw_sheet.rectangle([x, header_y, x + cell_w, header_y + header_h - 6], fill=header_bg)
        draw_sheet.text((x + 8, header_y + 12), label, fill=(240, 240, 245))

    contact_path = os.path.join(evidence_dir, "sprint5_4_wave_contact_sheet.png")
    sheet.save(contact_path, format="PNG")
    print(f"[Sprint 5.4] Saved contact sheet to {contact_path}")

    # Compute video hash and stats
    file_size = os.path.getsize(output_video_path)
    with open(output_video_path, "rb") as f:
        sha256 = hashlib.sha256(f.read()).hexdigest()

    # Measure facial stability
    face_diffs = []
    f0_face = frames[0][20:250, 260:510].astype(np.float32) / 255.0
    for idx in range(1, total_frames):
        f_face = frames[idx][20:250, 260:510].astype(np.float32) / 255.0
        face_diffs.append(np.mean(np.abs(f_face - f0_face)))
    mean_face_diff = float(np.mean(face_diffs))
    max_face_diff = float(np.max(face_diffs))

    print(f"\n[Sprint 5.4] Verification:")
    print(f"  - Output Video: {output_video_path}")
    print(f"  - File Size: {file_size} bytes")
    print(f"  - SHA-256: {sha256}")
    print(f"  - Mean Facial Drift: {mean_face_diff:.8f}")
    print(f"  - Max Facial Drift: {max_face_diff:.8f}")

if __name__ == "__main__":
    main()
