#!/usr/bin/env python3
"""
prompt_compiler.py — deterministic per-model prompt compiler for frontier film shots.

Takes a structured shot object and emits the payload shape each render model
actually responds best to. No prose interpretation, no freeform drift.

Models:
  omni_flash   — Gemini Omni Flash 1.2 (video + native audio, ~$0.07/s)
  veo31        — Veo 3.1 (first/last frame, ingredients, sampleCount)
  nanobanana3  — Nano Banana 3 (image, layers, refs, thinking)
  minimax_h3   — MiniMax Hailuo H3 (I2V, natural-language camera sentences)

Usage:
    python prompt_compiler.py <shot.json> --model omni_flash
    python prompt_compiler.py <shot.json> --model all
"""
import argparse
import json
import re
import sys
from pathlib import Path

# ---------------------------------------------------------------- vocabularies

LENS_BY_JOB = {
    "geography": "24mm wide",
    "two_shot": "35mm medium",
    "dialogue": "50mm over-the-shoulder",
    "insert": "50mm macro",
    "reaction": "50mm tight profile",
    "scale": "24mm low-angle wide",
    "intimacy": "50mm close",
}

BANNED_TOKENS = [
    "8k", "65mm", "masterpiece", "hyperrealistic", "hyper-realistic",
    "unreal engine", "ue5", "octane", "glowing runes", "flawless skin",
    "dramatic", "cinematic lighting", "best quality", "award winning",
    "photorealistic", "4k uhd", "trending on artstation",
]

SENSOR_SUFFIX = (
    "clean 35mm anamorphic digital sensor capture, uneven weathered skin with "
    "visible pores and under-eye fatigue, damp material wear, zero cross-hatching, "
    "zero mesh lines"
)

NEGATIVE_BASE = [
    "blur", "extra fingers", "fused fingers", "flickering", "glowing eyes",
    "cross-hatching", "mesh lines", "warped hands", "duplicate limbs",
    "text", "watermark", "logo", "cartoon", "anime", "plastic skin",
    "smooth airbrushed skin", "lens flare spam", "oversaturation",
]

# ---------------------------------------------------------------- validation

REQUIRED_FIELDS = ["shot_id", "lens_job", "camera_move", "subject_verb"]

_BANNED_RE = {
    tok: re.compile(r"(?<![a-z0-9_])" + re.escape(tok.lower()) + r"(?![a-z0-9_])")
    for tok in BANNED_TOKENS
}


def _normalize_single(value):
    """Accept a scalar or a 1-item list; anything else stays invalid."""
    if isinstance(value, list) and len(value) == 1:
        return value[0]
    return value


def normalize_shot(shot):
    """Return a copy with 1-item list moves/verbs unwrapped so compilers never
    call string methods on a list."""
    out = dict(shot)
    out["camera_move"] = _normalize_single(shot.get("camera_move"))
    out["subject_verb"] = _normalize_single(shot.get("subject_verb"))
    return out


def validate_shot(shot):
    """A shot must satisfy the schema before it can compile."""
    errs = []

    for f in REQUIRED_FIELDS:
        if not shot.get(f):
            errs.append(f"missing required field: {f}")

    if shot.get("lens_job") and shot["lens_job"] not in LENS_BY_JOB:
        errs.append(f"lens_job '{shot['lens_job']}' not in {sorted(LENS_BY_JOB)}")

    # one camera move, one subject verb — the two rules that keep clips clean
    for field in ("camera_move", "subject_verb"):
        val = _normalize_single(shot.get(field))
        if isinstance(val, list):
            errs.append(f"{len(val)} {field.replace('_', ' ')}s declared; exactly 1 allowed per clip")
        elif val is not None and not isinstance(val, str):
            errs.append(f"{field} must be a string, got {type(val).__name__}")

    moves = _normalize_single(shot.get("camera_move"))
    # 3-layer parallax on any moving shot — all three depth planes required
    if isinstance(moves, str) and moves not in (None, "", "locked"):
        p = shot.get("parallax")
        if not isinstance(p, dict):
            errs.append("moving shot has no parallax layers (foreground/midground/background)")
        else:
            missing = [k for k in ("foreground", "midground", "background") if not str(p.get(k) or "").strip()]
            if missing:
                errs.append(
                    "moving shot parallax is incomplete; missing: " + ", ".join(missing)
                )

    # gesture plate required for any shot containing the creature
    if shot.get("has_creature") and not shot.get("gesture_id"):
        errs.append("creature shot has no gesture_id (see Gesture Plate Protocol)")

    # chain depth
    if shot.get("chain_depth", 0) > 3:
        errs.append(f"chain_depth {shot['chain_depth']} exceeds 3; re-anchor to a canonical plate")

    # duration: 1-15s (the lane holds 15s; blocks may be one continuous take or 1-2 clean cuts)
    dur = shot.get("duration_s")
    if dur is not None and (not isinstance(dur, (int, float)) or dur < 1 or dur > 15):
        errs.append(f"duration_s {dur!r} outside 1-15s window (default 4s)")

    # banned tokens anywhere in free text (word boundaries: '8k' never matches '18k')
    blob = json.dumps(shot).lower()
    for tok, rx in _BANNED_RE.items():
        if rx.search(blob):
            errs.append(f"banned token present: '{tok}'")

    return errs


