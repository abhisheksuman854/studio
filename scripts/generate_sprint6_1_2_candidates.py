#!/usr/bin/env python3
"""
Generate Photorealistic Character Candidates for Sprint 6.1.2.
Loads SDXL-Lightning locally once and generates candidate 2 and candidate 3 with concise, untruncated prompts.
"""
import os
import sys
import platform

# Ensure macOS platform detection functions in sandboxed/headless environments without error
if not platform.mac_ver()[0]:
    platform.mac_ver = lambda: ("14.5.0", ("", "", ""), "arm64")

import time
import json
import hashlib
import gc
import torch
from PIL import Image
import numpy as np

# Ensure offline
os.environ["HF_HUB_DISABLE_XET"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"

cache_dir = os.path.expanduser("/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache")
out_dir = os.path.abspath("docs/sprint6_1_2_evidence/candidates")
os.makedirs(out_dir, exist_ok=True)

from huggingface_hub import hf_hub_download
from safetensors.torch import load_file
from diffusers import StableDiffusionXLPipeline, UNet2DConditionModel, EulerDiscreteScheduler

base_repo = "stabilityai/stable-diffusion-xl-base-1.0"
lightning_repo = "ByteDance/SDXL-Lightning"
unet_ckpt = "sdxl_lightning_4step_unet.safetensors"

print("Loading local SDXL-Lightning UNet...")
t_load_start = time.time()
unet_file = hf_hub_download(lightning_repo, unet_ckpt, cache_dir=cache_dir, local_files_only=True)
unet = UNet2DConditionModel.from_config(base_repo, subfolder="unet", cache_dir=cache_dir, local_files_only=True).to(dtype=torch.float16)
state_dict = load_file(unet_file)
unet.load_state_dict(state_dict)
del state_dict
gc.collect()

print("Assembling pipeline...")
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
pipe.to(device)
pipe.vae.to(device="cpu", dtype=torch.float32)
if device == "mps":
    torch.mps.synchronize()
load_time = time.time() - t_load_start
print(f"Model loaded in {load_time:.2f}s")

candidates = [
    {
        "id": "candidate_2_seed202",
        "seed": 202,
        "prompt": "Authentic studio portrait of Priya, 25-year-old South Asian woman, photorealistic human face, natural skin pores and subtle texture, warm brown almond eyes with crisp reflections, natural relaxed eyelids, realistic lip texture, dark wavy hair with natural hairline, wearing navy linen blazer, soft directional window lighting, 85mm f/1.8 lens",
        "negative_prompt": "cartoon, 3d render, anime, cgi, doll, illustration, plastic skin, airbrushed, porcelain, oversized eyes, makeup, excessive kohl, artificial symmetry, blurry, deformed",
    },
    {
        "id": "candidate_3_seed303",
        "seed": 303,
        "prompt": "Raw 35mm photograph of Priya, professional South Asian woman in her 20s, believable human facial anatomy, authentic skin tone with natural pores, expressive dark eyes, delicate natural eyelashes, realistic closed lips, wavy black hair, neutral studio background, balanced soft portrait lighting, photorealistic DSLR photography",
        "negative_prompt": "cartoon, anime, 3d render, cgi, doll, airbrushed skin, plastic sheen, oversized cartoon eyes, exaggerated lips, heavy makeup, fake eyelashes, illustration, deformed, blur",
    }
]

results = []
for c in candidates:
    print(f"\n--- Generating {c['id']} (seed {c['seed']}) ---")
    t0 = time.time()
    generator = torch.Generator(device="cpu").manual_seed(c["seed"])
    
    t_denoise = time.time()
    denoise_out = pipe(
        prompt=c["prompt"],
        negative_prompt=c["negative_prompt"],
        num_inference_steps=4,
        guidance_scale=0,
        generator=generator,
        width=1024,
        height=1024,
        output_type="latent"
    )
    if device == "mps":
        torch.mps.synchronize()
    dur_denoise = time.time() - t_denoise
    
    t_vae = time.time()
    raw_latents = denoise_out.images
    scaling_factor = float(pipe.vae.config.scaling_factor)
    latents_cpu = (raw_latents / scaling_factor).to(device="cpu", dtype=torch.float32)
    with torch.no_grad():
        decoded = pipe.vae.decode(latents_cpu, return_dict=False)[0]
    dur_vae = time.time() - t_vae
    
    norm_img = (decoded / 2.0 + 0.5).clamp(0.0, 1.0)
    img_np = (norm_img.cpu().permute(0, 2, 3, 1).float().numpy() * 255.0).round().astype("uint8")[0]
    pil_img = Image.fromarray(img_np)
    
    out_path = os.path.join(out_dir, f"{c['id']}.png")
    pil_img.save(out_path, format="PNG")
    
    with open(out_path, "rb") as f:
        sha = hashlib.sha256(f.read()).hexdigest()
        
    img_arr = np.array(pil_img)
    total_dur = time.time() - t0
    
    res = {
        "candidate": c["id"],
        "file_path": out_path,
        "seed": c["seed"],
        "sha256": sha,
        "file_size": os.path.getsize(out_path),
        "dimensions": [pil_img.width, pil_img.height],
        "denoise_seconds": round(dur_denoise, 2),
        "vae_seconds": round(dur_vae, 2),
        "total_seconds": round(total_dur, 2),
        "mean_rgb": [round(float(x), 2) for x in img_arr.mean(axis=(0, 1))],
        "std_rgb": [round(float(x), 2) for x in img_arr.std(axis=(0, 1))],
        "prompt": c["prompt"],
        "negative_prompt": c["negative_prompt"]
    }
    results.append(res)
    print(f"Generated {c['id']}: SHA256={sha[:16]}..., Denoise={dur_denoise:.2f}s, VAE={dur_vae:.2f}s, Total={total_dur:.2f}s")

with open(os.path.join(out_dir, "candidates_metadata.json"), "w") as f:
    json.dump(results, f, indent=2)

print("\nAll candidates generated successfully!")
