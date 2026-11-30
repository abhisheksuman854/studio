#!/usr/bin/env python3
"""
Sprint 5.3 Neutral-Pose Character Generator.
Generates 3 controlled neutral standing pose candidates for Aria Dev using
pre-installed local SDXL-Lightning + SDXL Base weights on Apple Silicon MPS with CPU FP32 VAE.
"""
import os
import sys
import platform

if not platform.mac_ver()[0]:
    platform.mac_ver = lambda: ("14.5.0", ("", "", ""), "arm64")

os.environ["HF_HUB_DISABLE_XET"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"

import time
import gc
import json
import hashlib
import torch
from PIL import Image, ImageDraw
import numpy as np

def main():
    torch.set_num_threads(8)
    cache_dir = os.path.expanduser("/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache")
    evidence_dir = os.path.abspath("docs/sprint5_3_evidence")
    os.makedirs(evidence_dir, exist_ok=True)

    from huggingface_hub import hf_hub_download
    from safetensors.torch import load_file
    from diffusers import StableDiffusionXLPipeline, UNet2DConditionModel, EulerDiscreteScheduler

    base_repo = "stabilityai/stable-diffusion-xl-base-1.0"
    lightning_repo = "ByteDance/SDXL-Lightning"
    unet_ckpt = "sdxl_lightning_4step_unet.safetensors"

    print("[Sprint 5.3] Loading UNet checkpoint from local cache...")
    t_load_start = time.time()
    unet_file = hf_hub_download(lightning_repo, unet_ckpt, cache_dir=cache_dir, local_files_only=True)
    unet = UNet2DConditionModel.from_config(base_repo, subfolder="unet", cache_dir=cache_dir, local_files_only=True).to(dtype=torch.float16)
    state_dict = load_file(unet_file)
    unet.load_state_dict(state_dict)
    del state_dict
    gc.collect()

    print("[Sprint 5.3] Assembling pipeline...")
    pipe = StableDiffusionXLPipeline.from_pretrained(
        base_repo,
        unet=unet,
        torch_dtype=torch.float16,
        variant="fp16",
        cache_dir=cache_dir,
        local_files_only=True
    )
    pipe.scheduler = EulerDiscreteScheduler.from_config(
        pipe.scheduler.config,
        timestep_spacing="trailing"
    )

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    print(f"[Sprint 5.3] Moving pipeline to device: {device}...")
    pipe.to(device)
    if device == "mps":
        torch.mps.synchronize()

    pipe.vae.to(device="cpu", dtype=torch.float32)
    scaling_factor = float(pipe.vae.config.scaling_factor)
    print(f"[Sprint 5.3] Pipeline ready in {time.time() - t_load_start:.2f}s.")

    prompt = (
        "Full length standing portrait of Aria Dev, arms relaxed down at her sides, "
        "hands hanging open at thighs, standing straight, visible space between arms and torso, "
        "26yo South Asian female engineer, dark wavy hair, green silk blouse, dark trousers, "
        "neutral studio background, soft lighting, 8k dslr photograph"
    )

    negative_prompt = (
        "crossed arms, folded arms, hands in pockets, arms behind back, holding objects, "
        "cropped arms, cropped hands, deformed hands, missing fingers, extra limbs, illustration, "
        "3d render, cartoon, anime, drawing, bad anatomy, distorted body, blurry"
    )

    seeds = [707, 808, 909]
    candidate_records = []
    width, height = 768, 1024

    for idx, seed in enumerate(seeds, 1):
        print(f"\n[Sprint 5.3] Generating Candidate {idx} (Seed {seed})...")
        t0 = time.time()
        generator = torch.Generator(device="cpu").manual_seed(seed)

        t_denoise_start = time.time()
        denoise_out = pipe(
            prompt=prompt,
            negative_prompt=negative_prompt,
            num_inference_steps=4,
            guidance_scale=0,
            generator=generator,
            width=width,
            height=height,
            output_type="latent"
        )
        if device == "mps":
            torch.mps.synchronize()
        denoise_dur = time.time() - t_denoise_start

        # VAE decoding on CPU in FP32
        t_vae_start = time.time()
        raw_latents = denoise_out.images
        scaled_latents = raw_latents / scaling_factor
        latents_cpu = scaled_latents.to(device="cpu", dtype=torch.float32)

        with torch.no_grad():
            decoded_tensor = pipe.vae.decode(latents_cpu, return_dict=False)[0]
        vae_dur = time.time() - t_vae_start

        # Post-process
        image_normalized = (decoded_tensor / 2.0 + 0.5).clamp(0.0, 1.0)
        image_np = image_normalized.cpu().permute(0, 2, 3, 1).float().numpy()
        image_uint8 = (image_np * 255.0).round().astype("uint8")[0]
        pil_img = Image.fromarray(image_uint8)

        cand_filename = f"neutral_candidate_{idx}.png"
        cand_path = os.path.join(evidence_dir, cand_filename)
        pil_img.save(cand_path, format="PNG")

        with open(cand_path, "rb") as f:
            sha256 = hashlib.sha256(f.read()).hexdigest()
        file_size = os.path.getsize(cand_path)

        img_arr = np.array(pil_img)
        min_px = int(img_arr.min())
        max_px = int(img_arr.max())
        mean_px = float(img_arr.mean())
        std_px = float(img_arr.std())
        unique_colors = int(len(np.unique(img_arr.reshape(-1, 3), axis=0)))

        rec = {
            "candidate_id": idx,
            "filename": cand_filename,
            "path": cand_path,
            "seed": seed,
            "prompt": prompt,
            "negative_prompt": negative_prompt,
            "model": "stabilityai/stable-diffusion-xl-base-1.0 + ByteDance/SDXL-Lightning",
            "model_license": "CreativeML Open RAIL++-M (FREE_OPEN_SOURCE_LOCAL)",
            "dimensions": [width, height],
            "file_size_bytes": file_size,
            "sha256": sha256,
            "steps": 4,
            "guidance_scale": 0,
            "timings": {
                "denoise_seconds": round(denoise_dur, 2),
                "vae_seconds": round(vae_dur, 2),
                "total_seconds": round(time.time() - t0, 2)
            },
            "pixel_stats": {
                "min": min_px,
                "max": max_px,
                "mean": round(mean_px, 2),
                "std": round(std_px, 2),
                "unique_colors": unique_colors
            }
        }
        candidate_records.append(rec)
        print(f"[Sprint 5.3] Candidate {idx} completed in {rec['timings']['total_seconds']}s (Denoise: {denoise_dur:.2f}s, VAE: {vae_dur:.2f}s). SHA: {sha256[:12]}")

        del denoise_out
        del raw_latents
        del scaled_latents
        del latents_cpu
        del decoded_tensor
        del image_normalized
        gc.collect()

    # Save generation metadata JSON with corrected license record
    meta_path = os.path.join(evidence_dir, "sprint5_3_generation_metadata.json")
    with open(meta_path, "w") as f:
        json.dump({
            "sprint": "5.3",
            "phase": "Neutral-Pose Character Foundation",
            "license_correction": {
                "sdxl_lightning_license": "CreativeML Open RAIL++-M (Downstream derivative of SDXL Base 1.0)",
                "sdxl_base_license": "CreativeML Open RAIL++-M",
                "classification": "FREE_OPEN_SOURCE_LOCAL",
                "commercial_terms": "Permitted with Use Restrictions (Attachment A of Open RAIL++-M). No blanket unrestricted rights."
            },
            "candidates": candidate_records
        }, f, indent=2)
    print(f"\n[Sprint 5.3] Saved metadata to {meta_path}")

    # Build Neutral Character Contact Sheet (Candidate 1, 2, 3 side by side)
    print("\n[Sprint 5.3] Creating neutral character contact sheet...")
    cand_imgs = [Image.open(os.path.join(evidence_dir, f"neutral_candidate_{i}.png")).convert("RGB") for i in range(1, 4)]
    labels = [f"Candidate {i} (Seed {seeds[i-1]})" for i in range(1, 4)]

    thumb_w, thumb_h = 384, 512
    margin = 20
    header_h = 50
    total_w = 3 * thumb_w + 4 * margin
    total_h = thumb_h + 2 * margin + header_h

    contact_sheet = Image.new("RGB", (total_w, total_h), (24, 24, 27))
    draw = ImageDraw.Draw(contact_sheet)

    for i, (img, label) in enumerate(zip(cand_imgs, labels)):
        thumb = img.resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
        x = margin + i * (thumb_w + margin)
        y = margin + header_h
        contact_sheet.paste(thumb, (x, y))
        draw.rectangle([x - 1, y - 1, x + thumb_w + 1, y + thumb_h + 1], outline=(80, 80, 90), width=2)
        draw.rectangle([x, margin, x + thumb_w, margin + header_h - 10], fill=(39, 39, 42))
        draw.text((x + 15, margin + 12), label, fill=(240, 240, 245))

    contact_path = os.path.join(evidence_dir, "neutral_character_contact_sheet.png")
    contact_sheet.save(contact_path, format="PNG")
    print(f"[Sprint 5.3] Saved contact sheet to {contact_path}")

    # Build Facial Detail Comparison Sheet for neutral candidates
    print("[Sprint 5.3] Creating facial detail comparison sheet...")
    crop_w, crop_h = 400, 400
    detail_sheet = Image.new("RGB", (3 * crop_w + 4 * margin, crop_h + 2 * margin + header_h), (24, 24, 27))
    draw_detail = ImageDraw.Draw(detail_sheet)

    for i, (img, label) in enumerate(zip(cand_imgs, [f"Candidate {i} Face Detail (Seed {s})" for i, s in enumerate(seeds, 1)])):
        face_crop = img.crop((184, 40, 584, 440)).resize((crop_w, crop_h), Image.Resampling.LANCZOS)
        x = margin + i * (crop_w + margin)
        y = margin + header_h
        detail_sheet.paste(face_crop, (x, y))
        draw_detail.rectangle([x - 1, y - 1, x + crop_w + 1, y + crop_h + 1], outline=(100, 100, 120), width=2)
        draw_detail.rectangle([x, margin, x + crop_w, margin + header_h - 10], fill=(39, 39, 42))
        draw_detail.text((x + 15, margin + 12), label, fill=(240, 240, 245))

    detail_path = os.path.join(evidence_dir, "facial_detail_comparison.png")
    detail_sheet.save(detail_path, format="PNG")
    print(f"[Sprint 5.3] Saved facial detail comparison to {detail_path}")

if __name__ == "__main__":
    main()