# ---------------------------------------------------------------- helpers

def _lens(shot):
    return LENS_BY_JOB.get(shot.get("lens_job", ""), "50mm")


def _parallax_clause(shot):
    p = shot.get("parallax") or {}
    parts = []
    if p.get("foreground"):
        parts.append(f"foreground {p['foreground']}")
    if p.get("midground"):
        parts.append(f"midground {p['midground']}")
    if p.get("background"):
        parts.append(f"background {p['background']}")
    return "; ".join(parts)


def _move_sentence(shot):
    """MiniMax H3 and Omni Flash both want camera as a sentence, not a tag."""
    m = shot.get("camera_move", "locked")
    if m == "locked":
        return "The camera remains completely static on a locked tripod with zero drift."
    speed = shot.get("camera_speed", "slow")
    return f"The camera executes a {speed}, steady {m.replace('_', ' ')} movement."


def _negatives(shot):
    extra = shot.get("negative_extra", [])
    return ", ".join(NEGATIVE_BASE + extra)


# ---------------------------------------------------------------- compilers

def compile_omni_flash(shot):
    """
    Omni Flash order: [Scope] + [Subject] + [Action] + [Setting] +
                      [Camera] + [Lighting] + [Audio]
    Native audio must be explicit or the model invents generic ambience.
    """
    subject = shot.get("subject_descriptor", "")
    action = shot.get("subject_verb", "")
    setting = shot.get("setting", "")
    camera = f"{_lens(shot)} framing. {_move_sentence(shot)}"
    parallax = _parallax_clause(shot)
    light = shot.get("lighting", "cold diffused overcast 5600K daylight")
    audio = shot.get("audio", "")

    # No fixed scope sentence ("single continuous shot, no scene cuts"): it forced
    # every clip into one static take and forbade the lane's 15s/multishot blocks.
    # No SENSOR_SUFFIX either: the same 24 words on every prompt made alike frames.
    parts = [subject, action, setting, camera]
    if parallax:
        parts.append(f"Spatial layers: {parallax}.")
    parts.append(f"Lighting: {light}.")
    if audio:
        parts.append(f"Audio: {audio}")

    prompt = " ".join(p for p in parts if p)

    return {
        "model": "omni_flash",
        "prompt": prompt,
        "negative": _negatives(shot),
        "config": {
            "aspect_ratio": shot.get("aspect_ratio", "16:9"),
            "duration_s": shot.get("duration_s", 4),
            "resolution": shot.get("resolution", "720p"),
            "seed": shot.get("seed"),
            "reference_images": shot.get("reference_images", [])[:6],
        },
        "speech": _speech_block(shot, quote_style="quoted"),
    }


def compile_veo31(shot):
    """
    Veo 3.1: when first_frame + last_frame are given, the prompt must describe
    ONLY the transition. Re-describing the frames causes crossfade fallback.
    """
    if shot.get("first_frame") and shot.get("last_frame"):
        body = (
            f"Continuous motion from the first frame to the last frame. "
            f"{shot.get('subject_verb','')}. {_move_sentence(shot)} "
            f"{shot.get('transition_note','')}".strip()
        )
        mode = "first_last_frame"
    else:
        body = " ".join(x for x in [
            shot.get("subject_descriptor", ""),
            shot.get("subject_verb", ""),
            shot.get("setting", ""),
            f"{_lens(shot)} framing.",
            _move_sentence(shot),
            _parallax_clause(shot),
            f"Lighting: {shot.get('lighting','cold diffused overcast 5600K daylight')}.",
        ] if x)
        mode = "image_to_video" if shot.get("first_frame") else "text_to_video"

    return {
        "model": "veo31",
        "mode": mode,
        "prompt": body,
        "negative": _negatives(shot),
        "config": {
            "aspect_ratio": shot.get("aspect_ratio", "16:9"),
            "duration_s": shot.get("duration_s", 4),
            "sampleCount": shot.get("sample_count", 2),
            "seed": shot.get("seed"),
            "first_frame": shot.get("first_frame"),
            "last_frame": shot.get("last_frame"),
            "ingredients": shot.get("reference_images", [])[:3],
        },
        "speech": _speech_block(shot, quote_style="quoted"),
    }


