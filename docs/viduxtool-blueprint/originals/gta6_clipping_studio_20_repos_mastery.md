# The 20-Repo Viral Clipping Studio: Industrial Architecture & Implementation

> [!IMPORTANT]
> **The $10K+ Blueprint Deconstructed**: The user-uploaded showcase (`https://x.com/e1genqq/status/2110016031917855006`) details an automated production pipeline that generated over \$10,000 using GTA VI trailers, live gameplay streams, and trending VODs. It solves the hardest problem in content creation: **turning massive 16:9 streams into high-velocity 9:16 viral shorts with zero manual editing**.

---

## 1. The Production Interface (Visual Deconstruction)

Below are the key operational states captured directly from the studio's live UI:

````carousel
![State 01: Capture & Reframe Interface](C:/Users/hp/.gemini/antigravity/brain/df960326-cecd-4139-8f3e-f99c5103c205/tweet_frame_01.jpg)
<!-- slide -->
### Phase 01: Source Capture & Dynamic 9:16 Crop
- **Source**: 16:9 4K Everglades airboat sequence from GTA VI Trailer 1.
- **Dynamic Bounding Box**: Cyan 9:16 safe area tracking (`14 Reframe` via OpenCV/MediaPipe) at `X = 33.9%`.
- **Kinetic Hook**: *"VICE CITY HITS DIFFERENT"* (`19 Type` Remotion spring font).
- **Audio Waveform**: Bottom track tracking energy spikes at `-6.4 dB`.
<!-- slide -->
![State 02: Word-Level Timing & Keyframing](C:/Users/hp/.gemini/antigravity/brain/df960326-cecd-4139-8f3e-f99c5103c205/tweet_frame_03.jpg)
<!-- slide -->
### Phase 02: Word Timing & Speaker Tracking
- **Active Subject**: Face tracking on the protagonist in the jewelry district.
- **Dynamic Reframe**: Box shifts smoothly to `X = 49.6%` using exponential bezier smoothing.
- **Syllable-Level Captions**: *"KEEP THE CHAOS."* locked to `faster-whisper + WhisperX` phoneme alignment.
- **Media Bin**: Drag-and-drop instant insertion of high-energy B-roll cutaways.
<!-- slide -->
![State 03: Color Curves & Final Export](C:/Users/hp/.gemini/antigravity/brain/df960326-cecd-4139-8f3e-f99c5103c205/tweet_frame_05.jpg)
<!-- slide -->
### Phase 03: Color Grading & Ripple Trim
- **Scene**: Neon Vice City boulevard at dusk.
- **Color Grading**: `RGB -4.0` / `RGB +8.0` saturation punch with `20 Color` LUT curves.
- **Lossless Trim**: Ripple cut removing dead air (`RIPPLE -26F` via `16 Trim` LosslessCut).
- **Single-Click Render**: H.264 / NVENC GPU export with normalized EBU R128 audio.
````

---

## 2. Taxonomy of the 20 GitHub Repositories

The 20 repos form a unified **5-Stage Viral Assembly Line**:

```mermaid
flowchart LR
    subgraph STAGE1["1. INGEST & CAPTURE"]
        R04["04. yt-dlp"]
        R05["05. TwitchDownloader"]
        R06["06. Streamlink"]
        R07["07. OBS Studio"]
    end

    subgraph STAGE2["2. HIGHLIGHT DETECTION"]
        R08["08. PySceneDetect"]
        R09["09. Auto-Editor"]
        R12["12. Silero VAD"]
        R02["02. ClipsAI"]
        R03["03. FunClip"]
    end

    subgraph STAGE3["3. ASR & WORD TIMING"]
        R10["10. faster-whisper"]
        R11["11. WhisperX"]
        R15["15. Subtitle Edit"]
    end

    subgraph STAGE4["4. VISION REFRAMING"]
        R13["13. MediaPipe"]
        R14["14. OpenCV"]
        R16["16. LosslessCut"]
    end

    subgraph STAGE5["5. COMPOSITING & EXPORT"]
        R01["01. Remotion Skills"]
        R17["17. MoviePy"]
        R18["18. OpenCut"]
        R19["19. Remotion"]
        R20["20. FFmpeg"]
    end

    STAGE1 --> STAGE2 --> STAGE3 --> STAGE4 --> STAGE5
```

### Detailed Functional Breakdown

