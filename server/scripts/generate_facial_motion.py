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
        
        # Bicubic grid_sample is unsupported on PyTorch MPS (<=2.3.x), so keep tensor ops on CPU
        # where 1024x1024 bicubic sampling takes ~35ms/frame with zero MPS NaN/fallback issues.
        if device is None:
            self.device = torch.device("cpu")
        else:
            self.device = torch.device("cpu" if device == "mps" else device)
            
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
        
        # Helper: compute exact per-column upper and lower eyelid contours from 6 Apple Vision eye landmarks
        def compute_eye_contours(eye_pts):
            # Sort by x to find left-most and right-most canthi
            by_x = sorted(eye_pts, key=lambda p: p["x"])
            p_left = by_x[0]
            p_right = by_x[-1]
            x_min_e, x_max_e = p_left["x"], p_right["x"]
            mid_pts = by_x[1:-1]
            # Line connecting inner and outer canthi
            dx_lr = max(x_max_e - x_min_e, 1e-4)
            slope_lr = (p_right["y"] - p_left["y"]) / dx_lr

            upper_pts = [p_left]
            lower_pts = [p_left]
            for pt in mid_pts:
                y_line = p_left["y"] + slope_lr * (pt["x"] - x_min_e)
                if pt["y"] <= y_line:
                    upper_pts.append(pt)
                else:
                    lower_pts.append(pt)
            upper_pts.append(p_right)
            lower_pts.append(p_right)

            upper_pts.sort(key=lambda p: p["x"])
            lower_pts.sort(key=lambda p: p["x"])

            ux = np.array([p["x"] for p in upper_pts], dtype=np.float32)
            uy = np.array([p["y"] for p in upper_pts], dtype=np.float32)
            lx_arr = np.array([p["x"] for p in lower_pts], dtype=np.float32)
            ly_arr = np.array([p["y"] for p in lower_pts], dtype=np.float32)

            # Smoothly upsample through exact landmark points (no overshoot at corners)
            x_1d = np.linspace(0, W - 1, W, dtype=np.float32)
            # Add gentle mid-point smoothing by blending linear interp with quadratic fit only inside [x_min, x_max]
            y_u_lin = np.interp(x_1d, ux, uy).astype(np.float32)
            y_l_lin = np.interp(x_1d, lx_arr, ly_arr).astype(np.float32)
            if len(ux) >= 3:
                poly_u = np.poly1d(np.polyfit(ux, uy, 2))(x_1d).astype(np.float32)
                y_upper_1d = 0.5 * y_u_lin + 0.5 * poly_u
            else:
                y_upper_1d = y_u_lin
            if len(lx_arr) >= 3:
                poly_l = np.poly1d(np.polyfit(lx_arr, ly_arr, 2))(x_1d).astype(np.float32)
                y_lower_1d = 0.65 * y_l_lin + 0.35 * poly_l
            else:
                y_lower_1d = y_l_lin

            y_upper_t = torch.from_numpy(y_upper_1d).to(self.device).unsqueeze(0).expand(H, W)
            y_lower_t = torch.from_numpy(y_lower_1d).to(self.device).unsqueeze(0).expand(H, W)
            return x_min_e, x_max_e, y_upper_t, y_lower_t

        # =========================================================================
        # 1. REMEDIATED EYE GAZE (Circular Rigid Iris within Anatomical Eye Contour)
        # =========================================================================
        if abs(gaze_x) > 1e-4 or abs(gaze_y) > 1e-4:
            gx = math.tanh(gaze_x)
            gy = math.tanh(gaze_y)
            
            for eye_pts, pupil, e_center, e_w, e_h in [
                (self.landmarks["leftEye"], self.lpupil, self.leye_center, self.leye_width, self.leye_height),
                (self.landmarks["rightEye"], self.rpupil, self.reye_center, self.reye_width, self.reye_height),
            ]:
                x_min_e, x_max_e, y_upper_t, y_lower_t = compute_eye_contours(eye_pts)
                max_dx = e_w * 0.10
                max_dy = e_h * 0.08
                
                # Rigid iris disk centered on eye center so entire iris+limbus stays circular
                r_iris = e_w * 0.28
                d_pupil = torch.sqrt((grid_x - pupil["x"]) ** 2 + (grid_y - e_center[1]) ** 2)
                
                iris_weight = torch.zeros_like(d_pupil)
                inside_iris = d_pupil <= r_iris
                transition_zone = (d_pupil > r_iris) & (d_pupil <= 1.5 * r_iris)
                
                iris_weight[inside_iris] = 1.0
                rel_d = (d_pupil[transition_zone] - r_iris) / (0.5 * r_iris)
                iris_weight[transition_zone] = 0.5 * (1.0 + torch.cos(math.pi * rel_d))
                
                # Mask strictly inside the anatomical eyelid contour (smooth 2px feather at lash margins)
                margin_px = 2.5
                in_x = torch.clamp(torch.minimum(grid_x - x_min_e, x_max_e - grid_x) / 3.0, 0.0, 1.0)
                in_y_top = torch.clamp((grid_y - (y_upper_t - 1.0)) / margin_px, 0.0, 1.0)
                in_y_bot = torch.clamp(((y_lower_t + 1.5) - grid_y) / margin_px, 0.0, 1.0)
                aperture_mask = in_x * in_y_top * in_y_bot
                
                combined_gaze = iris_weight * aperture_mask
                
                g_disp_x = (-gx * max_dx * combined_gaze) / (W / 2.0)
                g_disp_y = (-gy * max_dy * combined_gaze) / (H / 2.0)
                
                disp[0, :, :, 0] += g_disp_x
                disp[0, :, :, 1] += g_disp_y

        # =========================================================================
        # 2. REMEDIATED EYE BLINKING (Moved to seam-free eyelid compositing in render_frame)
        # =========================================================================
        # Note: Blinking is applied via seam-free upper-eyelid unfolding & compositing in render_frame()
        # so grid_sample never interpolates across a +20px / -4px jump over the sclera.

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
                
                # Subtle, tooth-safe parabolic corner lift (preserves existing lip & tooth geometry)
                lift_corner = self.face_size * 0.0085 * smile_mult * intensity
                lift_center = lift_corner * 0.10
                
                u_clamped = torch.clamp(torch.abs(u), 0.0, 1.2)
                lip_lift = lift_center + (lift_corner - lift_center) * (u_clamped ** 2)
                
                widen_corner = self.face_size * 0.0035 * smile_mult * intensity
                lip_widen = widen_corner * torch.clamp(u, -1.2, 1.2)
                
                w_v = torch.exp(-0.5 * (v / 1.0) ** 2)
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
                cheek_lift = self.face_size * 0.0065 * smile_mult * intensity
                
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

        # Seam-free upper eyelid descent & compositing (eliminates grid_sample sclera seam)
        if blink_l > 1e-4 or blink_r > 1e-4:
            W, H = self.width, self.height
            ys_px = torch.linspace(0, H - 1, H, device=self.device).unsqueeze(1).expand(H, W)
            xs_px = torch.linspace(0, W - 1, W, device=self.device).unsqueeze(0).expand(H, W)
            x_1d = np.linspace(0, W - 1, W, dtype=np.float32)

            for blink_val, eye_pts, e_center, e_h in [
                (blink_l, self.landmarks["leftEye"], self.leye_center, self.leye_height),
                (blink_r, self.landmarks["rightEye"], self.reye_center, self.reye_height),
            ]:
                if blink_val <= 1e-4:
                    continue
                b = min(max(blink_val, 0.0), 1.0)
                eased_b = math.sin(b * math.pi / 2.0)

                by_x = sorted(eye_pts, key=lambda p: p["x"])
                p_left, p_right = by_x[0], by_x[-1]
                x_min_e, x_max_e = p_left["x"], p_right["x"]
                dx_lr = max(x_max_e - x_min_e, 1e-4)
                slope_lr = (p_right["y"] - p_left["y"]) / dx_lr

                upper_pts, lower_pts = [p_left], [p_left]
                for pt in by_x[1:-1]:
                    y_line = p_left["y"] + slope_lr * (pt["x"] - x_min_e)
                    (upper_pts if pt["y"] <= y_line else lower_pts).append(pt)
                upper_pts.append(p_right)
                lower_pts.append(p_right)
                upper_pts.sort(key=lambda p: p["x"])
                lower_pts.sort(key=lambda p: p["x"])

                ux = np.array([p["x"] for p in upper_pts], dtype=np.float32)
                uy = np.array([p["y"] for p in upper_pts], dtype=np.float32)
                lx_arr = np.array([p["x"] for p in lower_pts], dtype=np.float32)
                ly_arr = np.array([p["y"] for p in lower_pts], dtype=np.float32)

                y_u_lin = np.interp(x_1d, ux, uy).astype(np.float32)
                y_l_lin = np.interp(x_1d, lx_arr, ly_arr).astype(np.float32)
                if len(ux) >= 3:
                    y_upper_1d = 0.5 * y_u_lin + 0.5 * np.poly1d(np.polyfit(ux, uy, 2))(x_1d).astype(np.float32)
                else:
                    y_upper_1d = y_u_lin
                if len(lx_arr) >= 3:
                    y_lower_1d = 0.65 * y_l_lin + 0.35 * np.poly1d(np.polyfit(lx_arr, ly_arr, 2))(x_1d).astype(np.float32)
                else:
                    y_lower_1d = y_l_lin

                y_upper_t = torch.from_numpy(y_upper_1d).to(self.device).unsqueeze(0).expand(H, W)
                y_lower_t = torch.from_numpy(y_lower_1d).to(self.device).unsqueeze(0).expand(H, W)

                # Sample clean upper-eyelid skin above the static lash line, carrying the lash line at the bottom edge
                y_skin_bot = y_upper_t - max(7.0, e_h * 0.30)
                y_skin_top = y_skin_bot - max(e_h * 1.1, 20.0)
                y_lash_src = y_upper_t + 0.5
                y_target_close = y_lower_t + 6.5
                y_contact = y_upper_t + eased_b * torch.clamp(y_target_close - y_upper_t, min=0.0)

                # Map [y_skin_bot, y_contact]: top 85% maps to clean skin [y_skin_top, y_skin_bot], bottom 15% carries the lash border [y_skin_bot, y_lash_src]
                t_u = torch.clamp((ys_px - y_skin_bot) / torch.clamp(y_contact - y_skin_bot, min=1e-4), 0.0, 1.0)
                src_y_skin = y_skin_top + (t_u / 0.85) * (y_skin_bot - y_skin_top)
                src_y_lash = y_skin_bot + ((t_u - 0.85) / 0.15) * (y_lash_src - y_skin_bot)
                src_y = torch.where(t_u <= 0.85, src_y_skin, src_y_lash)
                src_y = torch.where(ys_px < y_skin_bot, ys_px, src_y)
                lid_disp_y = (ys_px - src_y) / (H / 2.0)

                lid_grid = self.base_grid.clone()
                lid_grid[0, :, :, 1] -= lid_disp_y
                lid_layer = F.grid_sample(warped, lid_grid, mode="bicubic", padding_mode="reflection", align_corners=True)

                # Anti-aliased alpha mask: 1.0 inside [y_skin_bot + 2, y_contact], 0 outside
                cx = e_center[0]
                half_w = (x_max_e - x_min_e) * 0.50
                dx_abs = torch.abs(xs_px - cx)
                w_x = torch.clamp(1.0 - torch.clamp((dx_abs - half_w * 0.98) / (half_w * 0.22 + 1e-4), 0.0, 1.0), 0.0, 1.0)
                w_x = w_x * w_x * (3.0 - 2.0 * w_x)

                w_top = torch.clamp((ys_px - y_skin_bot) / 3.0, 0.0, 1.0)
                w_bot = torch.clamp((y_contact + 1.0 - ys_px) / 2.0, 0.0, 1.0)
                alpha = (w_x * w_top * w_bot).unsqueeze(0).unsqueeze(0)

                warped = warped * (1.0 - alpha) + lid_layer * alpha
        
        # Convert back to PIL Image
        out_np = warped.squeeze(0).permute(1, 2, 0).clamp(0.0, 1.0).cpu().numpy()
        out_uint8 = (out_np * 255.0).astype(np.uint8)
        return Image.fromarray(out_uint8)

    def render_interaction_sequence(
        self,
        duration_sec: float = 7.0,
        fps: int = 30,
        output_dir: str = None
    ) -> list:
        """
        Render the mandated coherent 7.0-second natural facial sequence:
        - 0.0s - 1.0s: Natural neutral expression with subtle respiration & eye micro-drift
        - 1.0s - 2.0s: One relaxed, complete blink (centered at ~1.35s)
        - 2.0s - 3.0s: Gentle gaze shift toward one side and smooth return
        - 3.0s - 5.0s: Gradual, natural gentle smile warm-up and hold
        - 5.0s - 6.0s: Smile relaxes and face returns to neutral
        - 6.0s - 7.0s: Natural neutral hold settling to bit-for-bit neutral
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
            phase_breath = 2.0 * math.pi * (t / 3.8)
            phase_sway = 2.0 * math.pi * (t / 5.2)
            
            head_y = 1.8 * math.sin(phase_breath) * ramp_in
            head_x = 0.6 * math.sin(phase_sway) * ramp_in
            head_tilt = 0.25 * math.sin(phase_breath * 0.7) * ramp_in
            
            # Subtle natural eye micro-movement during neutral holds (0.3-1.0s and 6.0-6.8s)
            gaze_x = 0.0
            gaze_y = 0.0
            if 0.30 <= t < 1.0:
                gaze_x = 0.06 * math.sin(math.pi * (t - 0.30) / 0.70)
            elif 6.0 <= t < 6.80:
                gaze_x = 0.05 * math.sin(math.pi * (t - 6.0) / 0.80)

            # 2. Eye Blinking (1.0s - 2.0s: one relaxed, complete blink centered ~1.25-1.57s)
            blink = 0.0
            if 1.15 <= t <= 1.50:
                bt = (t - 1.15) / 0.35
                if bt < 0.38:
                    blink = math.sin((bt / 0.38) * (math.pi / 2.0))
                elif bt <= 0.50:
                    blink = 1.0
                else:
                    blink = math.cos(((bt - 0.50) / 0.50) * (math.pi / 2.0))
                    
            # 3. Gentle Gaze Shift (2.0s - 3.0s)
            if 2.00 <= t <= 3.00:
                gt = (t - 2.00) / 1.00
                weight = math.sin(gt * math.pi) ** 2
                gaze_x = -0.32 * weight
                gaze_y = -0.03 * weight
                head_x += -0.9 * weight
                head_tilt += -0.20 * weight
                
            # 4. Smile Development (3.0s - 5.0s) and Relaxation to Neutral (5.0s - 6.0s)
            expr = "neutral"
            expr_intensity = 0.0
            if 3.00 <= t <= 6.00:
                expr = "gentle_smile"
                if t < 4.00:
                    # Gradual warm-up (3.0s -> 4.0s)
                    p = (t - 3.00) / 1.00
                    eased = 3.0 * (p ** 2) - 2.0 * (p ** 3)
                    expr_intensity = eased * 0.95
                    head_y += 1.2 * eased
                    head_tilt += 0.30 * eased
                elif t <= 5.00:
                    # Gentle smile hold (4.0s -> 5.0s)
                    expr_intensity = 0.95
                    head_y += 1.2
                    head_tilt += 0.30
                else:
                    # Smooth relaxation back to neutral (5.0s -> 6.0s)
                    p = (t - 5.00) / 1.00
                    eased = math.cos(p * (math.pi / 2.0)) ** 2
                    expr_intensity = eased * 0.95
                    head_y += 1.2 * eased
                    head_tilt += 0.30 * eased
                    
            # 5. Final Neutral Hold (6.0s - 7.0s): settle to exact bit-for-bit neutral
            if t >= 6.80:
                decay = max(0.0, 1.0 - (t - 6.80) / 0.15)
                head_y *= decay
                head_x *= decay
                head_tilt *= decay
            if f == total_frames - 1:
                head_x = head_y = head_tilt = gaze_x = gaze_y = blink = expr_intensity = 0.0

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
