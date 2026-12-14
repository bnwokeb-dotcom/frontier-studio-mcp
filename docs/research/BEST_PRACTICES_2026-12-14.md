# Best Practices — Locked Stack (NB3 + Omni 720p + Voice Samples)

Researched 2026-12-14 from official Google docs (video best-practice
guide, video prompt guide, image-generation guide, speech-generation
guide, voice-replication doc). Operator-locked stack only:
Nano Banana 3 images, Gemini Omni Flash 1.2 at 720p, Gemini TTS voices.

## Video (Omni/Veo best-practice guide)

Verified rules, and our status:

1. **Single scene per clip** — one focused moment; chaining events in
   one prompt muddles output. OURS: shot law (one action per shot). ✓
2. **No quotation marks around speech** — colon form (`says: line`);
   quotes risk rendered text. OURS: compiler emits colon form. ✓
3. **Verbatim character description every scene + same seed** —
   guide's consistency core: name + voice style + unchangeable features
   pasted unchanged; same seed parameter across a character's scenes.
   OURS: descriptors verbatim ✓; seed was MISSING in Omni submit →
   FIXED (per-sequence FNV seed wired in render path).
4. **I2V: prompt motion only, general terms, three motion channels**
   (camera motion / subject animation / environmental animation as
   separate directions). OURS: motion-only ✓; channels were unstructured
   → FIXED (structured motion object emits labeled lines).
5. **High-quality source image = first frame of the film.** OURS:
   staged frames + content-QC gate. ✓ (shot01 v2 proof)
6. **Gemini as expert prompter before, second pair of eyes after** —
   refine idea→prompt with the model; evaluate output against brand
   guidelines and flag for human review. OURS: NOT YET (Task 10 vision
   critic is the after-half; prompter step queued).
7. **Anatomy:** subject → action (base + emotional + subtle) → scene →
   camera angle → camera movement → lens/optics → lighting/tone/style/
   ambiance → temporal pacing → audio in *separate sentences* →
   negative prompt as bare nouns (never "no/don't"). OURS: compiler
   follows this order. ✓

## Images (Nano Banana guide)

1. **Model split:** NB3 = latest workhorse (alpha, layers, segmentation,
   depth/normals, mask edits, 8K, thinking levels, search grounding);
   NB Pro = premium reasoning/text/4K. OURS: GeminiLane uses older model
   ids — NB3 params (background/thinking/response_format) NOT YET wired.
2. **Up to 14 reference images; multi-turn editing is the recommended
   iteration mode** (`previous_interaction_id` chains). OURS: GeminiLane
   already multi-turn via interaction ids. ✓
3. **Alpha discipline:** never write "checkerboard/white background/black
   background" in transparent-asset prompts (fringing); describe only
   the subject + `background:"transparent"` config. Threshold alpha <16
   as empty. GAP: not yet in our prompt hygiene for cutouts.
4. **Layer decomposition** for staging: background plate + exact-position
   subject layers in one request (thinking high, 300s timeout) — precise
   registered composites instead of hopeful blends. QUEUED for staging v2.
5. **Direct upsampling task** (2K/4K/8K, composition preserved) — use for
   hero stills instead of paying 8K generation on every candidate.
6. All NB output carries a **SynthID watermark** — provenance is built-in;
   disclose AI generation on publish per platform policy.

## Voice (Gemini 3.8 TTS guide + replication doc)

1. **Text is verbatim transcript only.** Sustained delivery goes in
   `speech_metadata.style` per turn; momentary events are inline angle
   tags (`<short pause>`, `<sigh>`, `<breath>` — English tags even for
   non-English lines). Directions typed into text get *spoken*.
2. **Design the persona once (Voice design / replication), then carry the
   `voice_...` ID with minimal style strings.** Long "Audio Profile"
   theorizing per request is the #1 drift cause. OURS: legacy Cloud TTS
   lane (v1 endpoint, stock names) — GAP: Gemini 3.8 lane unbuilt.
3. **Never meta-instruct** ("maintain identical timbre") — extra text
   increases drift; anchor on the voice reference and let it vary.
4. **Replication requirements:** 60s clean reference + verbatim-consent
   recording, both 24kHz mono 16-bit WAV, same mic/room; transcript of
   consent verified server-side. Stored voices: 1-year rolling TTL
   (use renews), 200/project. Stateless keys: 7 days.
5. **Multi-speaker:** one request supports ≤2 speakers with *prebuilt*
   voices only; custom voices = synthesize per turn, concat PCM.
6. **Backchannels:** `|reaction|` segments inside a turn create overlap
   without extra turns — notation available for our dialogue drafts.
7. **Emphasis:** CAPS words + punctuation for stress; ellipses/dashes
   for hesitation; split turns when emotion shifts mid-line.
8. Output: unary = WAV 24kHz mono (resample to our 48kHz chain);
   streaming = raw PCM chunks.

## Gap table (researched best practice vs shipped code)

| Practice | Status |
|---|---|
| Single-scene shots, colon speech, anatomy order | ✓ shipped (compiler) |
| Verbatim descriptors + same seed | ✓ fixed this round (seed wired) |
| I2V motion-only + 3 channels | ✓ fixed this round |
| Staged first frames + content QC | ✓ shipped |
| Gemini-as-prompter + critic steps | ✗ Task 10 (queued) |
| NB3 params (alpha/layers/thinking/upscale) | ✗ lane upgrade queued |
| Gemini 3.8 TTS lane (design/replication IDs, per-turn style) | ✗ lane unbuilt — biggest remaining gap |
| Backchannel notation in dialogue drafts | ✗ notation queued with TTS lane |
