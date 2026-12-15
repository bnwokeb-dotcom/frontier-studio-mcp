"""AdLab Blender render worker for Google Colab.

Design: pull-based. Every claim is an atomic write to GCS, so a Colab disconnect
loses at most one frame instead of the whole job. Re-running this cell resumes.

Usage in a Colab cell:
    !python adlab_colab_worker.py --worker adlab-1 --max-jobs 5
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request

BUCKET = os.environ.get("ADLAB_BUCKET", "adlab-render-jobs")
BLENDER_VERSION = os.environ.get("ADLAB_BLENDER", "4.2.3")
BLENDER_DIR = "/content/blender"


def gsutil_available():
    return shutil.which("gsutil") is not None


def run(cmd, **kw):
    return subprocess.run(cmd, shell=isinstance(cmd, str), check=True, capture_output=True, text=True, **kw)


def gcs_ls(prefix):
    res = run(f"gsutil ls {prefix}")
    return [line.strip() for line in res.stdout.splitlines() if line.strip()]


def gcs_get(uri, dest_dir):
    run(f"gsutil cp {uri} {dest_dir}/")


def gcs_cp(local, uri):
    run(f"gsutil -m cp -r {local} {uri}")


def claim(job_id, worker):
    """Atomic create-if-not-exists via ifGenerationMatch=0. Returns True when
    this worker won the claim, False when the object already exists (412) or
    the upload otherwise fails."""
    body = json.dumps({"worker": worker, "claimed_at": int(time.time())}).encode()
    token = subprocess.run(
        ["gcloud", "auth", "print-access-token"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    url = (
        f"https://storage.googleapis.com/upload/storage/v1/b/{BUCKET}/o"
        f"?uploadType=media&name=jobs%2F{job_id}%2Fclaim.json&ifGenerationMatch=0"
    )
    res = subprocess.run(
        [
            "curl", "-sS", "-X", "POST", "--fail-with-body",
            "-H", f"Authorization: Bearer {token}",
            "-H", "Content-Type: application/json",
            "--data-binary", "@-",
            url,
        ],
        input=body,
        capture_output=True,
    )
    return res.returncode == 0


def ensure_blender():
    exe = os.path.join(BLENDER_DIR, "blender")
    if os.path.exists(exe):
        return exe
    url = (
        f"https://download.blender.org/release/Blender{BLENDER_VERSION.split('.')[0]}."
        f"{BLENDER_VERSION.split('.')[1]}/blender-{BLENDER_VERSION}-linux-x64.tar.xz"
    )
    os.makedirs(BLENDER_DIR, exist_ok=True)
    run(f"curl -sSL {url} -o /content/blender.tar.xz")
    run(f"tar -xf /content/blender.tar.xz -C {BLENDER_DIR} --strip-components=1")
    return exe


def process_job(blender, job_uri, worker, workdir):
    job = job_uri.rstrip("/").split("/")[-1]
    root = os.path.join(workdir, job)
    os.makedirs(root, exist_ok=True)

    gcs_get(f"{job_uri}/request.json", root)
    with open(os.path.join(root, "request.json"), encoding="utf-8") as fh:
        request = json.load(fh)

    scene_uri = request.get("scene", "")
    if scene_uri:
        gcs_get(scene_uri, root)

    frames_dir = os.path.join(root, "frames")
    move = request.get("move", "orbit")
    frames = str(request.get("frames", "")) if request.get("frames") else ""

    script = os.path.join(root, "camera_rig.py")
    urllib.request.urlretrieve(request["rig_script"], script)

    cmd = [
        blender, "-b", os.path.join(root, os.path.basename(scene_uri)), "-P", script,
        "--", "--move", move, "--out", frames_dir,
    ]
    if frames:
        cmd += ["--frames", frames]
    for key in ("width", "height", "fps"):
        if request.get(key):
            cmd += [f"--{key}", str(request[key])]
    run(cmd)

    # Encode a previz.mp4 the MCP/lanes can consume as reference video.
    fps = str(request.get("fps", 24))
    previz_mp4 = os.path.join(root, "previz.mp4")
    run([
        "ffmpeg", "-y", "-v", "error", "-framerate", fps,
        "-i", os.path.join(frames_dir, "frame_%04d.png"),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", fps, previz_mp4,
    ])
    gcs_cp(previz_mp4, f"{job_uri}/previz.mp4")
    gcs_cp(f"{frames_dir}/camera.json", f"{job_uri}/camera.json")
    run(f"gsutil -m cp -r {frames_dir} {job_uri}/")
    gcs_cp(os.path.join(root, "request.json"), f"{job_uri}/done.json")
    return job


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worker", default="colab")
    ap.add_argument("--max-jobs", type=int, default=1)
    ap.add_argument("--workdir", default="/content/adlab")
    args = ap.parse_args()

    if not gsutil_available():
        sys.exit("gsutil not found — run `pip install gsutil` first")

    blender = ensure_blender()
    os.makedirs(args.workdir, exist_ok=True)

    processed = 0
    pending = gcs_ls(f"gs://{BUCKET}/jobs/*/request.json")
    for uri in pending:
        if processed >= args.max_jobs:
            break
        job_uri = uri.rsplit("/", 1)[0]
        done = subprocess.run(["gsutil", "stat", f"{job_uri}/done.json"], capture_output=True)
        if done.returncode == 0:
            continue
        job_id = job_uri.rstrip("/").split("/")[-1]
        if not claim(job_id, args.worker):
            print(f"[{args.worker}] job {job_id} already claimed by another worker — skipping")
            continue
        print(f"[{args.worker}] rendering {job_uri}")
        job = process_job(blender, job_uri, args.worker, args.workdir)
        print(f"[{args.worker}] done {job}")
        processed += 1

    print(f"[{args.worker}] finished, jobs processed={processed}")


if __name__ == "__main__":
    main()
