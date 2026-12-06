# Builds assets/title.glb: "apple / royale" in the Apple Royale font as a
# rounded red 3D mesh with a dark outline behind.
#   blender -b -P tools/title_glb.py -- <font.ttf> <out.glb> [text]
# (text: other words in the same style, e.g. the menus' titles; "\n" for a new line)
# Use AppleRoyaleTitle.ttf from the sibling apple-royale-font repository.
import math
import sys
import bmesh
import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree

args = sys.argv[sys.argv.index("--") + 1 :]
font_path, out_path = args[:2]
TEXT = args[2].replace("\\n", "\n") if len(args) > 2 else "apple\nroyale"
ARC = 1.1  # radians the words bend through, arching over the apple

bpy.ops.wm.read_factory_settings(use_empty=True)
font = bpy.data.fonts.load(font_path)


def material(name, rgb, rough=0.55):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    return m


def lin(h):  # sRGB hex → linear
    c = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


# Arch the words over the apple: wrap the text's x around a circle centred
# below it (so the lines stay concentric and each letter leans out along
# the curve), the whole width spanning ARC radians.
def arch(mesh):
    xs = [v.co.x for v in mesh.vertices]
    mid = (max(xs) + min(xs)) / 2
    r = (max(xs) - min(xs)) / ARC
    for v in mesh.vertices:
        t = (v.co.x - mid) / r
        d = r + v.co.y
        v.co.x, v.co.y = d * math.sin(t), d * math.cos(t) - r


def text_mesh(name, extrude, bevel, offset, y):
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = TEXT
    cu.font = font
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.space_line = 1.04
    cu.extrude = extrude
    cu.bevel_depth = bevel
    cu.bevel_resolution = 7
    cu.offset = offset
    cu.resolution_u = 8
    ob = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.convert(target="MESH")
    ob.select_set(False)
    arch(ob.data)
    # Stand up, facing -Y (Blender's front view).
    ob.rotation_euler = (1.5708, 0, 0)
    ob.location = (0, y, 0)
    return ob


extrude = 0.035
bevel = 0.024
stroke_expansion = 0.012
front = text_mesh("TitleText", extrude, bevel, stroke_expansion - bevel, 0)
mesh = bmesh.new()
mesh.from_mesh(front.data)
face_z = max(v.co.z for v in mesh.verts)
cap = {f for f in mesh.faces if all(abs(v.co.z - face_z) < 1e-5 for v in f.verts)}
edges = {edge for face in cap for edge in face.edges}
boundary = [edge for edge in edges if sum(f in cap for f in edge.link_faces) == 1]
samples = []
for edge in boundary:
    a, b = (v.co for v in edge.verts)
    count = max(1, math.ceil((a - b).length / 0.003))
    samples.extend(a.lerp(b, i / count) for i in range(count + 1))
rim = KDTree(len(samples))
for i, point in enumerate(samples):
    rim.insert(point, i)
rim.balance()
bmesh.ops.subdivide_edges(mesh, edges=list(edges), cuts=3, use_grid_fill=True)
sample_offsets = [Vector((0.012 * math.cos(i * math.tau / 8),
                          0.012 * math.sin(i * math.tau / 8), 0))
                  for i in range(8)]
for vertex in mesh.verts:
    # Dome the face toward the camera. The rim and all XY coordinates stay put.
    if abs(vertex.co.z - face_z) < 1e-5:
        distance = rim.find(vertex.co)[2]
        if distance > 0.0015:
            # Average across the ridge while tapering to the original rim.
            mean = sum(rim.find(vertex.co + offset)[2] for offset in sample_offsets) / len(sample_offsets)
            blend = min(1, (distance - 0.0015) / 0.024)
            crown = distance + (mean - distance) * blend
            vertex.co.z += 0.48 * (crown - 0.0015)
    vertex.co.z += max(0, vertex.co.z - extrude)
mesh.to_mesh(front.data)
mesh.free()
front.data.materials.append(material("TitleRed", lin("d8262b"), 0.42))
# Smooth the bevel into the face for a continuous highlight across the letters.
for face in front.data.polygons:
    face.use_smooth = True

back = text_mesh("TitleOutline", 0.035, 0.0, stroke_expansion + 0.008, 0.065)
back.data.materials.append(material("TitleOutlineMat", lin("2a1208"), 0.8))

bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_apply=True)
