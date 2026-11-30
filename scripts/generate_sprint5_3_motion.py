#!/usr/bin/env python3
"""
Sprint 5.3 Pose-Aware Kinematic Wave Generator.
Applies forward kinematics and Linear Blend Skinning (LBS) to the neutral-pose
Aria Dev character (neutral_candidate_1.png) to articulate a natural wave gesture
from rest, through lift, waving oscillation, and smooth settle.
Generates:
  1. aria_neutral_pose_wave_sprint5_3.mp4
  2. anatomy_landmark_overlay.png
  3. wave_animation_contact_sheet.png
"""
import os
import sys
import math
import subprocess
import json
import hashlib
import torch
import torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFont
import numpy as np

def generate_landmark_overlay(image_path, overlay_path, landmarks_r, landmarks_l):
    img = Image.open(image_path).convert("RGB")
    overlay = img.copy()
    draw = ImageDraw.Draw(overlay)

    # Right arm (viewer's left) - The active articulated limb
    for i in range(len(landmarks_r) - 1):
        draw.line([landmarks_r[i], landmarks_r[i+1]], fill=(255, 69, 0), width=6)
    
    names_r = ["J0: Shoulder", "J1: Elbow", "J2: Wrist", "J3: Hand Tip"]
    for i, (pt, name) in enumerate(zip(landmarks_r, names_r)):
        x, y = int(pt[0]), int(pt[1])
        draw.ellipse([x - 10, y - 10, x + 10, y + 10], fill=(255, 215, 0), outline=(0, 0, 0), width=2)
        # Background box for text
        draw.rectangle([x + 14, y - 12, x + 14 + len(name)*9, y + 12], fill=(24, 24, 27, 220))
        draw.text((x + 18, y - 8), name, fill=(255, 255, 255))

    # Left arm (viewer's right) - Passive rest limb
    for i in range(len(landmarks_l) - 1):
        draw.line([landmarks_l[i], landmarks_l[i+1]], fill=(0, 191, 255), width=4)
    names_l = ["L_J0: Shoulder", "L_J1: Elbow", "L_J2: Wrist", "L_J3: Hand Tip"]
    for i, (pt, name) in enumerate(zip(landmarks_l, names_l)):
        x, y = int(pt[0]), int(pt[1])
        draw.ellipse([x - 8, y - 8, x + 8, y + 8], fill=(50, 205, 50), outline=(0, 0, 0), width=2)
        draw.rectangle([x - 14 - len(name)*9, y - 12, x - 14, y + 12], fill=(24, 24, 27, 220))
        draw.text((x - 10 - len(name)*9, y - 8), name, fill=(255, 255, 255))

    overlay.save(overlay_path, format="PNG")
    print(f"[Sprint 5.3] Saved landmark overlay to {overlay_path}")