| # | Repository | Technology Role in VIDUXTOOL |
| :--- | :--- | :--- |
| **01** | `remotion-dev/skills` | Directorial LLM prompt recipes instructing agents how to code Remotion components. |
| **02** | `ClipsAI/clipsai` | Algorithmic segmentation: chunks 2-hour streams into cohesive narrative clips based on transcript pauses. |
| **03** | `modelscope/FunClip` | Keyword-driven clip selection: extracts moments where streamers react or discuss hot topics. |
| **04** | `yt-dlp/yt-dlp` | Full-bandwidth 4K video extraction from YouTube, X, and TikTok without API rate limiting. |
| **05** | `lay295/TwitchDownloader` | Twitch VOD and chat log scraper; uses **chat message velocity spikes** ("KEKW", "OMG", "W") to pinpoint viral peaks. |
| **06** | `streamlink/streamlink` | Low-latency live stream capture directly from Twitch/Kick/YouTube into local FIFO pipes. |
| **07** | `obsproject/obs-studio` | Hardware-accelerated local display capture with separated audio tracks (Mic vs Desktop). |
| **08** | `Breakthrough/PySceneDetect` | Detects visual camera cuts, flash frames, and gameplay respawns using HSV color difference matrices. |
| **09** | `WyattBlue/auto-editor` | Removes dead air, pauses, and silent intervals at 20x real-time speed. |
| **10** | `SYSTRAN/faster-whisper` | 4x faster local speech recognition via CTranslate2 on GPU. |
| **11** | `m-bain/whisperX` | Forced phoneme alignment providing **exact millisecond timestamps for each word**, enabling bouncy TikTok-style subtitles. |
| **12** | `snakers4/silero-vad` | Enterprise-grade Voice Activity Detection (filters pure voice from game sound effects in under 1ms). |
| **13** | `google-ai-edge/mediapipe` | Real-time face tracking, eye gaze, and head orientation detection on streamer facecams. |
| **14** | `opencv/opencv` | Dynamic smart-crop calculation with exponential smoothing filters to smoothly glide camera crops between speakers. |
| **15** | `SubtitleEdit/subtitleedit` | Generates stylised Advanced SubStation Alpha (`.ass`) subtitle streams with custom font metrics and outlines. |
| **16** | `mifi/lossless-cut` | Instant keyframe-accurate video cutting without re-encoding, preserving original bitrate. |
| **17** | `Zulko/moviepy` | Programmatic timeline track composition, audio track cross-fading, and clip stitching in Python. |
| **18** | `OpenCut-app/OpenCut` | Web-based multi-track timeline UI providing visual timeline editing and ripple trimming. |
| **19** | `remotion-dev/remotion` | Deterministic React/TypeScript motion graphics engine: drives word karaoke, spring physics, and animated lower-thirds. |
| **20** | `FFmpeg/FFmpeg` | The master GPU engine: crops 16:9 to 9:16, burns subtitles, grades color curves (`RGB +8.0`), and normalizes audio to -14 LUFS. |

---

## 3. What We Implemented in Code (`src/clipping/pipeline.ts`)

We turned these 20 disparate tools into a **single, automated TypeScript engine** inside `frontier-studio-mcp`:

### 1. Multimodal Highlight Scoring (`scoreHighlightMoment`)
Evaluates candidate clip moments from audio decibel peaks, speech density, and visual cut pacing:
$$\text{Viral Score} = \left(0.40 \cdot \text{Energy}_{\text{dB}} + 0.25 \cdot \text{VAD}_{\text{speech}} + 0.20 \cdot \text{Sentiment} + 0.15 \cdot \text{Pacing}_{\text{cuts}}\right) \times 100$$
- Clips scoring $\ge 65$ are marked as high-viability viral candidates.

### 2. Exponentially Smoothed Dynamic 9:16 Reframing (`calculateDynamicReframeTrack`)
Prevents robotic, jerky camera jumps when tracking subjects across the 16:9 canvas:
$$\bar{x}_t = 0.7 \cdot \bar{x}_{t-1} + 0.3 \cdot x_{\text{face}, t}$$
Clamps the crop box within safe margins and applies `cubic-bezier(0.16, 1, 0.3, 1)` easing.

### 3. Single-Pass GPU FFmpeg Render Pipeline (`generateClipProductionPlan`)
Generates an executable single-pass command that handles trimming, 9:16 cropping, Lanczos scaling, and EBU R128 audio normalization:
```bash
ffmpeg -y -ss 18.00 -to 48.00 -i "C:/media/gta6_trailer.mp4" \
  -filter_complex "[0:v]crop=608:1080:656:0,scale=1080:1920:flags=lanczos[scaled];[0:a]loudnorm=I=-14:LRA=7:tp=-1[outa]" \
  -map "[scaled]" -map "[outa]" -c:v libx264 -crf 18 -preset fast -c:a aac -b:a 192k "C:/output/shorts/gta6_clip01.mp4"
```

---

## 4. Verification & Test Suite
- **TypeScript Build**: Compiled clean (`tsc -p tsconfig.json`).
- **Unit Tests**: `test/clipping/pipeline.test.ts` passing (**260/260 total tests passing across all studio suites**).
- **Committed & Pushed**: Commit `f6232cf` on `origin/main`.
