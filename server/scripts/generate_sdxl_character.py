#!/usr/bin/env python3
"""
SDXL-Lightning Local Character Generator for Auravo Studio.
Executes 4-step distilled UNet denoising on Apple MPS and FP32 VAE decoding on CPU
to avoid Apple Silicon MPS half-precision NaN artifacts.
Uses strictly local cached weights ($0.00 cost, zero network calls).
"""
import os
import sys
import platform

# Ensure macOS platform detection functions in sandboxed/headless environments without error
if not platform.mac_ver()[0]:
    platform.mac_ver = lambda: ("14.5.0", ("", "", ""), "arm64")

# Disable HF transfer/xet to ensure zero remote calls
os.environ["HF_HUB_DISABLE_XET"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"

import argparse
import time
import gc
import json
import hashlib
import torch
from PIL import Image
import numpy as np

def main():
    parser = argparse.ArgumentParser(description="Auravo Studio Local SDXL Character Generator")
    parser.add_argument("--prompt", required=True, help="Text prompt for character generation")
    parser.add_argument("--negative-prompt", default="ugly, deformed, disfigured, poor details, bad anatomy, blurry", help="Negative prompt")
    parser.add_argument("--output-path", required=True, help="Destination PNG file path")
    parser.add_argument("--seed", type=int, default=None, help="Inference seed")
    parser.add_argument("--width", type=int, default=1024, help="Output width")
    parser.add_argument("--height", type=int, default=1024, help="Output height")
    parser.add_argument("--steps", type=int, default=4, help="Diffusion inference steps")
    default_cache = os.environ.get(
        "AURAVO_MODEL_CACHE",
        os.path.join(os.path.expanduser("~"), ".local", "share", "auravo", "models", "phase2b", "cache"),
    )
    parser.add_argument("--cache-dir", default=default_cache, help="Local HF cache directory")
    parser.add_argument("--reference-image", default=None, help="Optional reference portrait path for IP-Adapter Plus Face conditioning")
    parser.add_argument("--ip-adapter-scale", type=float, default=0.6, help="IP-Adapter Plus Face conditioning strength (0.0 to 1.0)")
    args = parser.parse_args()

    t0 = time.time()
    cache_dir = os.path.expanduser(args.cache_dir)
    seed = args.seed if args.seed is not None else int(time.time()) % 1000000

    ref_face_img = None
    use_ip_adapter = bool(args.reference_image)
    if use_ip_adapter:
        if not os.path.isfile(args.reference_image):
            raise FileNotFoundError(f"Reference image not found: {args.reference_image}")
        raw_ref = Image.open(args.reference_image).convert("RGB")
        if raw_ref.width < 64 or raw_ref.height < 64:
            raise ValueError(f"Reference image too small ({raw_ref.width}x{raw_ref.height})")
        # Crop upper-center head/face region for IP-Adapter Plus Face (isolates face/eyes/hairline from torso/background)
        rw, rh = raw_ref.size
        left = int(rw * 0.22)
        right = int(rw * 0.78)
        top = int(rh * 0.05)
        bottom = int(rh * 0.58)
        ref_face_img = raw_ref.crop((left, top, right, bottom)).resize((512, 512), Image.Resampling.LANCZOS)

    from huggingface_hub import hf_hub_download
    from safetensors.torch import load_file
    from diffusers import StableDiffusionXLPipeline, UNet2DConditionModel, EulerDiscreteScheduler
    from transformers import CLIPVisionModelWithProjection

    base_repo = "stabilityai/stable-diffusion-xl-base-1.0"
    lightning_repo = "ByteDance/SDXL-Lightning"
    unet_ckpt = "sdxl_lightning_4step_unet.safetensors"

    # Step 1: Load UNet from local cache
    unet_file = hf_hub_download(lightning_repo, unet_ckpt, cache_dir=cache_dir, local_files_only=True)
    unet = UNet2DConditionModel.from_config(base_repo, subfolder="unet", cache_dir=cache_dir, local_files_only=True).to(dtype=torch.float16)
    state_dict = load_file(unet_file)
    unet.load_state_dict(state_dict)
    del state_dict
    gc.collect()

    # Step 2: Assemble Pipeline
    image_encoder = None
    if use_ip_adapter:
        ip_adapter_rev = "9bf28b38530e55ffa91c6d82e5161a982c22f284"
        image_encoder = CLIPVisionModelWithProjection.from_pretrained(
            "h94/IP-Adapter",
            subfolder="models/image_encoder",
            revision=ip_adapter_rev,
            torch_dtype=torch.float16,
            cache_dir=cache_dir,
            local_files_only=True,
        )
        pipe = StableDiffusionXLPipeline.from_pretrained(
            base_repo,
            unet=unet,
            image_encoder=image_encoder,
            torch_dtype=torch.float16,
            variant="fp16",
            cache_dir=cache_dir,
            local_files_only=True,
        )
        pipe.load_ip_adapter(
            "h94/IP-Adapter",
            subfolder="sdxl_models",
            weight_name="ip-adapter-plus-face_sdxl_vit-h.safetensors",
            revision=ip_adapter_rev,
            cache_dir=cache_dir,
            local_files_only=True,
        )
        clamped_scale = max(0.0, min(1.0, float(args.ip_adapter_scale)))
        pipe.set_ip_adapter_scale(clamped_scale)
    else:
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

    # Use Apple MPS for Text Encoder & UNet Denoising
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    pipe.to(device)
    if device == "mps":
        torch.mps.synchronize()

    # CRITICAL: Isolate and pin VAE explicitly to CPU in FP32 to prevent Apple MPS NaN black-image defect
    pipe.vae.to(device="cpu", dtype=torch.float32)

    # Step 3: Denoising on MPS
    t_denoise_start = time.time()
    generator = torch.Generator(device="cpu").manual_seed(seed)
    pipe_kwargs = {
        "prompt": args.prompt,
        "negative_prompt": args.negative_prompt,
        "num_inference_steps": args.steps,
        "guidance_scale": 0,
        "generator": generator,
        "width": args.width,
        "height": args.height,
        "output_type": "latent",
    }
    if use_ip_adapter and ref_face_img is not None:
        pipe_kwargs["ip_adapter_image"] = ref_face_img
    denoise_out = pipe(**pipe_kwargs)
    if device == "mps":
        torch.mps.synchronize()
    denoise_dur = time.time() - t_denoise_start

    raw_latents = denoise_out.images

    # Step 4: VAE Decoding on CPU in FP32
    t_vae_start = time.time()
    scaling_factor = float(pipe.vae.config.scaling_factor)
    scaled_latents = raw_latents / scaling_factor
    latents_cpu = scaled_latents.to(device="cpu", dtype=torch.float32)

    with torch.no_grad():
        decoded_tensor = pipe.vae.decode(latents_cpu, return_dict=False)[0]
    vae_dur = time.time() - t_vae_start

    # Step 5: Post-processing to PIL RGB
    image_normalized = (decoded_tensor / 2.0 + 0.5).clamp(0.0, 1.0)
    image_np = image_normalized.cpu().permute(0, 2, 3, 1).float().numpy()
    image_uint8 = (image_np * 255.0).round().astype("uint8")[0]
    pil_img = Image.fromarray(image_uint8)

    # Ensure output directory exists
    out_dir = os.path.dirname(os.path.abspath(args.output_path))
    os.makedirs(out_dir, exist_ok=True)
    pil_img.save(args.output_path, format="PNG")

    # Step 6: Numerical & Image Validation
    file_size = os.path.getsize(args.output_path)
    with open(args.output_path, "rb") as f:
        sha256_hash = hashlib.sha256(f.read()).hexdigest()

    img_arr = np.array(pil_img)
    min_px = int(img_arr.min())
    max_px = int(img_arr.max())
    mean_px = float(img_arr.mean())
    std_px = float(img_arr.std())
    unique_colors = int(len(np.unique(img_arr.reshape(-1, 3), axis=0)))
    is_black = bool(mean_px < 1.0 and std_px < 1.0)
    is_white = bool(mean_px > 254.0 and std_px < 1.0)
    valid_render = bool(not is_black and not is_white and std_px > 15.0 and unique_colors > 1000)

    total_dur = time.time() - t0

    result = {
        "ok": True,
        "output_path": args.output_path,
        "file_size_bytes": file_size,
        "sha256": sha256_hash,
        "dimensions": [pil_img.width, pil_img.height],
        "pixel_stats": {
            "min": min_px,
            "max": max_px,
            "mean": round(mean_px, 2),
            "std": round(std_px, 2),
            "unique_colors": unique_colors,
            "is_solid_black": is_black,
            "is_solid_white": is_white,
            "valid_render": valid_render
        },
        "timings": {
            "denoise_seconds": round(denoise_dur, 2),
            "vae_seconds": round(vae_dur, 2),
            "total_seconds": round(total_dur, 2)
        },
        "parameters": {
            "prompt": args.prompt,
            "negative_prompt": args.negative_prompt,
            "seed": seed,
            "steps": args.steps,
            "dimensions": f"{args.width}x{args.height}",
            "conditioning_method": "IP_ADAPTER_PLUS_FACE_SDXL_VIT_H" if use_ip_adapter else "TEXT_TO_IMAGE",
            "ip_adapter_scale": max(0.0, min(1.0, float(args.ip_adapter_scale))) if use_ip_adapter else None,
        }
    }

    # Teardown
    del pipe
    del unet
    if image_encoder is not None:
        del image_encoder
    del denoise_out
    del raw_latents
    del scaled_latents
    del latents_cpu
    del decoded_tensor
    del image_normalized
    gc.collect()
    if device == "mps":
        torch.mps.empty_cache()

    print(json.dumps(result))

if __name__ == "__main__":
    main()

