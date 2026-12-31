#!/usr/bin/env python3
"""Sequential Colab Blender 4.5 LTS orchestrator for vmware-networking-3d assets."""

from __future__ import annotations

import argparse
import base64
import json
import shutil
import subprocess
import sys
from pathlib import Path
from PIL import Image

SCRATCH = Path("/tmp/blender-renders/vmware_3d")
TEX_DIR = SCRATCH / "textures"
BUILDER_SRC = Path("/home/antigravity/vmware-networking-3d/scripts/build_vmware_assets.py")
MODELS_OUT = Path("/home/antigravity/vmware-networking-3d/assets/models")
RENDERS_OUT = Path("/home/antigravity/vmware-networking-3d/assets/renders")


def bundle_script(target_mode: str, for_glb: bool, out_name: str) -> Path:
    textures = {p.name: base64.b64encode(p.read_bytes()).decode("ascii") for p in sorted(TEX_DIR.glob("*.png"))}
    code = BUILDER_SRC.read_text(encoding="utf-8")
    code = code.replace("__TARGET_MODE__", repr(target_mode))
    code = code.replace("__FOR_GLB_EXPORT__", repr(for_glb))
    code = code.replace("__EMBEDDED_TEXTURES__", json.dumps(textures))
    out_path = SCRATCH / out_name
    out_path.write_text(code, encoding="utf-8")
    return out_path


def run_blender(session_id: str, script_path: Path, mode: str, extra_args: list[str] | None = None) -> dict:
    cmd = [
        "python3",
        "/home/antigravity/blender-studio/blender_client.py",
        "render",
        "--session-id",
        session_id,
        "--script-file",
        str(script_path),
        "--mode",
        mode,
    ] + (extra_args or [])
    proc = subprocess.run(cmd, capture_output=True, text=True, check=True)
    res = json.loads(proc.stdout.strip().splitlines()[-1])
    print(f"[{session_id} | {mode}] status={res.get('status')} dur={res.get('duration_sec')}s files={res.get('downloaded_files')}")
    return res


def cmd_previews() -> None:
    targets = [
        ("vmw_host_pc", "host_pc"),
        ("vmw_vm_node", "vm_node"),
        ("vmw_vswitch", "vswitch"),
    ]
    for sid, mode in targets:
        sp = bundle_script(mode, False, f"prev_{mode}.py")
        res = run_blender(sid, sp, "preview")
        quad = Path(res["downloaded_files"][0])
        shutil.copy2(quad, SCRATCH / f"quad_{mode}.jpg")


def cmd_export_glbs() -> None:
    targets = [
        ("vmw_host_pc_glb", "host_pc", "vmware_host_pc.glb"),
        ("vmw_vm_node_glb", "vm_node", "vmware_vm_node.glb"),
        ("vmw_vswitch_glb", "vswitch", "vmware_vswitch_unit.glb"),
    ]
    for sid, mode, glb_name in targets:
        sp = bundle_script(mode, True, f"glb_{mode}.py")
        res = run_blender(sid, sp, "final", ["--export-glb", "--width", "64", "--height", "64", "--samples", "1"])
        glb_src = next(Path(p) for p in res["downloaded_files"] if p.endswith(".glb"))
        dest = MODELS_OUT / glb_name
        shutil.copy2(glb_src, dest)
        dest.chmod(0o644)
        print(f"Exported {dest} ({dest.stat().st_size / 1024:.1f} KB)")


def cmd_renders() -> None:
    # 1. Hero architecture FullHD render -> .webp
    sp_hero = bundle_script("hero_scene", False, "render_hero.py")
    res1 = run_blender("vmw_hero_render", sp_hero, "final", ["--width", "1920", "--height", "1080", "--samples", "192"])
    png1 = Path(res1["downloaded_files"][0])
    Image.open(png1).convert("RGB").save(RENDERS_OUT / "hero_vmware_arch.webp", "WEBP", quality=88, method=6)

    # 2. Detail Host PC + eth0 NIC close-up (reuse vmw_hero_render session!)
    cam_nic = SCRATCH / "cam_nic.py"
    cam_nic.write_text(
        """
import bpy
from mathutils import Vector
cam = bpy.context.scene.camera
cam.data.lens = 52.0
cam.location = (0.48, -0.58, 0.28)
cam.rotation_euler = (Vector((0.06, 0.01, 0.21)) - cam.location).to_track_quat("-Z", "Y").to_euler()
""",
        encoding="utf-8",
    )
    res2 = run_blender("vmw_hero_render", cam_nic, "final", ["--no-reset", "--width", "1920", "--height", "1080", "--samples", "192"])
    png2 = Path(res2["downloaded_files"][0])
    Image.open(png2).convert("RGB").save(RENDERS_OUT / "detail_host_nic.webp", "WEBP", quality=88, method=6)

    # 3. Detail VM Node close-up (reuse vmw_vm_node session!)
    res3 = run_blender("vmw_vm_node", SCRATCH / "prev_vm_node.py", "final", ["--width", "1920", "--height", "1080", "--samples", "192"])
    png3 = Path(res3["downloaded_files"][0])
    Image.open(png3).convert("RGB").save(RENDERS_OUT / "detail_vm_node.webp", "WEBP", quality=88, method=6)

    for w in sorted(RENDERS_OUT.glob("*.webp")):
        w.chmod(0o644)
        print(f"WebP render: {w.name} ({w.stat().st_size / 1024:.1f} KB)")


def cmd_container() -> None:
    # 1. Preview contact sheet
    sp_prev = bundle_script("container_unit", False, "prev_container.py")
    res_p = run_blender("vmw_ct_unit", sp_prev, "preview")
    shutil.copy2(Path(res_p["downloaded_files"][0]), SCRATCH / "quad_container_unit.jpg")

    # 2. Export clean container_unit.glb (no floor/lights/transmission)
    sp_glb = bundle_script("container_unit", True, "glb_container.py")
    res_g = run_blender("vmw_ct_unit_glb", sp_glb, "final", ["--export-glb", "--width", "64", "--height", "64", "--samples", "1"])
    glb_src = next(Path(p) for p in res_g["downloaded_files"] if p.endswith(".glb"))
    dest = MODELS_OUT / "container_unit.glb"
    shutil.copy2(glb_src, dest)
    dest.chmod(0o644)
    print(f"Exported {dest} ({dest.stat().st_size / 1024:.1f} KB)")

    # 3. Updated 4-layer hero Cycles WebP render
    sp_hero = bundle_script("hero_scene", False, "render_hero_4layer.py")
    res_h = run_blender("vmw_hero_4layer", sp_hero, "final", ["--width", "1920", "--height", "1080", "--samples", "192"])
    png_h = Path(res_h["downloaded_files"][0])
    out_w = RENDERS_OUT / "hero_vmware_arch.webp"
    Image.open(png_h).convert("RGB").save(out_w, "WEBP", quality=88, method=6)
    out_w.chmod(0o644)
    print(f"Updated 4-layer hero render: {out_w} ({out_w.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["previews", "glbs", "renders", "container"])
    args = ap.parse_args()
    if args.step == "previews":
        cmd_previews()
    elif args.step == "glbs":
        cmd_export_glbs()
    elif args.step == "renders":
        cmd_renders()
    elif args.step == "container":
        cmd_container()