def compile_nanobanana3(shot):
    """
    Nano Banana 3: narrative brief + explicit layer decomposition + hex colors.
    Reference images must be assigned jobs by index.
    """
    layers = shot.get("nb3_layers") or {}
    layer_text = ""
    if layers:
        bits = []
        for key in ("background", "midground", "subject", "foreground", "typography"):
            if layers.get(key):
                bits.append(f"{key.capitalize()} layer: {layers[key]}.")
        layer_text = " ".join(bits)

    refs = shot.get("reference_images", [])
    ref_text = ""
    if refs:
        ref_text = " ".join(
            f"Reference image {i+1} supplies {r.get('role','style')}."
            for i, r in enumerate(refs[:14]) if isinstance(r, dict)
        ) or f"Use all {len(refs)} reference images for identity and style consistency."

    palette = shot.get("palette_hex", [])
    palette_text = (
        "Palette: " + ", ".join(palette) + "." if palette else ""
    )

    prompt = " ".join(x for x in [
        shot.get("purpose", ""),
        shot.get("subject_descriptor", ""),
        shot.get("subject_verb", ""),
        shot.get("setting", ""),
        f"{_lens(shot)} framing, {shot.get('camera_height','eye level')}.",
        layer_text,
        ref_text,
        f"Lighting: {shot.get('lighting','cold diffused overcast 5600K daylight')}.",
        palette_text,
    ] if x)

    return {
        "model": "nanobanana3",
        "prompt": prompt,
        "negative": _negatives(shot),
        "config": {
            "aspect_ratio": shot.get("aspect_ratio", "16:9"),
            "resolution": shot.get("resolution", "1K"),
            "thinking": shot.get("thinking", "default"),
            "reference_images": refs[:14],
            "seed": shot.get("seed"),
        },
        "post": {"decompose_layers": shot.get("decompose_layers", False)},
    }


def compile_minimax_h3(shot):
    """
    MiniMax H3 I2V: the image already carries subject/setting/composition.
    Spend the whole prompt on motion, environment reaction, camera, audio.
    Never re-describe the room.
    """
    parts = [
        shot.get("subject_verb", ""),
        shot.get("environment_reaction", ""),
        _move_sentence(shot),
        f"Lighting remains consistent: {shot.get('lighting','cold diffused overcast 5600K daylight')}.",
    ]
    audio = shot.get("audio", "")
    if audio:
        parts.append(f"Audio: {audio}")

    return {
        "model": "minimax_h3",
        "prompt": " ".join(p for p in parts if p),
        "negative": _negatives(shot),
        "config": {
            "aspect_ratio": shot.get("aspect_ratio", "16:9"),
            "duration_s": shot.get("duration_s", 4),
            "resolution": shot.get("resolution", "1080p"),
            "first_frame": shot.get("first_frame"),
            "seed": shot.get("seed"),
        },
        "speech": _speech_block(shot, quote_style="plain"),
    }


def _speech_block(shot, quote_style="quoted"):
    """
    Speech handling differs per model. Omni Flash and Veo want quotes;
    H3 wants plain declarative. Never meta-instruct timbre.
    """
    lines = shot.get("dialogue") or []
    if not lines:
        return None
    out = []
    for ln in lines:
        if not isinstance(ln, dict):
            text = str(ln).strip()
            speaker = ""
        else:
            speaker = str(ln.get("speaker", ""))
            text = str(ln.get("text", "")).strip()
        if not text:
            continue
        if quote_style == "quoted":
            prefix = f"{speaker} says clearly, " if speaker else ""
            out.append(f"{prefix}\"{text}\" with natural room reverb.")
        else:
            prefix = f"{speaker} says: " if speaker else ""
            out.append(f"{prefix}{text}")
    return " ".join(out) or None


COMPILERS = {
    "omni_flash": compile_omni_flash,
    "veo31": compile_veo31,
    "nanobanana3": compile_nanobanana3,
    "minimax_h3": compile_minimax_h3,
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("shot")
    ap.add_argument("--model", default="all",
                    choices=list(COMPILERS) + ["all"])
    ap.add_argument("--allow-invalid", action="store_true",
                    help="emit anyway despite schema violations (not recommended)")
    args = ap.parse_args()

    shot = json.loads(Path(args.shot).read_text(encoding="utf-8-sig"))
    errs = validate_shot(shot)

    if errs and not args.allow_invalid:
        print(json.dumps({
            "shot_id": shot.get("shot_id"),
            "compiled": False,
            "schema_errors": errs,
        }, indent=2))
        return 1

    shot = normalize_shot(shot)
    models = list(COMPILERS) if args.model == "all" else [args.model]
    out = {
        "shot_id": shot.get("shot_id"),
        "compiled": True,
        "schema_errors": errs,
        "payloads": {m: COMPILERS[m](shot) for m in models},
    }
    print(json.dumps(out, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
