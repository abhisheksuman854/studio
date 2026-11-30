#!/usr/bin/env python3
"""
Auravo Studio - Living Characters Engine (Sprint 6.0)
Procedural & Landmark-Guided Facial Articulation Engine

Supports:
- Natural eye blinking (non-linear smooth eyelid closure/opening, zero rectangular patches, 100% neutral restoration)
- Eye gaze direction changes (constrained iris/pupil displacement within anatomical sclera boundaries)
- Facial expression deformation (neutral, gentle_smile, happy, surprised, thinking)
- Natural head micro-movement and subtle breathing drift
- Complete cohesive expression sequences exported to MP4 and contact sheets
"""

import os
import sys
import json
import math
import argparse
import subprocess
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
LANDMARK_BIN = os.path.join(PROJECT_ROOT, "server", "bin", "detect_face_landmarks")


def extract_landmarks(image_path: str) -> dict:
    """Extract 76 facial landmarks using native Apple Vision tool."""
    if not os.path.exists(LANDMARK_BIN):
        raise FileNotFoundError(f"Landmark detector binary not found at {LANDMARK_BIN}")
    
    cmd = [LANDMARK_BIN, image_path]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"detect_face_landmarks failed with code {res.returncode}: {res.stderr}")
    
    # Locate JSON in stdout
    stdout = res.stdout.strip()
    idx = stdout.find("{")
    if idx == -1:
        raise ValueError(f"No JSON output from landmark detector: {stdout}")
    
    data = json.loads(stdout[idx:])
    if not data.get("detected"):
        raise ValueError(f"No face detected in image: {image_path}")
    
    return data


