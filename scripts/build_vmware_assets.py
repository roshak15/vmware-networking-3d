"""
Blender 4.5 LTS CAD/Product Asset Builder for VMware Workstation Pro 3D Visualizer
Builds any of 4 targets controlled by TARGET_MODE:
  - "host_pc"    : Hero openable ATX Workstation PC (vmware_host_pc.glb)
  - "vm_node"    : Modular 3D VM unit with 16:10 UV OLED screen & bottom vNIC (vmware_vm_node.glb)
  - "vswitch"    : Modular 3D Virtual Switch blade with angled UV label plate (vmware_vswitch_unit.glb)
  - "hero_scene" : Full studio showcase composition (Host PC + 5 vSwitches + 3 VMs + cables) for Cycles renders & 360 turntable

All .glb exports: pivot Z=0, NO Studio_Floor/lights, NO KHR_materials_transmission, packed UV textures.
"""
import base64
import math
import os
import bmesh
import bpy
from mathutils import Matrix, Vector

TARGET_MODE = __TARGET_MODE__
FOR_GLB_EXPORT = __FOR_GLB_EXPORT__
EMBEDDED_TEXTURES = __EMBEDDED_TEXTURES__

TEX_DIR = "/tmp/vmware_3d_tex"
os.makedirs(TEX_DIR, exist_ok=True)
for fname, b64_data in EMBEDDED_TEXTURES.items():
    with open(os.path.join(TEX_DIR, fname), "wb") as f:
        f.write(base64.b64decode(b64_data))


def load_packed_image(filename: str):
    path = os.path.join(TEX_DIR, filename)
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = "sRGB"
    except Exception:
        pass
    try:
        img.pack()
    except Exception:
        pass
    return img


