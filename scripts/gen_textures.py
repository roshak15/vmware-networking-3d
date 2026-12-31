#!/usr/bin/env python3
"""Generate crisp UV textures for VMware Workstation Pro 3D models (Host PC, Motherboard,
Hypervisor Deck, VM OLED Screen, and vSwitch Plate) using local Pillow."""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = Path("/tmp/blender-renders/vmware_3d/textures")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        ]
        if bold
        else [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        ]
    )
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def gen_host_front() -> None:
    w, h = 512, 1024
    img = Image.new("RGBA", (w, h), (22, 27, 36, 255))
    d = ImageDraw.Draw(img)

    # Vertical intake vent slats in middle section
    for y in range(210, 790, 22):
        d.rounded_rectangle([54, y, w - 54, y + 10], radius=4, fill=(10, 13, 19, 255))
        d.line([(56, y + 11), (w - 56, y + 11)], fill=(38, 46, 60, 255), width=2)

    # Subtle cyan accent vertical trim along right edge
    d.rectangle([w - 32, 190, w - 24, 810], fill=(56, 189, 248, 255))

    # Top workstation badge
    d.rounded_rectangle([46, 54, w - 46, 168], radius=14, fill=(15, 20, 28, 255), outline=(56, 189, 248, 255), width=3)
    d.text((74, 72), "HOST PC", fill=(241, 245, 249, 255), font=load_font(40, True))
    d.text((74, 122), "VMware Workstation Pro", fill=(56, 189, 248, 255), font=load_font(24, True))

    # Bottom physical NIC label
    d.rounded_rectangle([46, 845, w - 46, 950], radius=12, fill=(15, 20, 28, 255), outline=(51, 65, 85, 255), width=2)
    d.text((74, 864), "pNIC eth0 (1GbE)", fill=(148, 163, 184, 255), font=load_font(22, True))
    d.text((74, 898), "192.168.1.10 /24", fill=(34, 197, 94, 255), font=load_font(28, True))

    img.save(OUT_DIR / "tex_host_front.png")


def gen_host_mobo() -> None:
    w, h = 1024, 1024
    img = Image.new("RGBA", (w, h), (18, 26, 36, 255))
    d = ImageDraw.Draw(img)

    # Subtle circuit trace grid
    tr = (30, 48, 66, 255)
    gold = (205, 168, 68, 255)
    silk = (210, 224, 238, 255)

    for i in range(0, w, 64):
        d.line([(i, 40), (i, h - 40)], fill=(22, 33, 46, 255), width=2)
    for j in range(0, h, 64):
        d.line([(40, j), (w - 40, j)], fill=(22, 33, 46, 255), width=2)

    # Differential bus traces from CPU center (460, 420) to RAM (720, 420) and PCIe (460, 740)
    for k in range(-6, 7):
        d.line([(460, 420 + k * 14), (710, 420 + k * 14)], fill=tr, width=4)
        d.line([(460 + k * 18, 490), (460 + k * 18, 860)], fill=tr, width=4)

    # Mounting holes (9 ATX standoffs)
    for mx in (64, 512, 960):
        for my in (64, 512, 960):
            d.ellipse([mx - 18, my - 18, mx + 18, my + 18], fill=gold)
            d.ellipse([mx - 9, my - 9, mx + 9, my + 9], fill=(10, 14, 20, 255))

    # Silkscreen zones
    d.rounded_rectangle([290, 240, 620, 560], radius=12, outline=(56, 189, 248, 255), width=3)
    d.text((318, 254), "CPU SOCKET (HOST)", fill=silk, font=load_font(24, True))
    d.text((695, 225), "DDR5 64GB", fill=silk, font=load_font(24, True))
    d.text((130, 650), "PCIe x16 GPU", fill=silk, font=load_font(22, True))
    d.text((130, 825), "PCIe x4 NIC (eth0)", fill=(56, 189, 248, 255), font=load_font(24, True))
    d.text((110, 910), "WORKSTATION ATX • VT-x / AMD-V ENABLED", fill=(148, 163, 184, 255), font=load_font(24, True))

    img.save(OUT_DIR / "tex_host_mobo.png")