def main():
    evidence_dir = os.path.abspath("docs/sprint5_3_evidence")
    input_image_path = os.path.join(evidence_dir, "neutral_candidate_1.png")
    output_video_path = os.path.join(evidence_dir, "aria_neutral_pose_wave_sprint5_3.mp4")
    overlay_path = os.path.join(evidence_dir, "anatomy_landmark_overlay.png")

    # Load source image
    src_pil = Image.open(input_image_path).convert("RGB")
    W, H = src_pil.size  # 768, 1024
    src_tensor = torch.from_numpy(np.array(src_pil)).float() / 255.0  # [H, W, 3]
    src_tensor = src_tensor.permute(2, 0, 1).unsqueeze(0)  # [1, 3, H, W]

    # Anatomical Landmarks calibrated to neutral_candidate_1.png
    # Measured in pixel coordinates [x, y]:
    # Character's Right Arm (Viewer's Left):
    J0_px = [300.0, 192.0]  # Right Shoulder
    J1_px = [245.0, 348.0]  # Right Elbow
    J2_px = [315.0, 452.0]  # Right Wrist
    J3_px = [328.0, 545.0]  # Right Hand Tip

    # Character's Left Arm (Viewer's Right, for overlay):
    LJ0_px = [472.0, 190.0]
    LJ1_px = [520.0, 345.0]
    LJ2_px = [488.0, 452.0]
    LJ3_px = [495.0, 545.0]

    generate_landmark_overlay(input_image_path, overlay_path, [J0_px, J1_px, J2_px, J3_px], [LJ0_px, LJ1_px, LJ2_px, LJ3_px])

    # Convert coordinates to normalized [-1, 1] grid space for PyTorch grid_sample
    def px_to_norm(pt):
        nx = (pt[0] / (W - 1)) * 2.0 - 1.0
        ny = (pt[1] / (H - 1)) * 2.0 - 1.0
        return torch.tensor([nx, ny], dtype=torch.float32)

    J0 = px_to_norm(J0_px)
    J1 = px_to_norm(J1_px)
    J2 = px_to_norm(J2_px)
    J3 = px_to_norm(J3_px)

    # Initial resting bone vectors in normalized space
    v1_0 = J1 - J0
    v2_0 = J2 - J1
    v3_0 = J3 - J2
    L1 = torch.norm(v1_0).item()
    L2 = torch.norm(v2_0).item()
    L3 = torch.norm(v3_0).item()

    theta1_0 = math.atan2(v1_0[1].item(), v1_0[0].item())
    theta2_0 = math.atan2(v2_0[1].item(), v2_0[0].item())
    theta3_0 = math.atan2(v3_0[1].item(), v3_0[0].item())

    # Create coordinate grid [1, H, W, 2] in normalized [-1, 1]
    y_coords = torch.linspace(-1.0, 1.0, H)
    x_coords = torch.linspace(-1.0, 1.0, W)
    grid_y, grid_x = torch.meshgrid(y_coords, x_coords, indexing='ij')
    base_grid = torch.stack((grid_x, grid_y), dim=-1).unsqueeze(0)  # [1, H, W, 2]

    # Compute Skinning Weights & Local Influence Masks
    # We construct smooth distance-based weights for Upper Arm (Bone 1), Forearm (Bone 2), Hand (Bone 3)
    def dist_to_segment(p, a, b):
        ap = p - a
        ab = b - a
        t = torch.clamp(torch.sum(ap * ab, dim=-1) / (torch.sum(ab * ab) + 1e-8), 0.0, 1.0)
        proj = a + t.unsqueeze(-1) * ab
        return torch.norm(p - proj, dim=-1)

    pts = base_grid.squeeze(0)  # [H, W, 2]
    d1 = dist_to_segment(pts, J0, J1)
    d2 = dist_to_segment(pts, J1, J2)
    d3 = dist_to_segment(pts, J2, J3)

    sigma1 = 0.12
    sigma2 = 0.10
    sigma3 = 0.08

    raw_w1 = torch.exp(- (d1 ** 2) / (2 * sigma1 ** 2))
    raw_w2 = torch.exp(- (d2 ** 2) / (2 * sigma2 ** 2))
    raw_w3 = torch.exp(- (d3 ** 2) / (2 * sigma3 ** 2))

    # Spatial influence bounding box for character's right arm (viewer's left)
    # Strictly isolates arm so torso, face, hair, and background outside the arm are untouched
    x_max_norm = (370.0 / (W - 1)) * 2.0 - 1.0
    y_min_norm = (160.0 / (H - 1)) * 2.0 - 1.0
    y_max_norm = (660.0 / (H - 1)) * 2.0 - 1.0

    mask_x = torch.clamp((x_max_norm - grid_x) / 0.08, 0.0, 1.0)
    mask_y = torch.clamp((grid_y - y_min_norm) / 0.06, 0.0, 1.0) * torch.clamp((y_max_norm - grid_y) / 0.06, 0.0, 1.0)
    arm_region_mask = mask_x * mask_y  # [H, W]

    # Combine with Partition of Unity
    sum_w = raw_w1 + raw_w2 + raw_w3 + 1e-6
    w1 = (raw_w1 / sum_w) * arm_region_mask
    w2 = (raw_w2 / sum_w) * arm_region_mask
    w3 = (raw_w3 / sum_w) * arm_region_mask
    w0 = torch.clamp(1.0 - (w1 + w2 + w3), 0.0, 1.0)

    # Hand tip receives pure rigid transformation
    hand_mask = torch.clamp(1.0 - d3 / 0.07, 0.0, 1.0) * arm_region_mask
    w3 = torch.clamp(w3 + 0.5 * hand_mask, 0.0, 1.0)
    total_w = w0 + w1 + w2 + w3
    w0, w1, w2, w3 = w0 / total_w, w1 / total_w, w2 / total_w, w3 / total_w

    # Setup animation parameters
    fps = 30
    duration = 2.0
    total_frames = int(fps * duration)  # 60 frames

    frames = []
    print(f"[Sprint 5.3] Generating {total_frames} frames of natural pose-aware wave...")

    for i in range(total_frames):
        u = i / (total_frames - 1)  # normalized time [0, 1]

        # Temporal envelope: Raised-cosine bell curve E(u) = sin^2(pi * u)
        # Guarantees E(0) = E(1) = 0 and dE/du(0) = dE/du(1) = 0 (perfect loopability)
        E_t = math.sin(math.pi * u) ** 2

        # 1. Arm Lift: Shoulder rotates upper arm outward and upward
        # Resting theta1_0 is ~109 deg. We rotate up by ~65 degrees
        lift_angle = - math.radians(65.0) * E_t
        theta1 = theta1_0 + lift_angle

        # Forward kinematics for Elbow (J1)
        J1_t = J0 + torch.tensor([L1 * math.cos(theta1), L1 * math.sin(theta1)])

        # 2. Forearm Flexion & Waving Oscillation:
        # Elbow bends upward by ~75 deg plus 2 cycles of waving oscillation
        flex_angle = - math.radians(75.0) * E_t
        wave_cycles = 2.0
        wave_osc = math.radians(16.0) * math.sin(2 * math.pi * wave_cycles * u) * E_t
        theta2 = theta2_0 + flex_angle + wave_osc

        # Forward kinematics for Wrist (J2)
        J2_t = J1_t + torch.tensor([L2 * math.cos(theta2), L2 * math.sin(theta2)])

        # 3. Wrist & Hand Articulation:
        # Wrist follows forearm with slight phase lag (0.25 pi)
        wrist_osc = math.radians(12.0) * math.sin(2 * math.pi * wave_cycles * u - 0.25 * math.pi) * E_t
        theta3 = theta3_0 + flex_angle + wrist_osc

        # Forward kinematics for Hand Tip (J3)
        J3_t = J2_t + torch.tensor([L3 * math.cos(theta3), L3 * math.sin(theta3)])

        # Compute Rigid Transformation Displacements for each bone:
        # For Upper Arm (Bone 1): centered at J0
        d_theta1 = theta1 - theta1_0
        cos1, sin1 = math.cos(d_theta1), math.sin(d_theta1)
        # Deformed coord relative to J0
        # Inverse mapping: x_src = R_inv * (x_def - J0) + J0
        # Displ = x_src - x_def = (R_inv - I) * (x - J0)
        # where R_inv rotates by -d_theta
        cos1_inv, sin1_inv = math.cos(-d_theta1), math.sin(-d_theta1)
        rx1 = (grid_x - J0[0]) * (cos1_inv - 1.0) - (grid_y - J0[1]) * sin1_inv
        ry1 = (grid_x - J0[0]) * sin1_inv + (grid_y - J0[1]) * (cos1_inv - 1.0)

        # For Forearm (Bone 2): centered at J1_t
        d_theta2 = theta2 - theta2_0
        cos2_inv, sin2_inv = math.cos(-d_theta2), math.sin(-d_theta2)
        # Shift relative to J1_t back to J1
        delta_J1 = J1_t - J1
        rx2 = (grid_x - J1_t[0]) * (cos2_inv - 1.0) - (grid_y - J1_t[1]) * sin2_inv - delta_J1[0]
        ry2 = (grid_x - J1_t[0]) * sin2_inv + (grid_y - J1_t[1]) * (cos2_inv - 1.0) - delta_J1[1]

        # For Hand (Bone 3): centered at J2_t
        d_theta3 = theta3 - theta3_0
        cos3_inv, sin3_inv = math.cos(-d_theta3), math.sin(-d_theta3)
        delta_J2 = J2_t - J2
        rx3 = (grid_x - J2_t[0]) * (cos3_inv - 1.0) - (grid_y - J2_t[1]) * sin3_inv - delta_J2[0]
        ry3 = (grid_x - J2_t[0]) * sin3_inv + (grid_y - J2_t[1]) * (cos3_inv - 1.0) - delta_J2[1]

        # Linear Blend Skinning displacement
        disp_x = w1 * rx1 + w2 * rx2 + w3 * rx3
        disp_y = w1 * ry1 + w2 * ry2 + w3 * ry3

        warp_grid = torch.stack((grid_x + disp_x, grid_y + disp_y), dim=-1).unsqueeze(0)  # [1, H, W, 2]

        with torch.no_grad():
            warped = F.grid_sample(src_tensor, warp_grid, mode='bilinear', padding_mode='border', align_corners=True)

        frame_np = (warped.squeeze(0).permute(1, 2, 0).clamp(0, 1).numpy() * 255.0).round().astype(np.uint8)
        frames.append(frame_np)

    # Encode to MP4 using FFmpeg
    temp_dir = "/tmp/sprint5_3_frames"
    os.makedirs(temp_dir, exist_ok=True)
    for idx, f in enumerate(frames):
        Image.fromarray(f).save(os.path.join(temp_dir, f"frame_{idx:04d}.png"))

    ffmpeg_cmd = [
        "ffmpeg", "-y",
        "-framerate", str(fps),
        "-i", os.path.join(temp_dir, "frame_%04d.png"),
        "-c:v", "libx264",
        "-profile:v", "high",
        "-pix_fmt", "yuv420p",
        "-crf", "18",
        output_video_path
    ]
    subprocess.run(ffmpeg_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"[Sprint 5.3] Video written to {output_video_path}")

    # Build Wave Animation Contact Sheet (6 milestone frames):
    # Milestones: Initial neutral (f0), Arm rising (f15), Elbow bending (f25),
    # Wave peak outward (f35), Wave peak inward (f45), Return to neutral (f59)
    milestones = [
        (0, "1. Initial Neutral Pose (t=0.00s)"),
        (15, "2. Arm Rising (t=0.50s)"),
        (25, "3. Elbow Bending (t=0.83s)"),
        (35, "4. Wave Peak Outward (t=1.17s)"),
        (45, "5. Wave Peak Inward (t=1.50s)"),
        (59, "6. Return to Neutral (t=2.00s)")
    ]

    cell_w, cell_h = 256, 341  # 3:4 ratio thumbnail
    margin = 15
    header_h = 45
    sheet_w = 3 * cell_w + 4 * margin
    sheet_h = 2 * cell_h + 3 * margin + 2 * header_h

    sheet = Image.new("RGB", (sheet_w, sheet_h), (24, 24, 27))
    draw_sheet = ImageDraw.Draw(sheet)

    for i, (f_idx, label) in enumerate(milestones):
        row = i // 3
        col = i % 3
        thumb = Image.fromarray(frames[f_idx]).resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        x = margin + col * (cell_w + margin)
        y = margin + row * (cell_h + margin + header_h) + header_h

        sheet.paste(thumb, (x, y))
        draw_sheet.rectangle([x - 1, y - 1, x + cell_w + 1, y + cell_h + 1], outline=(80, 80, 90), width=2)
        # Header box
        header_y = y - header_h
        draw_sheet.rectangle([x, header_y, x + cell_w, header_y + header_h - 6], fill=(39, 39, 42))
        draw_sheet.text((x + 10, header_y + 12), label, fill=(240, 240, 245))

    contact_sheet_path = os.path.join(evidence_dir, "wave_animation_contact_sheet.png")
    sheet.save(contact_sheet_path, format="PNG")
    print(f"[Sprint 5.3] Saved wave animation contact sheet to {contact_sheet_path}")

    # Compute video hash and stats
    file_size = os.path.getsize(output_video_path)
    with open(output_video_path, "rb") as f:
        sha256 = hashlib.sha256(f.read()).hexdigest()

    # Measure facial stability:
    # Crop facial region (x in [260, 510], y in [20, 270]) across all frames and compute maximum pixel difference
    face_diffs = []
    f0_face = frames[0][20:270, 260:510].astype(np.float32) / 255.0
    for idx in range(1, total_frames):
        f_face = frames[idx][20:270, 260:510].astype(np.float32) / 255.0
        diff = np.mean(np.abs(f_face - f0_face))
        face_diffs.append(diff)
    max_face_diff = float(np.max(face_diffs))
    mean_face_diff = float(np.mean(face_diffs))

    print(f"\n[Sprint 5.3] Motion Verification:")
    print(f"  - File size: {file_size} bytes")
    print(f"  - SHA-256: {sha256}")
    print(f"  - Mean facial drift: {mean_face_diff:.6f}")
    print(f"  - Max facial drift: {max_face_diff:.6f}")

if __name__ == "__main__":
    main()