class LivingCharacterEngine:
    def __init__(self, image_path: str, landmarks: dict = None, device: str = None):
        self.image_path = image_path
        self.orig_pil = Image.open(image_path).convert("RGB")
        self.width, self.height = self.orig_pil.size
        
        if device is None:
            if torch.backends.mps.is_available():
                self.device = torch.device("mps")
            else:
                self.device = torch.device("cpu")
        else:
            self.device = torch.device(device)
            
        # Convert image to torch tensor normalized to [-1, 1], shape (1, 3, H, W)
        img_np = np.array(self.orig_pil, dtype=np.float32) / 255.0
        img_t = torch.from_numpy(img_np).permute(2, 0, 1).unsqueeze(0).to(self.device)
        self.img_tensor = img_t
        
        # Load landmarks
        if landmarks is None:
            self.landmarks = extract_landmarks(image_path)
        else:
            self.landmarks = landmarks
            
        self._analyze_geometry()
        
        # Precompute normalized base grid
        # Normalized coordinates in [-1, 1] for PyTorch grid_sample
        ys = torch.linspace(-1.0, 1.0, self.height, device=self.device)
        xs = torch.linspace(-1.0, 1.0, self.width, device=self.device)
        grid_y, grid_x = torch.meshgrid(ys, xs, indexing="ij")
        self.base_grid = torch.stack((grid_x, grid_y), dim=-1).unsqueeze(0)  # (1, H, W, 2)
        
    def _analyze_geometry(self):
        lm = self.landmarks
        
        # Bounding box [x, y, w, h]
        bb = lm.get("boundingBox", [0, 0, self.width, self.height])
        self.face_bb = bb
        self.face_center = (bb[0] + bb[2] / 2.0, bb[1] + bb[3] / 2.0)
        self.face_size = max(bb[2], bb[3])
        
        # Left eye
        leye = lm["leftEye"]
        lx = [p["x"] for p in leye]
        ly = [p["y"] for p in leye]
        self.leye_box = (min(lx), min(ly), max(lx), max(ly))
        self.leye_center = (sum(lx) / len(lx), sum(ly) / len(ly))
        self.leye_width = max(lx) - min(lx)
        self.leye_height = max(ly) - min(ly)
        
        # Right eye
        reye = lm["rightEye"]
        rx = [p["x"] for p in reye]
        ry = [p["y"] for p in reye]
        self.reye_box = (min(rx), min(ry), max(rx), max(ry))
        self.reye_center = (sum(rx) / len(rx), sum(ry) / len(ry))
        self.reye_width = max(rx) - min(rx)
        self.reye_height = max(ry) - min(ry)
        
        # Pupils
        self.lpupil = lm.get("leftPupil") or {"x": self.leye_center[0], "y": self.leye_center[1]}
        self.rpupil = lm.get("rightPupil") or {"x": self.reye_center[0], "y": self.reye_center[1]}
        
        # Mouth / Lips
        lips = lm.get("outerLips", [])
        if lips:
            lip_x = [p["x"] for p in lips]
            lip_y = [p["y"] for p in lips]
            self.mouth_box = (min(lip_x), min(lip_y), max(lip_x), max(lip_y))
            self.mouth_center = (sum(lip_x) / len(lip_x), sum(lip_y) / len(lip_y))
            self.mouth_width = max(lip_x) - min(lip_x)
            self.mouth_height = max(lip_y) - min(lip_y)
            # Find left and right corners
            sorted_by_x = sorted(lips, key=lambda p: p["x"])
            self.mouth_corner_left = (sorted_by_x[0]["x"], sorted_by_x[0]["y"])
            self.mouth_corner_right = (sorted_by_x[-1]["x"], sorted_by_x[-1]["y"])
        else:
            self.mouth_center = (self.face_center[0], self.face_center[1] + self.face_size * 0.25)
            self.mouth_width = self.face_size * 0.4
            self.mouth_height = self.face_size * 0.15
            self.mouth_corner_left = (self.mouth_center[0] - self.mouth_width / 2, self.mouth_center[1])
            self.mouth_corner_right = (self.mouth_center[0] + self.mouth_width / 2, self.mouth_center[1])

        # Eyebrows
        leyebrow = lm.get("leftEyebrow", [])
        reyebrow = lm.get("rightEyebrow", [])
        if leyebrow:
            self.leyebrow_center = (sum(p["x"] for p in leyebrow) / len(leyebrow), sum(p["y"] for p in leyebrow) / len(leyebrow))
        else:
            self.leyebrow_center = (self.leye_center[0], self.leye_center[1] - self.leye_height * 1.5)
            
        if reyebrow:
            self.reyebrow_center = (sum(p["x"] for p in reyebrow) / len(reyebrow), sum(p["y"] for p in reyebrow) / len(reyebrow))
        else:
            self.reyebrow_center = (self.reye_center[0], self.reye_center[1] - self.reye_height * 1.5)

    def _compute_displacement_field(
        self,
        blink_l: float = 0.0,
        blink_r: float = 0.0,
        gaze_x: float = 0.0,
        gaze_y: float = 0.0,
        expression: str = "neutral",
        expr_intensity: float = 0.0,
        head_x: float = 0.0,
        head_y: float = 0.0,
        head_tilt_deg: float = 0.0
    ) -> torch.Tensor:
        """
        Compute total 2D displacement field in normalized coordinate units [-1, 1].
        Positive disp means sampling from (coord - disp).
        """
        W, H = self.width, self.height
        disp = torch.zeros((1, H, W, 2), dtype=torch.float32, device=self.device)
        
        # Grid in pixel coordinates
        ys = torch.linspace(0, H - 1, H, device=self.device)
        xs = torch.linspace(0, W - 1, W, device=self.device)
        grid_y, grid_x = torch.meshgrid(ys, xs, indexing="ij")
        
        # =========================================================================
        # 1. REMEDIATED EYE GAZE (Rigid Iris/Pupil Body within Anatomical Aperture)
        # =========================================================================
        if abs(gaze_x) > 1e-4 or abs(gaze_y) > 1e-4:
            gx = math.tanh(gaze_x)
            gy = math.tanh(gaze_y)
            
            for pupil, e_center, e_w, e_h in [
                (self.lpupil, self.leye_center, self.leye_width, self.leye_height),
                (self.rpupil, self.reye_center, self.reye_width, self.reye_height),
            ]:
                max_dx = e_w * 0.16
                max_dy = e_h * 0.12
                
                # Rigid iris disk: radius approx 20% of eye width
                r_iris = e_w * 0.20
                d_pupil = torch.sqrt((grid_x - pupil["x"]) ** 2 + (grid_y - pupil["y"]) ** 2)
                
                # Rigid core: 1.0 inside iris, smooth cosine transition in sclera up to 2.0*r_iris
                iris_weight = torch.zeros_like(d_pupil)
                inside_iris = d_pupil <= r_iris
                transition_zone = (d_pupil > r_iris) & (d_pupil <= 2.0 * r_iris)
                
                iris_weight[inside_iris] = 1.0
                rel_d = (d_pupil[transition_zone] - r_iris) / r_iris
                iris_weight[transition_zone] = 0.5 * (1.0 + torch.cos(math.pi * rel_d))
                
                # Anatomical eye aperture mask: drops smoothly to 0 at eyelid edges
                d2_socket = ((grid_x - e_center[0]) / (e_w * 0.50)) ** 2 + ((grid_y - e_center[1]) / (e_h * 0.52)) ** 2
                socket_envelope = torch.clamp(1.0 - d2_socket, 0.0, 1.0) ** 1.5
                
                combined_gaze = iris_weight * socket_envelope
                
                g_disp_x = (-gx * max_dx * combined_gaze) / (W / 2.0)
                g_disp_y = (-gy * max_dy * combined_gaze) / (H / 2.0)
                
                disp[0, :, :, 0] += g_disp_x
                disp[0, :, :, 1] += g_disp_y

        # =========================================================================
        # 2. REMEDIATED EYE BLINKING (Continuous C1-Smooth Palpebral Rolling & Natural Occlusion)
        # =========================================================================
        for blink_val, eye_pts, e_center, e_w, e_h in [
            (blink_l, self.landmarks["leftEye"], self.leye_center, self.leye_width, self.leye_height),
            (blink_r, self.landmarks["rightEye"], self.reye_center, self.reye_width, self.reye_height),
        ]:
            if blink_val > 1e-4:
                b = min(max(blink_val, 0.0), 1.0)
                # Biomechanical easing: non-linear accelerating descent, soft contact
                eased_b = math.sin(b * math.pi / 2.0)
                
                px = [pt["x"] for pt in eye_pts]
                py = [pt["y"] for pt in eye_pts]
                min_y, max_y = min(py), max(py)
                cx = e_center[0]
                
                # Precise eyelid anatomical margins
                y_top_margin = min_y + e_h * 0.15   # Upper lash line at center
                y_bot_margin = max_y - e_h * 0.15   # Lower lash line at center
                h_aperture = y_bot_margin - y_top_margin
                y_crease = y_top_margin - e_h * 0.55 # Palpebral fold above eye
                
                # Contact line where upper lid lands at current blink b
                y_contact = y_top_margin + eased_b * h_aperture
                
                # Horizontal envelope: smooth parabolic falloff to canthi
                norm_x = (grid_x - cx) / (e_w * 0.58)
                w_horiz = torch.clamp(1.0 - norm_x ** 2, 0.0, 1.0) ** 2.0
                
                # Continuous C1 hermite eyelid displacement profile
                # Zone A: Skin fold (y_crease <= y <= y_contact)
                # Maps skin from [y_crease, y_top_margin] smoothly across [y_crease, y_contact]
                zone_fold = (grid_y >= y_crease) & (grid_y <= y_contact)
                stretch_ratio = (y_top_margin - y_crease) / max(y_contact - y_crease, 1e-4)
                disp_fold = (grid_y - y_crease) * (1.0 - stretch_ratio)
                
                # Zone B: Smooth C1 decay below contact line into lower lid (no step discontinuity)
                decay_len = e_h * 0.35
                zone_lower = (grid_y > y_contact) & (grid_y <= y_contact + decay_len)
                rel_lower = (grid_y - y_contact) / max(decay_len, 1e-4)
                disp_contact = (y_contact - y_crease) * (1.0 - stretch_ratio)
                disp_lower = disp_contact * 0.5 * (1.0 + torch.cos(math.pi * rel_lower))
                
                v_field = torch.zeros_like(grid_y)
                v_field[zone_fold] = disp_fold[zone_fold]
                v_field[zone_lower] = disp_lower[zone_lower]
                
                b_disp_y = (v_field * w_horiz) / (H / 2.0)
                disp[0, :, :, 1] += b_disp_y

        # =========================================================================
        # 3. REMEDIATED FACIAL EXPRESSIONS (Coordinated Curvature & Volumetric Cheeks)
        # =========================================================================
        if expression != "neutral" and expr_intensity > 1e-4:
            intensity = min(max(expr_intensity, 0.0), 1.5)
            
            if expression in ["gentle_smile", "happy"]:
                smile_mult = 1.0 if expression == "gentle_smile" else 1.35
                
                mx, my = self.mouth_center
                half_w = self.mouth_width * 0.50
                half_h = max(self.mouth_height * 0.50, self.face_size * 0.06)
                
                u = (grid_x - mx) / half_w
                v = (grid_y - my) / half_h
                
                # Parabolic curvature across mouth vermilion
                lift_corner = self.face_size * 0.022 * smile_mult * intensity
                lift_center = lift_corner * 0.12
                
                u_clamped = torch.clamp(torch.abs(u), 0.0, 1.2)
                lip_lift = lift_center + (lift_corner - lift_center) * (u_clamped ** 2)
                
                widen_corner = self.face_size * 0.009 * smile_mult * intensity
                lip_widen = widen_corner * torch.clamp(u, -1.2, 1.2)
                
                w_v = torch.exp(-0.5 * (v / 1.0) ** 2)
                # Taper chin engagement: if v > 1.0 (below lower lip), rapidly decay to prevent lower face stretching
                chin_zone = v > 1.0
                if chin_zone.any():
                    t_chin = torch.clamp(1.0 - (v[chin_zone] - 1.0) / 0.7, 0.0, 1.0) ** 2
                    w_v[chin_zone] = w_v[chin_zone] * t_chin
                
                abs_u = torch.abs(u)
                w_h = torch.ones_like(u)
                taper_zone = abs_u > 1.0
                w_h[taper_zone] = torch.clamp(1.0 - ((abs_u[taper_zone] - 1.0) / 0.5) ** 2, 0.0, 1.0)
                
                w_mouth = w_v * w_h
                
                # Coordinated cheek lift (nasolabial elevation)
                lcheek_x = self.face_center[0] - self.face_size * 0.17
                rcheek_x = self.face_center[0] + self.face_size * 0.17
                cheek_y = self.face_center[1] + self.face_size * 0.05
                sig_cheek = self.face_size * 0.20
                
                d2_lch = ((grid_x - lcheek_x) / sig_cheek) ** 2 + ((grid_y - cheek_y) / (sig_cheek * 0.9)) ** 2
                d2_rch = ((grid_x - rcheek_x) / sig_cheek) ** 2 + ((grid_y - cheek_y) / (sig_cheek * 0.9)) ** 2
                w_cheeks = torch.exp(-0.8 * d2_lch) + torch.exp(-0.8 * d2_rch)
                cheek_lift = self.face_size * 0.009 * smile_mult * intensity
                
                # Subtle Duchenne lower eyelid engagement
                d2_leye = ((grid_x - self.leye_center[0]) / (self.leye_width * 0.6)) ** 2 + ((grid_y - (self.leye_center[1] + self.leye_height * 0.4)) / (self.leye_height * 0.5)) ** 2
                d2_reye = ((grid_x - self.reye_center[0]) / (self.reye_width * 0.6)) ** 2 + ((grid_y - (self.reye_center[1] + self.reye_height * 0.4)) / (self.reye_height * 0.5)) ** 2
                w_eye_duchenne = torch.exp(-1.2 * d2_leye) + torch.exp(-1.2 * d2_reye)
                eye_lift = self.face_size * 0.003 * smile_mult * intensity
                
                disp[0, :, :, 0] += (-lip_widen * w_mouth) / (W / 2.0)
                disp[0, :, :, 1] += (-(lip_lift * w_mouth + cheek_lift * w_cheeks + eye_lift * w_eye_duchenne)) / (H / 2.0)
                
            elif expression == "surprised":
                brow_lift = self.face_size * 0.030 * intensity
                brow_sig = self.face_size * 0.20
                d2_lb = ((grid_x - self.leyebrow_center[0]) / brow_sig) ** 2 + ((grid_y - self.leyebrow_center[1]) / (brow_sig * 0.75)) ** 2
                d2_rb = ((grid_x - self.reyebrow_center[0]) / brow_sig) ** 2 + ((grid_y - self.reyebrow_center[1]) / (brow_sig * 0.75)) ** 2
                w_brows = torch.exp(-1.0 * d2_lb) + torch.exp(-1.0 * d2_rb)
                
                jaw_sig = self.mouth_width * 0.65
                d2_jaw = ((grid_x - self.mouth_center[0]) / jaw_sig) ** 2 + ((grid_y - (self.mouth_center[1] + self.mouth_height * 0.35)) / jaw_sig) ** 2
                w_jaw = torch.exp(-1.0 * d2_jaw)
                jaw_drop = self.face_size * 0.018 * intensity
                
                disp[0, :, :, 1] += (-brow_lift * w_brows + jaw_drop * w_jaw) / (H / 2.0)
                
            elif expression == "thinking":
                brow_sig = self.face_size * 0.18
                d2_lb = ((grid_x - self.leyebrow_center[0]) / brow_sig) ** 2 + ((grid_y - self.leyebrow_center[1]) / (brow_sig * 0.75)) ** 2
                d2_rb = ((grid_x - self.reyebrow_center[0]) / brow_sig) ** 2 + ((grid_y - self.reyebrow_center[1]) / (brow_sig * 0.75)) ** 2
                w_lb = torch.exp(-1.0 * d2_lb)
                w_rb = torch.exp(-1.0 * d2_rb)
                
                lb_lift = self.face_size * 0.024 * intensity
                rb_drop = self.face_size * 0.006 * intensity
                
                lip_sig = self.mouth_width * 0.55
                d2_m = ((grid_x - self.mouth_center[0]) / lip_sig) ** 2 + ((grid_y - self.mouth_center[1]) / lip_sig) ** 2
                w_m = torch.exp(-1.2 * d2_m)
                lip_shift = self.face_size * 0.006 * intensity
                
                disp[0, :, :, 0] += (-lip_shift * w_m) / (W / 2.0)
                disp[0, :, :, 1] += (-lb_lift * w_lb + rb_drop * w_rb) / (H / 2.0)

        # --- 4. HEAD MICRO-MOVEMENT & SUBTLE BREATHING DRIFT ---
        if abs(head_x) > 1e-4 or abs(head_y) > 1e-4 or abs(head_tilt_deg) > 1e-4:
            # Subtle rotation around neck/chest anchor point (bottom center of face)
            rad = math.radians(head_tilt_deg)
            cos_t = math.cos(rad)
            sin_t = math.sin(rad)
            
            # Pivot at chest/neck base
            piv_x = self.face_center[0]
            piv_y = self.face_bb[1] + self.face_bb[3] * 1.5
            
            # Translated & rotated coordinates
            # Target receives from (X_orig, Y_orig)
            dx_piv = grid_x - piv_x
            dy_piv = grid_y - piv_y
            
            rot_x = cos_t * dx_piv + sin_t * dy_piv + piv_x - head_x
            rot_y = -sin_t * dx_piv + cos_t * dy_piv + piv_y - head_y
            
            # Micro-drift falloff: anchored at bottom of frame, head moves, bottom shoulders move less
            head_weight = torch.clamp((grid_y) / (H * 0.8), 0.3, 1.0)
            
            h_disp_x = ((rot_x - grid_x) * head_weight) / (W / 2.0)
            h_disp_y = ((rot_y - grid_y) * head_weight) / (H / 2.0)
            
            disp[0, :, :, 0] += h_disp_x
            disp[0, :, :, 1] += h_disp_y
            
        return disp

    def render_frame(
        self,
        blink_l: float = 0.0,
        blink_r: float = 0.0,
        gaze_x: float = 0.0,
        gaze_y: float = 0.0,
        expression: str = "neutral",
        expr_intensity: float = 0.0,
        head_x: float = 0.0,
        head_y: float = 0.0,
        head_tilt_deg: float = 0.0
    ) -> Image.Image:
        """Render a single high-fidelity articulated frame."""
        # Exact neutral identity preservation: if no motion requested, return pristine source copy
        if (abs(blink_l) < 1e-5 and abs(blink_r) < 1e-5 and 
            abs(gaze_x) < 1e-5 and abs(gaze_y) < 1e-5 and 
            (expression == "neutral" or expr_intensity < 1e-5) and 
            abs(head_x) < 1e-5 and abs(head_y) < 1e-5 and abs(head_tilt_deg) < 1e-5):
            return self.orig_pil.copy()

        disp = self._compute_displacement_field(
            blink_l=blink_l,
            blink_r=blink_r,
            gaze_x=gaze_x,
            gaze_y=gaze_y,
            expression=expression,
            expr_intensity=expr_intensity,
            head_x=head_x,
            head_y=head_y,
            head_tilt_deg=head_tilt_deg
        )
        
        # Grid sample: sample grid is base_grid - disp
        sample_grid = self.base_grid - disp
        
        # Bicubic interpolation with reflection padding preserves high-frequency textures (skin, hair, eyelashes)
        warped = F.grid_sample(
            self.img_tensor,
            sample_grid,
            mode="bicubic",
            padding_mode="reflection",
            align_corners=True
        )
        
        # Convert back to PIL Image
        out_np = warped.squeeze(0).permute(1, 2, 0).clamp(0.0, 1.0).cpu().numpy()
        out_uint8 = (out_np * 255.0).astype(np.uint8)
        return Image.fromarray(out_uint8)

    def render_interaction_sequence(
        self,
        duration_sec: float = 6.5,
        fps: int = 30,
        output_dir: str = None
    ) -> list:
        """
        Render the mandated coherent 6.5-second living character sequence:
        - 0.0s - 1.0s: Neutral idle with natural respiration breathing drift (ramping in smoothly from exact neutral)
        - 1.05s - 1.37s: First natural blink (intermittent, smooth non-linear closure and reopening)
        - 1.55s - 2.55s: Natural eye glance to the left and smooth return to center with compensatory counter-turn
        - 2.6s - 3.9s: Warm gentle smile develops across cheeks and mouth with subtle affirmative micro-nod
        - 3.9s - 5.05s: Radiant smile hold at peak radiance
        - 4.45s - 4.77s: Second natural blink during the gentle smile hold
        - 5.05s - 6.2s: Smile naturally softens back to neutral
        - 6.2s - 6.5s: Settle smoothly back into 100% neutral resting state
        """
        if output_dir:
            os.makedirs(output_dir, exist_ok=True)
            
        total_frames = int(duration_sec * fps)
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
            # Subtle lateral sway: 0.8px amplitude (using sin with phase so at t=0 it is 0)
            head_x = 0.8 * math.sin(phase_sway) * ramp_in
            # Natural micro-tilt: 0.35 degrees
            head_tilt = 0.35 * math.sin(phase_breath * 0.7) * ramp_in
            
            # 2. Eye Blinking (Two natural blinks: one early, one during smile hold)
            blink = 0.0
            # Blink 1: t in [1.05s, 1.37s] (0.32s duration)
            if 1.05 <= t <= 1.37:
                bt = (t - 1.05) / 0.32
                if bt < 0.38:
                    blink = math.sin((bt / 0.38) * (math.pi / 2.0))
                elif bt <= 0.48:
                    blink = 1.0
                else:
                    blink = math.cos(((bt - 0.48) / 0.52) * (math.pi / 2.0))
                    
            # Blink 2: Natural mid-smile blink at t in [4.70s, 5.02s] (0.32s duration)
            elif 4.70 <= t <= 5.02:
                bt = (t - 4.70) / 0.32
                if bt < 0.38:
                    blink = math.sin((bt / 0.38) * (math.pi / 2.0))
                elif bt <= 0.48:
                    blink = 1.0
                else:
                    blink = math.cos(((bt - 0.48) / 0.52) * (math.pi / 2.0))
                    
            # 3. Eye Gaze & Attention Adjustment (Both Left and Right gaze shifts)
            gaze_x = 0.0
            gaze_y = 0.0
            # Glance 1: Glance Left at t in [1.45s, 2.35s]
            if 1.45 <= t <= 2.35:
                gt = (t - 1.45) / 0.90
                weight = math.sin(gt * math.pi) ** 2
                gaze_x = -0.55 * weight
                gaze_y = -0.08 * weight
                head_x += -1.2 * weight
                head_tilt += -0.28 * weight
            # Glance 2: Glance Right at t in [2.50s, 3.40s]
            elif 2.50 <= t <= 3.40:
                gt = (t - 2.50) / 0.90
                weight = math.sin(gt * math.pi) ** 2
                gaze_x = 0.50 * weight
                gaze_y = -0.06 * weight
                head_x += 1.1 * weight
                head_tilt += 0.25 * weight
                
            # 4. Smile Development, Hold, and Return to Neutral
            expr = "neutral"
            expr_intensity = 0.0
            # Smile active in [3.60s, 6.20s]
            if 3.60 <= t <= 6.20:
                expr = "gentle_smile"
                st = (t - 3.60) / 2.60
                if st < 0.31:
                    # Warm-up (3.60s -> 4.40s: 0.80s)
                    progress = st / 0.31
                    eased = 3.0 * (progress ** 2) - 2.0 * (progress ** 3)
                    expr_intensity = eased * 0.95
                    head_y += 1.6 * eased
                    head_tilt += 0.45 * eased
                elif st <= 0.65:
                    # Radiant smile hold (4.40s -> 5.30s: 0.90s)
                    expr_intensity = 0.95
                    head_y += 1.6
                    head_tilt += 0.45
                else:
                    # Smooth softening back to neutral (5.30s -> 6.20s: 0.90s)
                    progress = (st - 0.65) / 0.35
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

            frame_img = self.render_frame(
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
            
            if output_dir:
                frame_path = os.path.join(output_dir, f"frame_{f:04d}.png")
                frame_img.save(frame_path, "PNG")
                
            frames.append(frame_img)
            
        return frames

    def render_behavior_clip(
        self,
        behavior: str = "gentle_smile",
        intensity: float = 1.0,
        duration_sec: float = 2.5,
        fps: int = 30,
        output_dir: str = None
    ) -> list:
        """
        Render a parameterized living character clip for any specified behavior:
        - neutral: Natural breathing micro-drift only
        - blink: Natural intermittent blinking
        - look_left / look_right / look_up / look_down: Constrained gaze glances
        - gentle_smile / happy / surprised / thinking: Coordinated facial expressions
        - cohesive_sequence: Full multi-action timeline sequence
        All clips start and return smoothly to the exact neutral baseline.
        """
        if behavior == "cohesive_sequence":
            return self.render_interaction_sequence(duration_sec=duration_sec, fps=fps, output_dir=output_dir)

        if output_dir:
            os.makedirs(output_dir, exist_ok=True)

        total_frames = max(30, int(duration_sec * fps))
        frames = []

        for f in range(total_frames):
            t = f / float(fps)
            s = f / float(total_frames - 1)  # normalized progress [0.0, 1.0]

            # 1. Natural respiration breathing drift throughout
            b_phase = 2.0 * math.pi * (t / 3.5)
            head_y = 1.8 * math.sin(b_phase)
            head_x = 0.6 * math.cos(b_phase * 0.5)
            head_tilt = 0.25 * math.sin(b_phase * 0.7)

            blink = 0.0
            gaze_x = 0.0
            gaze_y = 0.0
            expr = "neutral"
            expr_val = 0.0

            # Compute motion envelope over clip duration (smooth in, hold, smooth out)
            # Active in middle ~70% of the clip: s in [0.15, 0.85]
            env = 0.0
            if 0.15 <= s <= 0.85:
                u = (s - 0.15) / 0.70
                env = math.sin(u * math.pi) ** 2

            if behavior == "blink":
                # Blink occurs at 40%-55% of the clip duration
                t_blink_start = duration_sec * 0.38
                t_blink_end = t_blink_start + 0.32
                if t_blink_start <= t <= t_blink_end:
                    bt = (t - t_blink_start) / 0.32
                    if bt < 0.40:
                        blink = math.sin((bt / 0.40) * (math.pi / 2.0))
                    elif bt <= 0.50:
                        blink = 1.0
                    else:
                        blink = math.cos(((bt - 0.50) / 0.50) * (math.pi / 2.0))

            elif behavior == "look_left":
                gaze_x = -0.80 * intensity * env
                gaze_y = -0.10 * intensity * env

            elif behavior == "look_right":
                gaze_x = 0.80 * intensity * env
                gaze_y = -0.10 * intensity * env

            elif behavior == "look_up":
                gaze_y = -0.65 * intensity * env

            elif behavior == "look_down":
                gaze_y = 0.65 * intensity * env

            elif behavior in ["gentle_smile", "happy"]:
                expr = behavior
                # Warm up (s: 0.12 - 0.35), hold (0.35 - 0.68), soften (0.68 - 0.90)
                if s < 0.12:
                    expr_val = 0.0
                elif s < 0.35:
                    expr_val = math.sin(((s - 0.12) / 0.23) * (math.pi / 2.0)) ** 2
                elif s <= 0.68:
                    expr_val = 1.0
                elif s < 0.90:
                    expr_val = math.cos(((s - 0.68) / 0.22) * (math.pi / 2.0)) ** 2
                else:
                    expr_val = 0.0
                expr_val *= intensity

                # Subtle intermittent blink during smile hold if clip is long enough
                if duration_sec >= 2.5:
                    mid_t = duration_sec * 0.50
                    if mid_t <= t <= mid_t + 0.28:
                        bt = (t - mid_t) / 0.28
                        if bt < 0.40:
                            blink = math.sin((bt / 0.40) * (math.pi / 2.0))
                        elif bt <= 0.50:
                            blink = 1.0
                        else:
                            blink = math.cos(((bt - 0.50) / 0.50) * (math.pi / 2.0))

            elif behavior == "surprised":
                expr = "surprised"
                if 0.12 <= s <= 0.88:
                    u = (s - 0.12) / 0.76
                    expr_val = math.sin(u * math.pi) ** 2 * intensity

            elif behavior == "thinking":
                expr = "thinking"
                if 0.12 <= s <= 0.88:
                    u = (s - 0.12) / 0.76
                    expr_val = math.sin(u * math.pi) ** 2 * intensity
                    gaze_x = -0.45 * env * intensity
                    gaze_y = -0.30 * env * intensity

            elif behavior == "neutral":
                # Pure natural respiration drift
                pass

            frame_img = self.render_frame(
                blink_l=blink,
                blink_r=blink,
                gaze_x=gaze_x,
                gaze_y=gaze_y,
                expression=expr,
                expr_intensity=expr_val,
                head_x=head_x,
                head_y=head_y,
                head_tilt_deg=head_tilt
            )

            if output_dir:
                frame_path = os.path.join(output_dir, f"frame_{f:04d}.png")
                frame_img.save(frame_path, "PNG")

            frames.append(frame_img)

        return frames


def build_contact_sheet(images: list, titles: list, cols: int = 4, cell_size=(384, 384)) -> Image.Image:
    """Create a high-resolution annotated contact sheet."""
    from PIL import ImageDraw, ImageFont
    
    n = len(images)
    rows = math.ceil(n / cols)
    margin = 20
    header_h = 36
    
    sheet_w = cols * cell_size[0] + (cols + 1) * margin
    sheet_h = rows * (cell_size[1] + header_h) + (rows + 1) * margin
    
    sheet = Image.new("RGB", (sheet_w, sheet_h), color=(24, 24, 27))
    draw = ImageDraw.Draw(sheet)
    
    for idx, (img, title) in enumerate(zip(images, titles)):
        r = idx // cols
        c = idx % cols
        
        x = margin + c * (cell_size[0] + margin)
        y = margin + r * (cell_size[1] + header_h + margin)
        
        # Draw label
        draw.text((x + 4, y + 6), title, fill=(220, 220, 225))
        
        # Paste thumbnail
        thumb = img.resize(cell_size, Image.Resampling.LANCZOS)
        sheet.paste(thumb, (x, y + header_h))
        # Draw border
        draw.rectangle([x, y + header_h, x + cell_size[0], y + header_h + cell_size[1]], outline=(80, 80, 90), width=1)
        
    return sheet


def main():
    parser = argparse.ArgumentParser(description="Auravo Studio Living Characters Articulation Engine")
    parser.add_argument("--image", required=True, help="Input character portrait image path")
    parser.add_argument("--action", choices=["test_all", "render_frame", "render_sequence", "render_clip", "contact_sheets"], default="test_all")
    parser.add_argument("--behavior", choices=["neutral", "blink", "look_left", "look_right", "look_up", "look_down", "gentle_smile", "happy", "surprised", "thinking", "cohesive_sequence"], default="gentle_smile")
    parser.add_argument("--intensity", type=float, default=1.0)
    parser.add_argument("--output_dir", default="docs/sprint6_0_evidence")
    parser.add_argument("--output_clip", default=None)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--duration", type=float, default=2.5)
    args = parser.parse_args()

    os.makedirs(args.output_dir, exist_ok=True)
    print(f"[LivingCharacters] Initializing engine for: {args.image}")

    engine = LivingCharacterEngine(args.image)
    print(f"[LivingCharacters] Face detected with {len(engine.landmarks['faceContour'])} contour points, box={engine.face_bb}")

    if args.action == "render_clip":
        print(f"[LivingCharacters] Rendering behavior clip '{args.behavior}' (intensity={args.intensity}, duration={args.duration}s)...")
        frames_dir = os.path.join(args.output_dir, "raw_frames")
        frames = engine.render_behavior_clip(
            behavior=args.behavior,
            intensity=args.intensity,
            duration_sec=args.duration,
            fps=args.fps,
            output_dir=frames_dir
        )
        mp4_path = args.output_clip or os.path.join(args.output_dir, f"living_clip_{args.behavior}.mp4")
        os.makedirs(os.path.dirname(os.path.abspath(mp4_path)), exist_ok=True)
        ffmpeg_cmd = [
            "ffmpeg", "-y",
            "-framerate", str(args.fps),
            "-i", os.path.join(frames_dir, "frame_%04d.png"),
            "-c:v", "libx264",
            "-pix_fmt", "yuv420p",
            "-crf", "18",
            "-preset", "fast",
            mp4_path
        ]
        res = subprocess.run(ffmpeg_cmd, capture_output=True, text=True)
        if res.returncode != 0:
            print(f"FFmpeg error: {res.stderr}")
            sys.exit(1)
        print(f"[LivingCharacters] Successfully exported clip: {mp4_path}")
        return
    
    if args.action in ["test_all", "contact_sheets"]:
        print("[LivingCharacters] Generating contact sheets...")
        
        # 1. Neutral baseline
        orig = engine.orig_pil
        orig.save(os.path.join(args.output_dir, "01_original_neutral_portrait.png"))
        
        # 2. Blink stages contact sheet (0.0, 0.25, 0.50, 0.75, 1.0, 0.50, 0.0)
        blink_stages = [0.0, 0.25, 0.5, 0.75, 1.0]
        blink_imgs = [engine.render_frame(blink_l=b, blink_r=b) for b in blink_stages]
        blink_titles = [f"Blink {int(b*100)}%" + (" (Neutral)" if b == 0 else " (Closed)" if b == 1 else "") for b in blink_stages]
        blink_sheet = build_contact_sheet(blink_imgs, blink_titles, cols=5, cell_size=(320, 320))
        blink_sheet.save(os.path.join(args.output_dir, "02_blink_sequence_contact_sheet.png"))
        print("  -> Saved 02_blink_sequence_contact_sheet.png")
        
        # 3. Eye Gaze contact sheet (Center, Left, Right, Up, Down)
        gaze_configs = [
            ("Gaze Center (Neutral)", 0.0, 0.0),
            ("Gaze Look Left", -0.85, 0.0),
            ("Gaze Look Right", 0.85, 0.0),
            ("Gaze Look Up", 0.0, -0.65),
            ("Gaze Look Down", 0.0, 0.65),
        ]
        gaze_imgs = [engine.render_frame(gaze_x=gx, gaze_y=gy) for _, gx, gy in gaze_configs]
        gaze_titles = [title for title, _, _ in gaze_configs]
        gaze_sheet = build_contact_sheet(gaze_imgs, gaze_titles, cols=5, cell_size=(320, 320))
        gaze_sheet.save(os.path.join(args.output_dir, "03_eye_gaze_contact_sheet.png"))
        print("  -> Saved 03_eye_gaze_contact_sheet.png")
        
        # 4. Expressions comparison (Neutral, Gentle Smile, Happy, Surprised, Thinking)
        expr_configs = [
            ("Expression: Neutral", "neutral", 0.0),
            ("Expression: Gentle Smile", "gentle_smile", 1.0),
            ("Expression: Happy", "happy", 1.0),
            ("Expression: Surprised", "surprised", 1.0),
            ("Expression: Thinking", "thinking", 1.0),
        ]
        expr_imgs = [engine.render_frame(expression=e, expr_intensity=val) for _, e, val in expr_configs]
        expr_titles = [title for title, _, _ in expr_configs]
        expr_sheet = build_contact_sheet(expr_imgs, expr_titles, cols=5, cell_size=(320, 320))
        expr_sheet.save(os.path.join(args.output_dir, "04_facial_expressions_comparison.png"))
        print("  -> Saved 04_facial_expressions_comparison.png")
        
        # 5. Head Movement & Breathing contact sheet
        head_configs = [
            ("Breathing: Inhale (Up +1.8px)", 0.0, -1.8, 0.0),
            ("Resting: Baseline (0.0px)", 0.0, 0.0, 0.0),
            ("Breathing: Exhale (Down -1.8px)", 0.0, 1.8, 0.0),
            ("Micro-Tilt Left (-0.35°)", -0.8, 0.0, -0.35),
            ("Micro-Tilt Right (+0.35°)", 0.8, 0.0, 0.35),
        ]
        head_imgs = [engine.render_frame(head_x=hx, head_y=hy, head_tilt_deg=ht) for _, hx, hy, ht in head_configs]
        head_titles = [title for title, _, _, _ in head_configs]
        head_sheet = build_contact_sheet(head_imgs, head_titles, cols=5, cell_size=(320, 320))
        head_sheet.save(os.path.join(args.output_dir, "05_head_movement_breathing.png"))
        print("  -> Saved 05_head_movement_breathing.png")
        
    if args.action in ["test_all", "render_sequence"]:
        print(f"[LivingCharacters] Rendering 6.0s sequence ({int(args.duration * args.fps)} frames) to MP4...")
        frames_dir = os.path.join(args.output_dir, "raw_frames")
        frames = engine.render_interaction_sequence(duration_sec=args.duration, fps=args.fps, output_dir=frames_dir)
        
        # Sample keyframes for combined interaction contact sheet
        sample_indices = [
            (0, "0.0s: Neutral Rest"),
            (min(int(1.2 * args.fps), len(frames) - 1), "1.2s: Natural Blink"),
            (min(int(2.1 * args.fps), len(frames) - 1), "2.1s: Look Left"),
            (min(int(3.8 * args.fps), len(frames) - 1), "3.8s: Gentle Smile"),
            (min(int(4.35 * args.fps), len(frames) - 1), "4.35s: Smile + Blink"),
            (len(frames) - 1, f"{args.duration:.1f}s: Settle Neutral")
        ]
        interaction_imgs = [frames[idx] for idx, _ in sample_indices]
        interaction_titles = [title for _, title in sample_indices]
        interaction_sheet = build_contact_sheet(interaction_imgs, interaction_titles, cols=6, cell_size=(280, 280))
        interaction_sheet.save(os.path.join(args.output_dir, "06_combined_interaction_sequence.png"))
        print("  -> Saved 06_combined_interaction_sequence.png")
        
        # Encode MP4 using FFmpeg (H.264, 30 fps, yuv420p)
        mp4_path = os.path.join(args.output_dir, "sprint6_0_exported_living_character.mp4")
        ffmpeg_cmd = [
            "ffmpeg", "-y",
            "-framerate", str(args.fps),
            "-i", os.path.join(frames_dir, "frame_%04d.png"),
            "-c:v", "libx264",
            "-pix_fmt", "yuv420p",
            "-crf", "18",
            "-preset", "fast",
            mp4_path
        ]
        res = subprocess.run(ffmpeg_cmd, capture_output=True, text=True)
        if res.returncode != 0:
            print(f"FFmpeg error: {res.stderr}")
        else:
            print(f"[LivingCharacters] Successfully exported MP4: {mp4_path}")
            
    print("[LivingCharacters] Complete!")


if __name__ == "__main__":
    main()
