#!/usr/bin/env python3
"""Fast 2-chunk OptiX persistent-data 360-degree turntable renderer (72 frames @ 1280x720, 24fps)
for the VMware Workstation Pro Hero Studio Scene (Host PC + vSwitches + 3 VMs + cables)."""

from __future__ import annotations

import json
import subprocess
import sys
import urllib.request
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, "/home/antigravity/blender-studio")
import blender_client as bc

SESSION_ID = "vmw_hero_render"
SCRATCH = Path("/tmp/blender-renders/vmware_3d")
OUT_VIDEO = Path("/home/antigravity/vmware-networking-3d/assets/video/turntable_vmware_host.mp4")
TOTAL_FRAMES = 72
CHUNK_SIZE = 36


def fetch_job_file(job_id: str, filename: str, dest: Path) -> None:
    base_url, token = bc.load_config()
    base_url = base_url.rstrip("/")
    req = urllib.request.Request(f"{base_url}/files/{job_id}/{filename}", method="GET")
    req.add_header("X-Render-Token", token)
    req.add_header("User-Agent", "Antigravity-BlenderClient/1.1")
    opener = urllib.request.build_opener(bc._NoRedirectHandler())
    with opener.open(req, timeout=180) as resp:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(resp.read())


def run_chunk(chunk_idx: int, start_i: int, end_i: int, encode: bool) -> dict:
    script = f"""
import math, os, shutil, subprocess, sys
import bpy
from mathutils import Vector

sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.device = "GPU"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "OPTIX"
except Exception:
    prefs.compute_device_type = "CUDA"
prefs.get_devices()
for d in prefs.devices:
    d.use = (d.type in ("OPTIX", "CUDA"))

sc.cycles.samples = 24
sc.cycles.use_adaptive_sampling = True
sc.cycles.adaptive_threshold = 0.035
sc.cycles.use_denoising = True
try:
    sc.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception:
    pass
sc.cycles.max_bounces = 4
sc.cycles.diffuse_bounces = 2
sc.cycles.glossy_bounces = 2
sc.cycles.transmission_bounces = 0
sc.cycles.volume_bounces = 0
sc.cycles.transparent_max_bounces = 3

sc.render.resolution_x = 1280
sc.render.resolution_y = 720
sc.render.resolution_percentage = 100
sc.render.use_persistent_data = True
sc.render.image_settings.file_format = "PNG"

frames_dir = "/content/vmw_hero_tt_frames"
if {start_i} == 0:
    shutil.rmtree(frames_dir, ignore_errors=True)
os.makedirs(frames_dir, exist_ok=True)

cam = sc.camera
cam.data.lens = 42.0
target = Vector((0.0, 0.0, 0.48))
radius = 1.62
cam_z = 0.90
base_angle = math.atan2(-1.35, 0.82)

for idx in range({start_i}, {end_i}):
    ang = base_angle + (2.0 * math.pi * idx) / {TOTAL_FRAMES}
    cam.location = Vector((target.x + radius * math.cos(ang), target.y + radius * math.sin(ang), cam_z))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = os.path.join(frames_dir, f"frame_{{idx:04d}}.png")
    bpy.ops.render.render(write_still=True)

_job_dir = os.path.dirname(sys.argv[-1])
if {encode!r}:
    mp4_out = os.path.join(_job_dir, "turntable_vmware_host.mp4")
    subprocess.run([
        "ffmpeg", "-y", "-framerate", "24",
        "-i", os.path.join(frames_dir, "frame_%04d.png"),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "21",
        "-movflags", "+faststart", mp4_out
    ], check=True)
    for k, f_idx in enumerate([0, 18, 36, 54]):
        shutil.copy2(os.path.join(frames_dir, f"frame_{{f_idx:04d}}.png"), os.path.join(_job_dir, f"angle_{{k}}.png"))
"""
    sp = SCRATCH / f"vmw_tt_chunk_{chunk_idx}.py"
    sp.write_text(script, encoding="utf-8")
    proc = subprocess.run(
        [
            "python3",
            "/home/antigravity/blender-studio/blender_client.py",
            "render",
            "--session-id",
            SESSION_ID,
            "--script-file",
            str(sp),
            "--no-reset",
            "--mode",
            "final",
            "--width",
            "64",
            "--height",
            "64",
            "--samples",
            "1",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    res = json.loads(proc.stdout.strip().splitlines()[-1])
    print(f"Chunk {chunk_idx} ({start_i}..{end_i-1}): {res.get('status')} in {res.get('duration_sec')}s")
    return res


def main() -> None:
    run_chunk(0, 0, CHUNK_SIZE, encode=False)
    res2 = run_chunk(1, CHUNK_SIZE, TOTAL_FRAMES, encode=True)
    job_id = res2["job_id"]
    fetch_job_file(job_id, "turntable_vmware_host.mp4", OUT_VIDEO)
    OUT_VIDEO.chmod(0o644)

    tw, th = 480, 270
    strip = Image.new("RGB", (tw * 2, th * 2), (15, 23, 42))
    draw = ImageDraw.Draw(strip)
    fp = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    font = ImageFont.truetype(fp, 18) if Path(fp).exists() else ImageFont.load_default()
    labels = ["0° (Front-Right)", "90° (Rear / eth0 NIC)", "180° (Back Panel)", "270° (Front-Left)"]
    for k, lbl in enumerate(labels):
        ap = SCRATCH / f"tt_angle_{k}.png"
        fetch_job_file(job_id, f"angle_{k}.png", ap)
        im = Image.open(ap).convert("RGB").resize((tw, th), Image.Resampling.LANCZOS)
        gx, gy = (k % 2) * tw, (k // 2) * th
        strip.paste(im, (gx, gy))
        draw.rectangle([gx + 8, gy + 8, gx + 235, gy + 34], fill=(15, 23, 42))
        draw.text((gx + 14, gy + 11), lbl, fill=(240, 248, 255), font=font)
    strip_path = SCRATCH / "turntable_strip.jpg"
    strip.save(strip_path, quality=90)
    print(f"OK: {OUT_VIDEO} ({OUT_VIDEO.stat().st_size/1024:.1f} KB), strip={strip_path}")


if __name__ == "__main__":
    main()
