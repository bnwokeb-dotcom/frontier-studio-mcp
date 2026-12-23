#!/usr/bin/env python3
"""
audio_qc.py — deterministic audio stem gate for the soundstage skill.

The three fastest tells of cheap AI cinema are dry TTS pasted over wet
architecture, stock predator roars, and wall-to-wall music. None of those are
catchable by prose. Silence, wrong sample rate, and byte-duplicate placeholder
stems are all mechanically checkable, so they are checked here.

Usage:
    python audio_qc.py <stem.wav> [<stem2.wav> ...] [--master <final.mp4>]
                       [--target-lufs -14] [--min-db -75] [--require-sr 48000]

Checks per stem:
    E001 file missing / unreadable
    E002 silent stem (max volume <= min-db) — a placeholder, not audio
    E003 wrong sample rate
    E004 zero or near-zero duration
    E005 byte-identical duplicate of another stem (copy-paste placeholder)

Checks on the master (if --master given):
    E010 master unreadable
    E011 integrated loudness off target by more than 1.5 LU
    E012 true peak above -1.0 dBTP

Exit 0 = all pass. Exit 1 = violations.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

SILENCE_RE = re.compile(r"max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB")
LUFS_RE = re.compile(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS")
PEAK_RE = re.compile(r"Peak:\s*(-?\d+(?:\.\d+)?)\s*dB")


def run(cmd):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except FileNotFoundError:
        return 127, "ffmpeg/ffprobe not found on PATH"
    except subprocess.TimeoutExpired:
        return 124, "timeout"


def probe(path):
    code, out = run([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=sample_rate,channels,duration",
        "-of", "default=noprint_wrappers=1", str(path),
    ])
    if code != 0:
        return None
    info = {}
    for line in out.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            info[k.strip()] = v.strip()
    try:
        info["sample_rate"] = int(info.get("sample_rate", 0))
        info["channels"] = int(info.get("channels", 0))
        info["duration"] = float(info.get("duration", 0) or 0)
    except ValueError:
        return None
    return info


def max_volume(path):
    code, out = run([
        "ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
        "-af", "volumedetect", "-f", "null", "-",
    ])
    m = SILENCE_RE.search(out)
    return float(m.group(1)) if m else None


def loudness(path):
    code, out = run([
        "ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
        "-af", "loudnorm=print_format=summary", "-f", "null", "-",
    ])
    lufs = LUFS_RE.search(out)
    peak = PEAK_RE.search(out)
    return (
        float(lufs.group(1)) if lufs else None,
        float(peak.group(1)) if peak else None,
    )


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def check_stems(stems, min_db, require_sr):
    violations = []
    seen = {}
    report = []

    for s in stems:
        p = Path(s)
        entry = {"stem": p.name, "ok": True}

        if not p.exists():
            violations.append({"code": "E001", "stem": p.name, "message": "file missing"})
            entry["ok"] = False
            report.append(entry)
            continue

        info = probe(p)
        if not info:
            violations.append({"code": "E001", "stem": p.name, "message": "unreadable audio stream"})
            entry["ok"] = False
            report.append(entry)
            continue

        entry.update({
            "sample_rate": info["sample_rate"],
            "channels": info["channels"],
            "duration_s": round(info["duration"], 3),
        })

        if info["duration"] <= 0.05:
            violations.append({"code": "E004", "stem": p.name,
                               "message": f"duration {info['duration']:.3f}s is effectively empty"})
            entry["ok"] = False

        if require_sr and info["sample_rate"] != require_sr:
            violations.append({"code": "E003", "stem": p.name,
                               "message": f"sample rate {info['sample_rate']} != {require_sr}"})
            entry["ok"] = False

        mv = max_volume(p)
        entry["max_volume_db"] = mv
        if mv is not None and mv <= min_db:
            violations.append({"code": "E002", "stem": p.name,
                               "message": f"silent stem (max {mv} dB <= {min_db} dB) — placeholder, not audio"})
            entry["ok"] = False

        d = digest(p)
        if d in seen:
            violations.append({"code": "E005", "stem": p.name,
                               "message": f"byte-identical duplicate of {seen[d]} — copy-paste placeholder"})
            entry["ok"] = False
        else:
            seen[d] = p.name

        report.append(entry)

    return violations, report


def check_master(master, target_lufs):
    violations = []
    p = Path(master)
    if not p.exists():
        return [{"code": "E010", "message": "master file missing"}], {}

    info = probe(p)
    if not info:
        return [{"code": "E010", "message": "master has no readable audio stream"}], {}

    lufs, peak = loudness(p)
    entry = {"integrated_lufs": lufs, "true_peak_db": peak, "target_lufs": target_lufs}

    if lufs is not None and abs(lufs - target_lufs) > 1.5:
        violations.append({"code": "E011",
                           "message": f"integrated loudness {lufs} LUFS is {abs(lufs-target_lufs):.1f} LU from target {target_lufs}"})
    if peak is not None and peak > -1.0:
        violations.append({"code": "E012",
                           "message": f"true peak {peak} dBTP exceeds -1.0 dBTP ceiling"})

    return violations, entry


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("stems", nargs="+")
    ap.add_argument("--master")
    ap.add_argument("--target-lufs", type=float, default=-14.0)
    ap.add_argument("--min-db", type=float, default=-75.0)
    ap.add_argument("--require-sr", type=int, default=48000)
    args = ap.parse_args()

    v1, report = check_stems(args.stems, args.min_db, args.require_sr)
    v2, master_entry = ([], {})
    if args.master:
        v2, master_entry = check_master(args.master, args.target_lufs)

    violations = v1 + v2
    print(json.dumps({
        "stems_checked": len(args.stems),
        "passed": not violations,
        "violation_count": len(violations),
        "violations": violations,
        "stems": report,
        "master": master_entry,
    }, indent=2))
    return 0 if not violations else 1


if __name__ == "__main__":
    sys.exit(main())