def make_pbr_mat(
    name: str,
    base_color=(0.5, 0.5, 0.5, 1.0),
    metallic=0.0,
    roughness=0.45,
    coat_weight=0.0,
    coat_roughness=0.1,
    alpha=1.0,
    emission_color=None,
    emission_strength=0.0,
    bump_strength=0.0,
    bump_scale=400.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (400, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (80, 0)
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    bsdf.inputs["Alpha"].default_value = alpha
    if emission_color is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emission_color
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 0.999 and hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    if bump_strength > 0.0:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        ns = nt.nodes.new("ShaderNodeTexNoise")
        ns.inputs["Scale"].default_value = bump_scale
        ns.inputs["Detail"].default_value = 4.0
        bp = nt.nodes.new("ShaderNodeBump")
        bp.inputs["Strength"].default_value = bump_strength
        bp.inputs["Distance"].default_value = 0.0004
        nt.links.new(tc.outputs["Object"], ns.inputs["Vector"])
        nt.links.new(ns.outputs["Fac"], bp.inputs["Height"])
        nt.links.new(bp.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_textured_mat(name: str, image_filename: str, roughness=0.28, metallic=0.0, coat_weight=0.15, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (440, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (140, 0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.location = (-220, 80)
    tex.image = load_packed_image(image_filename)
    tex.extension = "EXTEND"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission_strength > 0.0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def add_box(bm, center, size, mat_idx=0, bevel_w=0.0):
    cx, cy, cz = center
    sx, sy, sz = size
    ret = bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((sx, sy, sz, 1.0)),
    )
    vset = set(ret["verts"])
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
    if bevel_w > 0.0:
        edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel_w, segments=2, affect="EDGES", clamp_overlap=True)
        for f in bm.faces:
            if f.material_index == 0 and mat_idx != 0 and any(v in vset for v in f.verts):
                f.material_index = mat_idx
    return ret["verts"]


def add_cyl(bm, center, radius, depth, segments=20, axis="Z", mat_idx=0, r_top=None):
    cx, cy, cz = center
    r2 = radius if r_top is None else r_top
    rot = Matrix.Identity(4)
    if axis == "X":
        rot = Matrix.Rotation(math.pi / 2.0, 4, "Y")
    elif axis == "Y":
        rot = Matrix.Rotation(math.pi / 2.0, 4, "X")
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=r2,
        depth=depth,
        matrix=Matrix.Translation((cx, cy, cz)) @ rot,
    )
    vset = set(ret["verts"])
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
    return ret["verts"]


def add_uv_quad(bm, pts, mat_idx, uvs=None):
    """Create a 4-vertex quad with explicit UV mapping (0..1)."""
    verts = [bm.verts.new(p) for p in pts]
    f = bm.faces.new(verts)
    f.material_index = mat_idx
    uv_layer = bm.loops.layers.uv.verify()
    coords = uvs or [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv in zip(f.loops, coords):
        loop[uv_layer].uv = uv
    return f


def finalize_obj(name: str, bm, materials: list, smooth=False, parent=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for m in materials:
        mesh.materials.append(m)
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def make_empty(name: str, loc, parent=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "PLAIN_AXES"
    e.empty_display_size = 0.025
    e.location = loc
    bpy.context.scene.collection.objects.link(e)
    if parent is not None:
        e.parent = parent
    return e


def make_tube(name: str, points, radius: float, mat, segments=10):
    bm = bmesh.new()
    rings = []
    pts = [Vector(p) for p in points]
    for idx, p in enumerate(pts):
        if idx == 0:
            t = (pts[1] - p).normalized()
        elif idx == len(pts) - 1:
            t = (p - pts[-2]).normalized()
        else:
            t = (pts[idx + 1] - pts[idx - 1]).normalized()
        up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
        b1 = t.cross(up).normalized()
        b2 = t.cross(b1).normalized()
        rv = []
        for j in range(segments):
            ang = 2.0 * math.pi * j / segments
            rv.append(bm.verts.new(p + (b1 * math.cos(ang) + b2 * math.sin(ang)) * radius))
        rings.append(rv)
    for r in range(len(rings) - 1):
        for j in range(segments):
            nj = (j + 1) % segments
            bm.faces.new((rings[r][j], rings[r][nj], rings[r + 1][nj], rings[r + 1][j])).material_index = 0
    return finalize_obj(name, bm, [mat], smooth=True)


# ---------------------------------------------------------------------------
# Reset Scene & Shared Palette
# ---------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24

MAT_CASE_DARK = make_pbr_mat("Mat_Case_Anodized", (0.075, 0.092, 0.120, 1.0), metallic=0.65, roughness=0.38, bump_strength=0.02, bump_scale=500.0)
MAT_CASE_TRIM = make_pbr_mat("Mat_Case_Trim_Metal", (0.19, 0.23, 0.29, 1.0), metallic=0.82, roughness=0.28)
MAT_CASE_INTERIOR = make_pbr_mat("Mat_Case_Interior", (0.045, 0.055, 0.072, 1.0), metallic=0.35, roughness=0.55)
MAT_RUBBER = make_pbr_mat("Mat_Rubber_Feet", (0.022, 0.025, 0.030, 1.0), roughness=0.85)
MAT_GLASS_SMOKED = make_pbr_mat("Mat_SidePanel_Glass", (0.14, 0.22, 0.32, 1.0), metallic=0.05, roughness=0.08, coat_weight=0.90, alpha=0.22)
MAT_ALUM_BRUSHED = make_pbr_mat("Mat_Aluminum_Brushed", (0.72, 0.75, 0.80, 1.0), metallic=0.94, roughness=0.26)
MAT_COPPER = make_pbr_mat("Mat_Copper_Heatpipe", (0.76, 0.42, 0.24, 1.0), metallic=0.95, roughness=0.24)
MAT_PCB_DARK = make_pbr_mat("Mat_PCB_Dark_ATX", (0.04, 0.07, 0.10, 1.0), roughness=0.38, coat_weight=0.20)
MAT_NIC_PCB = make_pbr_mat("Mat_NIC_Green_PCB", (0.03, 0.24, 0.13, 1.0), roughness=0.34, coat_weight=0.25)
MAT_GOLD = make_pbr_mat("Mat_Gold_Contact", (0.88, 0.68, 0.20, 1.0), metallic=1.0, roughness=0.18)
MAT_CYAN_GLOW = make_pbr_mat("Mat_LED_Cyan", (0.22, 0.74, 0.97, 1.0), roughness=0.15, emission_color=(0.22, 0.74, 0.97, 1.0), emission_strength=3.2)
MAT_SKY_GLOW = make_pbr_mat("Mat_CT_Docker_Blue", (0.055, 0.647, 0.914, 1.0), metallic=0.35, roughness=0.25, emission_color=(0.055, 0.647, 0.914, 1.0), emission_strength=0.9)
MAT_GREEN_GLOW = make_pbr_mat("Mat_LED_Green", (0.13, 0.77, 0.37, 1.0), roughness=0.15, emission_color=(0.13, 0.77, 0.37, 1.0), emission_strength=3.2)
MAT_PURPLE_GLOW = make_pbr_mat("Mat_LED_Purple", (0.66, 0.33, 0.97, 1.0), roughness=0.15, emission_color=(0.66, 0.33, 0.97, 1.0), emission_strength=3.0)
MAT_AMBER_GLOW = make_pbr_mat("Mat_LED_Amber", (0.96, 0.62, 0.04, 1.0), roughness=0.15, emission_color=(0.96, 0.62, 0.04, 1.0), emission_strength=3.0)
MAT_ROSE_GLOW = make_pbr_mat("Mat_LED_Rose", (0.96, 0.25, 0.37, 1.0), roughness=0.15, emission_color=(0.96, 0.25, 0.37, 1.0), emission_strength=3.0)

MAT_HOST_FRONT_UV = make_textured_mat("Mat_Host_Front_UV", "tex_host_front.png", roughness=0.30, metallic=0.15, emission_strength=0.18)
MAT_HOST_MOBO_UV = make_textured_mat("Mat_Host_Mobo_UV", "tex_host_mobo.png", roughness=0.34, coat_weight=0.22)
MAT_HYPERVISOR_UV = make_textured_mat("Mat_Hypervisor_Deck_UV", "tex_hypervisor_deck.png", roughness=0.20, coat_weight=0.45, emission_strength=0.32)
MAT_VM_SCREEN_UV = make_textured_mat("Mat_VM_Screen_UV", "tex_vm_screen_default.png", roughness=0.16, coat_weight=0.35, emission_strength=0.65)
MAT_VSWITCH_UV = make_textured_mat("Mat_VSwitch_Plate_UV", "tex_vswitch_default.png", roughness=0.22, coat_weight=0.35, emission_strength=0.40)
MAT_CT_SCREEN_UV = make_textured_mat("Mat_CT_Screen_UV", "tex_container_screen_default.png", roughness=0.16, coat_weight=0.35, emission_strength=0.65)


# ---------------------------------------------------------------------------
# MODEL 1: Host Workstation PC (ATX Tower, glass window facing -Y front, rear/eth0 facing +X right)
# Envelope: X in [-0.22, +0.22] (0.44m depth), Y in [-0.115, +0.115] (0.23m width), Z in [0.00, 0.46]
# ---------------------------------------------------------------------------
def build_host_pc(offset=(0.0, 0.0, 0.0), open_side_panel=False):
    root = make_empty("Host_PC_Root", offset) if offset != (0.0, 0.0, 0.0) else None
    ox, oy, oz = (0.0, 0.0, 0.0)

    # 1. Chassis_Body (open on -Y front side so glass window shows interior!)
    bm = bmesh.new()
    # Bottom floor & PSU shroud
    add_box(bm, (0.0, 0.0, 0.022), (0.44, 0.23, 0.020), mat_idx=0, bevel_w=0.003)
    add_box(bm, (0.0, 0.01, 0.072), (0.42, 0.20, 0.085), mat_idx=2, bevel_w=0.002)  # PSU shroud
    # Top roof panel
    add_box(bm, (0.0, 0.0, 0.448), (0.44, 0.23, 0.022), mat_idx=0, bevel_w=0.004)
    # Top dust mesh inset
    add_box(bm, (0.0, 0.0, 0.460), (0.32, 0.15, 0.003), mat_idx=2)
    # Back solid right-side panel (+Y = +0.11)
    add_box(bm, (0.0, 0.106, 0.235), (0.436, 0.016, 0.415), mat_idx=0, bevel_w=0.003)
    # Front intake bezel (-X = -0.212)
    add_box(bm, (-0.212, 0.0, 0.235), (0.020, 0.23, 0.425), mat_idx=0, bevel_w=0.004)
    # UV front panel badge facing -X
    add_uv_quad(
        bm,
        [
            (-0.223, 0.102, 0.036),
            (-0.223, -0.102, 0.036),
            (-0.223, -0.102, 0.432),
            (-0.223, 0.102, 0.432),
        ],
        mat_idx=4,
    )
    # Rear I/O panel wall (+X = +0.212) with PSU & PCIe framing
    add_box(bm, (0.212, 0.0, 0.235), (0.016, 0.226, 0.415), mat_idx=0, bevel_w=0.003)
    # Rear exhaust fan grille (+X upper)
    add_cyl(bm, (0.221, 0.01, 0.345), radius=0.052, depth=0.005, segments=20, axis="X", mat_idx=2)
    # Rear PSU AC socket (+X lower)
    add_box(bm, (0.221, 0.0, 0.068), (0.006, 0.070, 0.042), mat_idx=2)
    # Front-window perimeter bezel frame on -Y side (thin anodized border)
    add_box(bm, (0.0, -0.108, 0.028), (0.43, 0.014, 0.016), mat_idx=1)
    add_box(bm, (0.0, -0.108, 0.440), (0.43, 0.014, 0.016), mat_idx=1)
    add_box(bm, (-0.205, -0.108, 0.235), (0.018, 0.014, 0.41), mat_idx=1)
    add_box(bm, (0.205, -0.108, 0.235), (0.018, 0.014, 0.41), mat_idx=1)
    # 4 rubber feet sitting flush at Z = 0.000
    for fx in (-0.17, 0.17):
        for fy in (-0.085, 0.085):
            add_cyl(bm, (fx, fy, 0.006), radius=0.018, depth=0.012, segments=16, mat_idx=3)
    # Front internal intake fan rings (3x 120mm subtle glowing rings inside front -X)
    for fz in (0.16, 0.26, 0.36):
        add_cyl(bm, (-0.188, -0.005, fz), radius=0.044, depth=0.018, segments=20, axis="X", mat_idx=2)
        add_cyl(bm, (-0.182, -0.005, fz), radius=0.014, depth=0.020, segments=14, axis="X", mat_idx=5)

    finalize_obj("Chassis_Body", bm, [MAT_CASE_DARK, MAT_CASE_TRIM, MAT_CASE_INTERIOR, MAT_RUBBER, MAT_HOST_FRONT_UV, MAT_CYAN_GLOW], smooth=False, parent=root)

    # 2. SidePanel_Glass (movable smoked glass window on -Y face!)
    bm_g = bmesh.new()
    gy = -0.115
    add_box(bm_g, (0.0, gy, 0.235), (0.394, 0.005, 0.394), mat_idx=0)
    # Slim anodized perimeter frame around glass
    add_box(bm_g, (0.0, gy - 0.001, 0.432), (0.408, 0.008, 0.012), mat_idx=1)
    add_box(bm_g, (0.0, gy - 0.001, 0.038), (0.408, 0.008, 0.012), mat_idx=1)
    add_box(bm_g, (-0.198, gy - 0.001, 0.235), (0.012, 0.008, 0.396), mat_idx=1)
    add_box(bm_g, (0.198, gy - 0.001, 0.235), (0.012, 0.008, 0.396), mat_idx=1)
    # 4 knurled thumbscrews
    for tx in (-0.184, 0.184):
        for tz in (0.056, 0.414):
            add_cyl(bm_g, (tx, gy - 0.007, tz), radius=0.007, depth=0.010, segments=14, axis="Y", mat_idx=2)
    side_obj = finalize_obj("SidePanel_Glass", bm_g, [MAT_GLASS_SMOKED, MAT_CASE_TRIM, MAT_ALUM_BRUSHED], smooth=False, parent=root)
    if open_side_panel:
        side_obj.location = (0.0, -0.18, 0.0)

    # 3. Host_Motherboard (mounted on +Y tray, facing -Y front window)
    bm_mb = bmesh.new()
    add_box(bm_mb, (0.035, 0.072, 0.265), (0.285, 0.006, 0.305), mat_idx=0)
    # UV front face of motherboard facing -Y
    add_uv_quad(
        bm_mb,
        [
            (-0.106, 0.0685, 0.114),
            (0.176, 0.0685, 0.114),
            (0.176, 0.0685, 0.416),
            (-0.106, 0.0685, 0.416),
        ],
        mat_idx=1,
    )
    # VRM aluminum heatsinks around CPU
    add_box(bm_mb, (0.135, 0.052, 0.325), (0.032, 0.030, 0.115), mat_idx=2, bevel_w=0.002)
    add_box(bm_mb, (0.045, 0.054, 0.398), (0.120, 0.026, 0.024), mat_idx=2, bevel_w=0.002)
    # Chipset heatsink
    add_box(bm_mb, (-0.048, 0.058, 0.175), (0.062, 0.018, 0.055), mat_idx=3, bevel_w=0.002)
    finalize_obj("Host_Motherboard", bm_mb, [MAT_PCB_DARK, MAT_HOST_MOBO_UV, MAT_ALUM_BRUSHED, MAT_CASE_TRIM], smooth=False, parent=root)

    # 4. Host_CPU_Cooler (dark anodized dual-tower heatsink + copper pipes + glowing cyan ring)
    bm_cpu = bmesh.new()
    add_box(bm_cpu, (0.035, 0.018, 0.315), (0.095, 0.092, 0.098), mat_idx=0, bevel_w=0.003)
    # Stacked cooling fins silhouette
    for k in range(8):
        fz = 0.272 + k * 0.012
        add_box(bm_cpu, (0.035, 0.016, fz), (0.098, 0.095, 0.004), mat_idx=1)
    # 4 copper heatpipe caps protruding on -Y side
    for hx in (0.005, 0.025, 0.045, 0.065):
        add_cyl(bm_cpu, (hx, -0.030, 0.315), radius=0.004, depth=0.012, segments=10, axis="Y", mat_idx=2)
    # Front subtle glowing ring on cooler side
    add_box(bm_cpu, (-0.015, 0.018, 0.315), (0.008, 0.080, 0.080), mat_idx=3)
    finalize_obj("Host_CPU_Cooler", bm_cpu, [MAT_CASE_DARK, MAT_CASE_TRIM, MAT_COPPER, MAT_CYAN_GLOW], smooth=False, parent=root)

    # 5. Host_RAM (4x DDR5 DIMM sticks with metallic heatspreaders & subtle top LED bar)
    bm_ram = bmesh.new()
    for i in range(4):
        rx = -0.042 - i * 0.013
        add_box(bm_ram, (rx, 0.042, 0.315), (0.007, 0.042, 0.128), mat_idx=0, bevel_w=0.001)
        add_box(bm_ram, (rx, 0.020, 0.315), (0.005, 0.004, 0.124), mat_idx=1)
    finalize_obj("Host_RAM", bm_ram, [MAT_ALUM_BRUSHED, MAT_CYAN_GLOW], smooth=False, parent=root)

    # 6. Host_GPU (workstation GPU in top PCIe x16 slot)
    bm_gpu = bmesh.new()
    add_box(bm_gpu, (0.065, 0.005, 0.215), (0.245, 0.105, 0.034), mat_idx=0, bevel_w=0.003)
    add_box(bm_gpu, (0.065, -0.048, 0.215), (0.235, 0.004, 0.006), mat_idx=2)  # side light strip
    add_box(bm_gpu, (0.065, 0.005, 0.233), (0.242, 0.102, 0.003), mat_idx=1)  # brushed backplate
    finalize_obj("Host_GPU", bm_gpu, [MAT_CASE_DARK, MAT_CASE_TRIM, MAT_CYAN_GLOW], smooth=False, parent=root)

    # 7. Host_NIC_Eth0 (Dedicated PCIe 1GbE/10GbE NIC in lower slot, rear RJ45 pointing +X right!)
    bm_nic = bmesh.new()
    nic_z = 0.148
    # Green NIC PCB
    add_box(bm_nic, (0.145, 0.028, nic_z), (0.115, 0.070, 0.004), mat_idx=0)
    # Intel/Broadcom network controller heatsink
    add_box(bm_nic, (0.135, 0.025, nic_z + 0.008), (0.028, 0.028, 0.012), mat_idx=1, bevel_w=0.001)
    # Rear stainless PCIe bracket at +X = +0.216
    add_box(bm_nic, (0.215, 0.025, nic_z + 0.004), (0.005, 0.095, 0.022), mat_idx=1)
    # Shielded Metallic RJ45 Port protruding slightly at +X = +0.222 (eth0!)
    add_box(bm_nic, (0.214, 0.010, nic_z + 0.006), (0.022, 0.018, 0.015), mat_idx=1, bevel_w=0.001)
    # Dark 8P8C opening + gold pins facing +X
    add_box(bm_nic, (0.225, 0.010, nic_z + 0.006), (0.003, 0.012, 0.009), mat_idx=2)
    add_box(bm_nic, (0.2255, 0.010, nic_z + 0.003), (0.002, 0.008, 0.002), mat_idx=3)
    # Link/Activity LEDs (green + amber) right beside RJ45
    add_box(bm_nic, (0.225, 0.002, nic_z + 0.012), (0.003, 0.003, 0.003), mat_idx=4)
    add_box(bm_nic, (0.225, 0.018, nic_z + 0.012), (0.003, 0.003, 0.003), mat_idx=5)
    finalize_obj("Host_NIC_Eth0", bm_nic, [MAT_NIC_PCB, MAT_ALUM_BRUSHED, MAT_CASE_INTERIOR, MAT_GOLD, MAT_GREEN_GLOW, MAT_AMBER_GLOW], smooth=False, parent=root)

    # Anchor Empty for physical UTP cable on eth0 (+X face)
    make_empty("Anchor_Eth0_RJ45", (0.226, 0.010, nic_z + 0.006), parent=root)

    # 8. Host_OS_Hypervisor (crown plate on top of Host PC showing Host OS + VMware Workstation Pro)
    bm_hv = bmesh.new()
    add_box(bm_hv, (0.0, 0.0, 0.474), (0.42, 0.21, 0.012), mat_idx=0, bevel_w=0.002)
    add_uv_quad(
        bm_hv,
        [
            (-0.200, -0.098, 0.4808),
            (0.200, -0.098, 0.4808),
            (0.200, 0.098, 0.4808),
            (-0.200, 0.098, 0.4808),
        ],
        mat_idx=1,
    )
    # Glowing cyan edge rail around hypervisor deck
    add_box(bm_hv, (0.0, -0.106, 0.474), (0.415, 0.004, 0.006), mat_idx=2)
    finalize_obj("Host_OS_Hypervisor", bm_hv, [MAT_CASE_DARK, MAT_HYPERVISOR_UV, MAT_CYAN_GLOW], smooth=False, parent=root)

    return root


# ---------------------------------------------------------------------------
# MODEL 2: Modular 3D VM Node (VM1..VM6 template with 16:10 UV OLED Screen & bottom vNIC)
# Envelope: 0.28 (X) x 0.14 (Y) x 0.20 (Z), pivot Z=0 at bottom vNIC base
# ---------------------------------------------------------------------------
def build_vm_node(name_prefix="", offset=(0.0, 0.0, 0.0), led_mat=None):
    root = make_empty(f"{name_prefix}VM_Root", offset) if offset != (0.0, 0.0, 0.0) else None
    lmat = led_mat or MAT_GREEN_GLOW

    # 1. VM_Chassis (sleek dark slate beveled terminal housing)
    bm = bmesh.new()
    add_box(bm, (0.0, 0.0, 0.110), (0.280, 0.110, 0.180), mat_idx=0, bevel_w=0.010)
    # Anodized top trim plate
    add_box(bm, (0.0, 0.0, 0.201), (0.250, 0.088, 0.006), mat_idx=1, bevel_w=0.002)
    # Side cooling fins
    for side in (-1.0, 1.0):
        for k in range(4):
            add_box(bm, (side * 0.141, 0.0, 0.070 + k * 0.026), (0.004, 0.068, 0.008), mat_idx=1)
    # Recessed dark bezel frame on front (-Y) around OLED screen
    add_box(bm, (0.0, -0.054, 0.112), (0.256, 0.006, 0.160), mat_idx=2, bevel_w=0.002)
    finalize_obj(f"{name_prefix}VM_Chassis", bm, [MAT_CASE_DARK, MAT_CASE_TRIM, MAT_CASE_INTERIOR], smooth=False, parent=root)

    # 2. VM_Screen (16:10 UV-mapped OLED screen facing -Y front -> Three.js +Z!)
    bm_sc = bmesh.new()
    sw, sh = 0.244, 0.152
    sy = -0.058
    add_uv_quad(
        bm_sc,
        [
            (-sw / 2.0, sy, 0.112 - sh / 2.0),
            (+sw / 2.0, sy, 0.112 - sh / 2.0),
            (+sw / 2.0, sy, 0.112 + sh / 2.0),
            (-sw / 2.0, sy, 0.112 + sh / 2.0),
        ],
        mat_idx=0,
    )
    finalize_obj(f"{name_prefix}VM_Screen", bm_sc, [MAT_VM_SCREEN_UV], smooth=False, parent=root)

    # 3. VM_Status_Bar (separate mesh so Three.js tints its emissive per network mode!)
    bm_st = bmesh.new()
    add_box(bm_st, (0.0, -0.056, 0.194), (0.236, 0.007, 0.007), mat_idx=0)
    add_box(bm_st, (0.0, -0.056, 0.028), (0.236, 0.007, 0.005), mat_idx=0)
    finalize_obj(f"{name_prefix}VM_Status_Bar", bm_st, [lmat], smooth=False, parent=root)

    # 4. VM_vNIC_Port (bottom metallic vNIC collar at Z = 0.000..0.022)
    bm_vn = bmesh.new()
    add_box(bm_vn, (0.0, 0.0, 0.012), (0.044, 0.036, 0.020), mat_idx=0, bevel_w=0.002)
    add_box(bm_vn, (0.0, 0.0, 0.002), (0.022, 0.018, 0.004), mat_idx=1)
    finalize_obj(f"{name_prefix}VM_vNIC_Port", bm_vn, [MAT_ALUM_BRUSHED, MAT_GOLD], smooth=False, parent=root)

    make_empty(f"{name_prefix}Anchor_vNIC", (0.0, 0.0, 0.0), parent=root)
    return root


# ---------------------------------------------------------------------------
# MODEL 3: Modular 3D vSwitch Blade (VMnet0 / VMnet8 / VMnet1 / VMnet2 / LAN Segment)
# Envelope: 0.28 (X) x 0.14 (Y) x 0.046 (Z), pivot Z=0 at bottom
# ---------------------------------------------------------------------------
def build_vswitch_unit(name_prefix="", offset=(0.0, 0.0, 0.0), led_mat=None):
    root = make_empty(f"{name_prefix}VSwitch_Root", offset) if offset != (0.0, 0.0, 0.0) else None
    lmat = led_mat or MAT_GREEN_GLOW

    # 1. VSwitch_Body (sleek low-profile switch module with 6 virtual RJ45 ports along front -Y)
    bm = bmesh.new()
    add_box(bm, (0.0, 0.0, 0.022), (0.280, 0.140, 0.042), mat_idx=0, bevel_w=0.004)
    # 6 recessed metallic port bays on front (-Y)
    for i in range(6):
        px = -0.105 + i * 0.042
        add_box(bm, (px, -0.068, 0.018), (0.022, 0.008, 0.016), mat_idx=1)
        add_box(bm, (px, -0.0715, 0.018), (0.016, 0.003, 0.011), mat_idx=2)
    finalize_obj(f"{name_prefix}VSwitch_Body", bm, [MAT_CASE_DARK, MAT_ALUM_BRUSHED, MAT_CASE_INTERIOR], smooth=False, parent=root)

    # 2. VSwitch_Status_Bar (glowing mode strip across front upper edge)
    bm_st = bmesh.new()
    add_box(bm_st, (0.0, -0.071, 0.036), (0.260, 0.005, 0.006), mat_idx=0)
    finalize_obj(f"{name_prefix}VSwitch_Status_Bar", bm_st, [lmat], smooth=False, parent=root)

    # 3. VSwitch_Label_Plate (top UV plate facing +Z with slight readability bevel, mapped 0..1)
    bm_lb = bmesh.new()
    lw, ld = 0.256, 0.118
    add_uv_quad(
        bm_lb,
        [
            (-lw / 2.0, -ld / 2.0, 0.0442),
            (+lw / 2.0, -ld / 2.0, 0.0442),
            (+lw / 2.0, +ld / 2.0, 0.0442),
            (-lw / 2.0, +ld / 2.0, 0.0442),
        ],
        mat_idx=0,
    )
    finalize_obj(f"{name_prefix}VSwitch_Label_Plate", bm_lb, [MAT_VSWITCH_UV], smooth=False, parent=root)
    return root


# ---------------------------------------------------------------------------
# Studio Lighting & Camera Helper
# ---------------------------------------------------------------------------
def setup_studio(cam_loc, cam_target, floor_radius=0.95, floor_z=-0.002, lens=46.0):
    if not FOR_GLB_EXPORT:
        bm_fl = bmesh.new()
        bmesh.ops.create_cone(bm_fl, cap_ends=True, cap_tris=False, segments=56, radius1=floor_radius, radius2=floor_radius, depth=0.004)
        mat_fl = make_pbr_mat("Mat_Studio_Floor", (0.022, 0.030, 0.045, 1.0), metallic=0.10, roughness=0.68)
        fl = finalize_obj("Studio_Floor", bm_fl, [mat_fl], smooth=True)
        fl.location = (0.0, 0.0, floor_z)

        world = bpy.data.worlds.new("VMwareStudioWorld")
        scene.world = world
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs["Color"].default_value = (0.015, 0.022, 0.036, 1.0)
            bg.inputs["Strength"].default_value = 0.70

        def add_light(name, loc, energy, size, color=(1.0, 1.0, 1.0)):
            ld = bpy.data.lights.new(name=name, type="AREA")
            ld.energy = energy
            ld.size = size
            ld.color = color
            lo = bpy.data.objects.new(name=name, object_data=ld)
            scene.collection.objects.link(lo)
            lo.location = loc
            lo.rotation_euler = (Vector(cam_target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

        scale = max(1.0, floor_radius / 0.85)
        add_light("Key_Light",  (-0.75 * scale, -1.05 * scale, 1.05 * scale), 38.0 * scale, 0.9 * scale, (1.0, 0.98, 0.95))
        add_light("Fill_Light", ( 0.95 * scale, -0.75 * scale, 0.65 * scale), 20.0 * scale, 1.1 * scale, (0.84, 0.92, 1.0))
        add_light("Rim_Light",  ( 0.25 * scale,  1.15 * scale, 0.85 * scale), 28.0 * scale, 0.8 * scale, (0.80, 0.92, 1.0))

    cam_data = bpy.data.cameras.new("MainCamera")
    cam_data.lens = lens
    cam_data.clip_start = 0.005
    cam_data.clip_end = 50.0
    cam_obj = bpy.data.objects.new("MainCamera", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = cam_loc
    cam_obj.rotation_euler = (Vector(cam_target) - Vector(cam_loc)).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass


# ---------------------------------------------------------------------------
# MODEL 4: Compact Isometric Container Capsule (Docker / Podman / LXC)
# Envelope: 0.24 (X) x 0.17 (Y) x 0.15 (Z), pivot Z=0 at bottom Anchor_CT_Net
# ---------------------------------------------------------------------------
def build_container_unit(name_prefix="", offset=(0.0, 0.0, 0.0), frame_mat=None):
    root = make_empty(f"{name_prefix}CT_Root", offset) if offset != (0.0, 0.0, 0.0) else None
    fmat = frame_mat or MAT_SKY_GLOW

    # 1. CT_Body: dark anodized container housing with 3 shipping-container side ribs
    bm = bmesh.new()
    add_box(bm, (0.0, 0.006, 0.080), (0.236, 0.152, 0.132), mat_idx=0, bevel_w=0.008)
    for side in (-1.0, 1.0):
        for k in (-1, 0, 1):
            add_box(bm, (side * 0.119, 0.014 + k * 0.036, 0.080), (0.006, 0.014, 0.104), mat_idx=1, bevel_w=0.001)
    # Recessed top ventilation grid plate
    add_box(bm, (0.0, 0.010, 0.147), (0.194, 0.112, 0.006), mat_idx=2)
    finalize_obj(f"{name_prefix}CT_Body", bm, [MAT_CASE_DARK, MAT_CASE_TRIM, MAT_CASE_INTERIOR], smooth=False, parent=root)

    # 2. CT_Runtime_Frame: beveled perimeter collar & bottom connector ring tinted per runtime
    bm_fr = bmesh.new()
    # Top frame bars
    add_box(bm_fr, (0.0, -0.068, 0.145), (0.240, 0.010, 0.009), mat_idx=0, bevel_w=0.002)
    add_box(bm_fr, (0.0, +0.080, 0.145), (0.240, 0.010, 0.009), mat_idx=0, bevel_w=0.002)
    add_box(bm_fr, (-0.116, 0.006, 0.145), (0.010, 0.154, 0.009), mat_idx=0, bevel_w=0.002)
    add_box(bm_fr, (+0.116, 0.006, 0.145), (0.010, 0.154, 0.009), mat_idx=0, bevel_w=0.002)
    # Bottom corner rails
    add_box(bm_fr, (0.0, -0.068, 0.016), (0.240, 0.010, 0.008), mat_idx=0, bevel_w=0.0015)
    add_box(bm_fr, (-0.116, 0.006, 0.016), (0.010, 0.154, 0.008), mat_idx=0, bevel_w=0.0015)
    add_box(bm_fr, (+0.116, 0.006, 0.016), (0.010, 0.154, 0.008), mat_idx=0, bevel_w=0.0015)
    # Bottom veth/netns connector collar sitting at Z = 0.000..0.014
    add_cyl(bm_fr, (0.0, 0.0, 0.007), radius=0.022, depth=0.014, segments=16, mat_idx=0)
    finalize_obj(f"{name_prefix}CT_Runtime_Frame", bm_fr, [fmat], smooth=False, parent=root)

    # 3. CT_Screen: front UV OLED panel tilted 10 deg upward for crisp elevated camera readability
    bm_sc = bmesh.new()
    sw, sh = 0.208, 0.112
    tilt = math.radians(10.0)
    cy, cz = -0.073, 0.081
    hw, hh = sw * 0.5, sh * 0.5
    dy_top = hh * math.sin(tilt)
    dz_top = hh * math.cos(tilt)
    add_uv_quad(
        bm_sc,
        [
            (-hw, cy - dy_top, cz - dz_top),
            (+hw, cy - dy_top, cz - dz_top),
            (+hw, cy + dy_top, cz + dz_top),
            (-hw, cy + dy_top, cz + dz_top),
        ],
        mat_idx=0,
    )
    finalize_obj(f"{name_prefix}CT_Screen", bm_sc, [MAT_CT_SCREEN_UV], smooth=False, parent=root)

    # 4. CT_Status_LED: top-right corner indicator dot
    bm_led = bmesh.new()
    add_box(bm_led, (0.094, -0.068, 0.150), (0.018, 0.010, 0.007), mat_idx=0)
    finalize_obj(f"{name_prefix}CT_Status_LED", bm_led, [MAT_GREEN_GLOW], smooth=False, parent=root)

    make_empty(f"{name_prefix}Anchor_CT_Net", (0.0, 0.0, 0.0), parent=root)
    return root


# ---------------------------------------------------------------------------
# Execute selected TARGET_MODE
# ---------------------------------------------------------------------------
if TARGET_MODE == "host_pc":
    build_host_pc(open_side_panel=False)
    setup_studio(cam_loc=(0.56, -0.82, 0.50), cam_target=(0.0, 0.0, 0.23), floor_radius=0.80)
elif TARGET_MODE == "vm_node":
    build_vm_node()
    setup_studio(cam_loc=(0.30, -0.44, 0.24), cam_target=(0.0, 0.0, 0.105), floor_radius=0.45)
elif TARGET_MODE == "vswitch":
    build_vswitch_unit()
    setup_studio(cam_loc=(0.24, -0.36, 0.24), cam_target=(0.0, 0.0, 0.024), floor_radius=0.40)
elif TARGET_MODE == "container_unit":
    build_container_unit()
    setup_studio(cam_loc=(0.25, -0.38, 0.22), cam_target=(0.0, 0.0, 0.080), floor_radius=0.38)
elif TARGET_MODE == "hero_scene":
    # Complete 4-layer studio showcase: Open Host PC + 4 vSwitches + 3 VMs + 2 containers above VM1
    build_host_pc(offset=(0.0, 0.0, 0.0), open_side_panel=True)
    sw_defs = [
        ("VMnet0_", (-0.42, 0.08, 0.60), MAT_CYAN_GLOW),
        ("VMnet8_", (-0.14, 0.08, 0.60), MAT_GREEN_GLOW),
        ("VMnet1_", ( 0.14, 0.08, 0.60), MAT_PURPLE_GLOW),
        ("VMnet2_", ( 0.42, 0.08, 0.60), MAT_AMBER_GLOW),
    ]
    for pref, pos, mat in sw_defs:
        build_vswitch_unit(name_prefix=pref, offset=pos, led_mat=mat)
        make_tube(
            f"Cable_{pref}Up",
            [pos, (pos[0] * 0.65, 0.06, 0.53), (pos[0] * 0.35, 0.02, 0.48)],
            radius=0.0055,
            mat=mat,
        )
    vm_defs = [
        ("VM1_", (-0.36, -0.02, 0.84), (-0.14, 0.05, 0.64), MAT_GREEN_GLOW),
        ("VM2_", ( 0.00, -0.02, 0.84), (-0.42, 0.05, 0.64), MAT_CYAN_GLOW),
        ("VM3_", ( 0.36, -0.02, 0.84), ( 0.14, 0.05, 0.64), MAT_PURPLE_GLOW),
    ]
    for pref, vpos, spos, mat in vm_defs:
        build_vm_node(name_prefix=pref, offset=vpos, led_mat=mat)
        make_tube(
            f"Cable_{pref}vNIC",
            [(vpos[0], vpos[1], vpos[2]), (vpos[0], (vpos[1] + spos[1]) * 0.5, 0.74), (spos[0], spos[1], spos[2])],
            radius=0.006,
            mat=mat,
        )
    # Layer 4 showcase: 2 containers above VM1 (Docker + Podman)
    build_container_unit(name_prefix="CT1_", offset=(-0.50, -0.02, 1.14), frame_mat=MAT_SKY_GLOW)
    build_container_unit(name_prefix="CT2_", offset=(-0.22, -0.02, 1.14), frame_mat=MAT_PURPLE_GLOW)
    make_tube("Cable_CT1", [(-0.50, -0.02, 1.14), (-0.42, -0.02, 1.09), (-0.36, -0.02, 1.04)], radius=0.0045, mat=MAT_SKY_GLOW)
    make_tube("Cable_CT2", [(-0.22, -0.02, 1.14), (-0.30, -0.02, 1.09), (-0.36, -0.02, 1.04)], radius=0.0045, mat=MAT_PURPLE_GLOW)

    setup_studio(cam_loc=(1.18, -2.25, 1.24), cam_target=(-0.04, 0.0, 0.62), floor_radius=1.22, lens=35.0)

bpy.ops.file.pack_all()
print(f"VMware/Multi-HV asset build complete: mode={TARGET_MODE}, for_glb={FOR_GLB_EXPORT}")