def gen_hypervisor_deck() -> None:
    w, h = 1024, 512
    img = Image.new("RGBA", (w, h), (15, 23, 42, 255))
    d = ImageDraw.Draw(img)

    d.rounded_rectangle([18, 18, w - 18, h - 18], radius=24, fill=(17, 27, 46, 255), outline=(56, 189, 248, 255), width=6)
    d.rectangle([42, 42, 220, 92], fill=(56, 189, 248, 255))
    d.text((58, 52), "TYPE-2 HV", fill=(15, 23, 42, 255), font=load_font(28, True))

    d.text((48, 128), "VMware Workstation Pro", fill=(248, 250, 252, 255), font=load_font(58, True))
    d.text((48, 212), "Host OS (Windows / Linux) • Virtual Network Engine", fill=(148, 163, 184, 255), font=load_font(30, False))

    # Colored mode chips along bottom
    chips = [
        ("VMnet0 Bridged", (56, 189, 248, 255)),
        ("VMnet8 NAT", (34, 197, 94, 255)),
        ("VMnet1 Host-Only", (168, 85, 247, 255)),
        ("Custom", (245, 158, 11, 255)),
        ("LAN Seg", (244, 63, 94, 255)),
    ]
    cx = 48
    f_chip = load_font(21, True)
    for txt, col in chips:
        tw = d.textbbox((0, 0), txt, font=f_chip)[2] + 28
        d.rounded_rectangle([cx, 330, cx + tw, 392], radius=12, fill=(24, 36, 58, 255), outline=col, width=3)
        d.text((cx + 14, 347), txt, fill=col, font=f_chip)
        cx += tw + 14

    d.text((48, 434), "pNIC eth0: 192.168.1.10/24  •  VMware Bridge / NAT / DHCP Services", fill=(186, 204, 224, 255), font=load_font(22, False))

    img.save(OUT_DIR / "tex_hypervisor_deck.png")


def gen_vm_screen_default() -> None:
    w, h = 512, 320
    img = Image.new("RGBA", (w, h), (13, 19, 32, 255))
    d = ImageDraw.Draw(img)

    # Top title bar
    d.rectangle([0, 0, w, 64], fill=(22, 34, 54, 255))
    d.rectangle([0, 60, w, 64], fill=(34, 197, 94, 255))
    d.text((20, 14), "VM1  •  Ubuntu 24.04 LTS", fill=(248, 250, 252, 255), font=load_font(28, True))

    # Mode pill
    d.rounded_rectangle([20, 84, 250, 128], radius=10, fill=(16, 62, 42, 255), outline=(34, 197, 94, 255), width=3)
    d.text((34, 94), "NAT (VMnet8)", fill=(74, 222, 128, 255), font=load_font(23, True))

    # Network stack details
    f_k = load_font(21, True)
    f_v = load_font(21, False)
    rows = [
        ("IPv4:", "192.168.100.128 /24"),
        ("Gateway:", "192.168.100.2 (NAT)"),
        ("MAC:", "00:0C:29:AA:01:01"),
        ("Stav:", "ONLINE • DHCP Lease"),
    ]
    y = 148
    for k, v in rows:
        d.text((22, y), k, fill=(148, 163, 184, 255), font=f_k)
        d.text((135, y), v, fill=(241, 245, 249, 255), font=f_v)
        y += 38

    img.save(OUT_DIR / "tex_vm_screen_default.png")


def gen_vswitch_default() -> None:
    w, h = 512, 256
    img = Image.new("RGBA", (w, h), (15, 23, 42, 255))
    d = ImageDraw.Draw(img)

    d.rounded_rectangle([12, 12, w - 12, h - 12], radius=16, fill=(20, 30, 48, 255), outline=(34, 197, 94, 255), width=5)
    d.text((30, 34), "VMnet8  •  NAT", fill=(74, 222, 128, 255), font=load_font(44, True))
    d.text((30, 108), "192.168.100.0/24  (GW .2)", fill=(241, 245, 249, 255), font=load_font(28, True))
    d.text((30, 168), "NAT: ON  •  DHCP: ON  •  Host: .1", fill=(148, 163, 184, 255), font=load_font(24, False))

    img.save(OUT_DIR / "tex_vswitch_default.png")


def gen_container_screen_default() -> None:
    w, h = 384, 224
    img = Image.new("RGBA", (w, h), (11, 18, 32, 255))
    d = ImageDraw.Draw(img)

    d.rectangle([0, 0, w, 50], fill=(18, 31, 52, 255))
    d.rectangle([0, 47, w, 50], fill=(14, 165, 233, 255))
    d.rounded_rectangle([12, 10, 118, 39], radius=7, fill=(14, 165, 233, 255))
    d.text((22, 13), "DOCKER", fill=(5, 16, 28, 255), font=load_font(20, True))
    d.text((130, 13), "ct1 • nginx", fill=(248, 250, 252, 255), font=load_font(22, True))

    d.rounded_rectangle([14, 68, w - 14, 118], radius=10, fill=(12, 52, 74, 255), outline=(14, 165, 233, 255), width=3)
    d.text((34, 80), "VM :8080  ->  :80/TCP", fill=(125, 211, 252, 255), font=load_font(24, True))

    d.text((18, 138), "Síť: docker0 (bridge)", fill=(148, 163, 184, 255), font=load_font(20, True))
    d.text((18, 172), "IP:  172.17.0.2 /16", fill=(226, 232, 240, 255), font=load_font(21, False))

    img.save(OUT_DIR / "tex_container_screen_default.png")


if __name__ == "__main__":
    gen_host_front()
    gen_host_mobo()
    gen_hypervisor_deck()
    gen_vm_screen_default()
    gen_vswitch_default()
    gen_container_screen_default()
    print("GENERATED 6 VMWARE TEXTURES OK:", sorted(p.name for p in OUT_DIR.glob("*.png")))
