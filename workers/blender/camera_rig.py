"""AdLab camera rig — deterministic camera choreography for product UGC.

Run headless:
    blender -b product.blend -P camera_rig.py -- --move orbit --frames 48 --out /jobs/x/frames

Writes PNG frames plus camera.json (per-frame camera transform) so the same move can be
replayed on any engine, including feeding Veo as first/last-frame conditioning.
"""
import bpy
import json
import math
import os
import sys


MOVES = {
    # name: (function, default duration in frames)
    "orbit": ("orbit_object", 96),
    "dolly_in": ("dolly_in", 48),
    "crane_up": ("crane_up", 64),
    "handheld_push": ("handheld_push", 72),
    "rack_focus_arc": ("rack_focus_arc", 80),
}


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    opts = {"move": "orbit", "frames": None, "radius": 1.6, "cam_height": 0.9, "out": "/tmp/adlab_frames"}
    # --height is the RENDER height (worker passes it); --cam-height is the rig's
    # camera elevation. Distinct flags because 0.9m and 720px are both "height".
    i = 0
    while i < len(argv):
        key = argv[i].lstrip("-").replace("-", "_")
        if key == "height":
            key = "height"  # render height
        opts[key] = argv[i + 1] if i + 1 < len(argv) else "1"
        i += 2
    opts["frames"] = int(opts["frames"]) if opts.get("frames") else None
    opts["radius"] = float(opts["radius"])
    opts["cam_height"] = float(opts.get("cam_height", 0.9))
    return opts


def ensure_camera():
    cam = bpy.data.objects.get("AdLabCam")
    if cam is None:
        data = bpy.data.cameras.new("AdLabCamData")
        cam = bpy.data.objects.new("AdLabCam", data)
        bpy.context.scene.collection.objects.link(cam)
    cam.data.lens = 55
    bpy.context.scene.camera = cam
    return cam


def look_at(cam, target):
    import mathutils
    direction = target - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def orbit_object(cam, t, opts):
    a = t * math.pi * 2
    cam.location = (opts["radius"] * math.cos(a), opts["radius"] * math.sin(a), opts.get("cam_height", 0.9))
    look_at(cam, __import__("mathutils").Vector((0, 0, 0.35)))


def dolly_in(cam, t, opts):
    r = opts["radius"] * (1.0 - 0.45 * t)
    cam.location = (0, -r, opts.get("cam_height", 0.9) * 0.9)
    look_at(cam, __import__("mathutils").Vector((0, 0, 0.35)))


def crane_up(cam, t, opts):
    h = opts.get("cam_height", 0.9) + t * 1.4
    r = opts["radius"] * (1.0 - 0.25 * t)
    cam.location = (r * 0.35, -r, h)
    look_at(cam, __import__("mathutils").Vector((0, 0, 0.3)))


def handheld_push(cam, t, opts):
    import random
    r = opts["radius"] * (1.0 - 0.3 * t)
    jx = math.sin(t * 37.0) * 0.01 + (random.random() - 0.5) * 0.006
    jy = math.cos(t * 29.0) * 0.008 + (random.random() - 0.5) * 0.006
    cam.location = (jx, -r, opts.get("cam_height", 0.9) * 0.95 + jy)
    look_at(cam, __import__("mathutils").Vector((0, 0, 0.35)))


def rack_focus_arc(cam, t, opts):
    a = -0.6 + t * 1.2
    cam.location = (opts["radius"] * math.sin(a), -opts["radius"] * math.cos(a), opts.get("cam_height", 0.9))
    look_at(cam, __import__("mathutils").Vector((0, 0, 0.35)))
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = 1.15 + 0.25 * math.sin(t * math.pi)


def configure_render(scene, opts):
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x = int(opts.get("width", 1080))
    scene.render.resolution_y = int(opts.get("height", 1920))
    scene.render.resolution_percentage = 100
    scene.render.fps = int(opts.get("fps", 24))
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"


def main():
    opts = parse_args()
    if opts["move"] not in MOVES:
        raise SystemExit(f"unknown move {opts['move']}; choose from {sorted(MOVES)}")
    fn_name, default_frames = MOVES[opts["move"]]
    frames = opts["frames"] or default_frames
    out = opts["out"]
    os.makedirs(out, exist_ok=True)

    cam = ensure_camera()
    scene = bpy.context.scene
    configure_render(scene, opts)

    move_fn = globals()[fn_name]
    timeline = []

    for f in range(1, frames + 1):
        t = (f - 1) / max(1, frames - 1)
        move_fn(cam, t, opts)
        scene.frame_set(f)
        timeline.append(
            {
                "frame": f,
                "location": [round(v, 5) for v in cam.location],
                "rotation_euler": [round(v, 5) for v in cam.rotation_euler],
                "lens": cam.data.lens,
            }
        )
        scene.render.filepath = os.path.join(out, f"frame_{f:04d}.png")
        bpy.ops.render.render(write_still=True)

    with open(os.path.join(out, "camera.json"), "w", encoding="utf-8") as fh:
        json.dump(
            {
                "move": opts["move"],
                "frames": frames,
                "resolution": [scene.render.resolution_x, scene.render.resolution_y],
                "fps": scene.render.fps,
                "timeline": timeline,
            },
            fh,
            indent=2,
        )
    print(f"ADLAB_RIG_DONE move={opts['move']} frames={frames} out={out}")


if __name__ == "__main__":
    main()
