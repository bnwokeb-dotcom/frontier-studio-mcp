# Capable Frontier Studio Production Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify the complete, capable Hollywood-grade AI film production tool for Codex and remote LLM agents, integrating authentic Google Flow AI (Nano Banana 2.5) 4K turnarounds, Google AI Studio 48kHz voice synthesis, Vultr MiniMax H3 GPU video generation, and DaVinci Resolve FCPXML editorial assembly with zero fake mockups or toy placeholders.

**Architecture:** Connects an authentic user-session Chrome Extension (`frontier-flow-bridge`) and direct asset import protocol to `frontier-studio-mcp`, powering a 7-tier cinematic engine: script supervisor with 180° axis preservation, 4K headless turnaround staging, physical camera kinematics, Google AI Studio speech synthesis, Vultr MiniMax H3 GPU rendering with first-frame I2V identity anchoring, and Apple FCPXML 1.10 export for DaVinci Resolve Studio.

**Tech Stack:** TypeScript, Node.js (v20+), Model Context Protocol (MCP) SDK, Manifest V3 Chrome Extension, Express / SSE Transport, Vitest, FFmpeg 6.1.1, Vultr Serverless Inference API, Apple FCPXML 1.10.

**Spec:** `docs/TOPNOTCH_PRODUCTION_BLUEPRINT.md` and `docs/HOLLYWOOD_SHOWRUNNER_SKILL.md`

## Global Constraints

- **Zero Fake Mockups or Placeholders:** Never generate black PIL fallback canvases, sine-wave beeps, or cosmetic HTML `alert()` dashboards. Every tool must deliver real production assets or fail loudly with structured remediation.
- **No Paid Google Cloud APIs for Images/Audio:** Strictly leverage the user's active **Google AI Pro** web session on `flow.google` and `aistudio.google.com`.
- **4K Master Quality Standard:** Master turnaround sheets must be true 3840×2160 UHD (1,280 horizontal pixels per pose), never squashed 16:9 640px single prompts.
- **Double-Entry Financial Integrity:** Pre-flight budget check $\rightarrow$ reserve estimate at submit $\rightarrow$ reconcile actual cost at download $\rightarrow$ refund on failure.
- **Hollywood Showrunner Doctrine:** Strict 180° line preservation, Panavision 2.39:1 anamorphic scope, physical camera rig kinematics, and Raymond Reddington weaponized subtext.
- **Zero Regression Invariant:** All 268 existing Vitest unit tests across 29 test files MUST remain passing at all times.

---

### Task 1: Google Flow & AI Studio Web Bridge (`frontier-flow-bridge` Chrome Extension)

**Files:**
- Create: `extension/manifest.json`
- Create: `extension/background.js`
- Create: `extension/content_flow.js`
- Create: `extension/content_aistudio.js`
- Create: `src/bridge/web_bridge_server.ts`
- Test: `test/bridge/web_bridge.test.ts`

**Interfaces:**
- Consumes: Local HTTP/WebSocket connection on `localhost:8081` between `frontier-studio-mcp` and the user's logged-in Chrome browser.
- Produces: Direct transfer of raw 4K PNG character turnarounds (`sheet.png`), 2.39:1 environment plates (`plate.png`), and 48kHz WAV vocal stems (`<shot>_voice.wav`) into the studio's asset directories without bot-detection bans or API billing.

- [ ] **Step 1: Write failing test in `test/bridge/web_bridge.test.ts`**

```typescript
import { describe, it, expect, afterEach } from 'vitest';
import { WebBridgeServer } from '../../src/bridge/web_bridge_server.js';

describe('WebBridgeServer', () => {
  let bridge: WebBridgeServer;

  afterEach(async () => {
    if (bridge) await bridge.stop();
  });

  it('initializes on custom port and validates incoming asset payloads', async () => {
    bridge = new WebBridgeServer({ port: 8089 });
    await bridge.start();
    expect(bridge.isRunning()).toBe(true);

    const status = await bridge.getStatus();
    expect(status.connectedClients).toBe(0);
    expect(status.pendingTasks).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node node_modules/vitest/vitest.mjs run test/bridge/web_bridge.test.ts`
Expected: FAIL with `WebBridgeServer` module not found.

- [ ] **Step 3: Implement `src/bridge/web_bridge_server.ts` and Manifest V3 Extension files**

Implement the local bridge server in `src/bridge/web_bridge_server.ts` with routes:
- `GET /bridge/status`: checks if the Chrome extension is connected.
- `POST /bridge/dispatch`: queues a generation task for `flow.google` or `aistudio.google.com`.
- `POST /bridge/upload`: receives the base64-encoded PNG/WAV blob from the extension and saves it directly to the designated asset path.

Author `extension/manifest.json` (Manifest V3) with permissions for `flow.google` and `aistudio.google.com`, `extension/content_flow.js` for prompt injection and canvas extraction, and `extension/content_aistudio.js` for voice synthesis capture.

- [ ] **Step 4: Run test to verify it passes**

Run: `node node_modules/vitest/vitest.mjs run test/bridge/web_bridge.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/ src/bridge/ test/bridge/
git commit -m "feat(bridge): implement frontier-flow-bridge extension and local bridge server"
```

---

### Task 2: Explicit Directing & Manual Prompt Formulation Tools

**Files:**
- Create: `src/tools/flow_prompts.ts`
- Modify: `src/server.ts:1-48`
- Test: `test/tools/flow_prompts.test.ts`

**Interfaces:**
- Consumes: Registered character dossiers (`descriptor.md`, `voice.md`) and location records (`geo_block.md`, `light_statement`).
- Produces: MCP tools `flow_prompt_sheet`, `flow_prompt_plate`, and `studio_prompt_dialogue` providing locked, copy-paste ready formulas for manual execution whenever the user chooses not to use the extension.

- [ ] **Step 1: Write failing test in `test/tools/flow_prompts.test.ts`**

```typescript
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initStudio } from '../../src/store/studio.js';
import { assetRegister } from '../../src/store/asset.js';
import { buildFlowPromptSheet, buildFlowPromptPlate, buildStudioPromptDialogue } from '../../src/tools/flow_prompts.js';

describe('Flow & Studio Prompt Formulation Tools', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'flow-prompts-'));
    await initStudio(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('formulates locked 3-panel headless turnaround prompt for character', async () => {
    await assetRegister(root, {
      filmId: 'film_test',
      kind: 'characters',
      id: 'char_corvus',
      descriptor: 'Weathered foundry master in scorched boiled leather apron and heavy brass goggles.',
    });

    const prompt = await buildFlowPromptSheet(root, 'film_test', 'char_corvus');
    expect(prompt).toContain('Three-panel character turnaround sheet');
    expect(prompt).toContain('front view on left');
    expect(prompt).toContain('headless full-body');
    expect(prompt).toContain('Weathered foundry master');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node node_modules/vitest/vitest.mjs run test/tools/flow_prompts.test.ts`
Expected: FAIL with functions not defined.

- [ ] **Step 3: Implement `src/tools/flow_prompts.ts` and register in `src/server.ts`**

Implement:
1. `buildFlowPromptSheet(studioRoot, filmId, characterId)`: Returns the strict 3-panel headless turnaround prompt + negative prompts.
2. `buildFlowPromptPlate(studioRoot, filmId, locationId)`: Returns the Panavision 2.39:1 anamorphic plate prompt with motivated lighting ratio and color temperature.
3. `buildStudioPromptDialogue(dialogueLine, voicePersona)`: Returns the phonetic acting line with pause tags (`[pause: 800ms]`, `[breath]`) and persona instructions.
4. Register tools `flow_prompt_sheet`, `flow_prompt_plate`, `studio_prompt_dialogue` in `src/server.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node node_modules/vitest/vitest.mjs run test/tools/flow_prompts.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/tools/flow_prompts.ts src/server.ts test/tools/flow_prompts.test.ts
git commit -m "feat(prompts): add flow and studio prompt formulation tools"
```

---

### Task 3: Vultr MiniMax H3 GPU Lane Verification & Live Pricing Tier Alignment

**Files:**
- Modify: `src/lanes/vultr.ts`
- Modify: `src/tools/video.ts`
- Test: `test/lanes/vultr.test.ts`
- Test: `test/tools/video.test.ts`

**Interfaces:**
- Consumes: Vultr Serverless Inference API catalog (`GET /v1/videos/models`).
- Produces: Strict pricing tier enforcement:
  - Standard 768p: $0.09 / second ($0.54 for 6s take, $1.35 for 15s take).
  - 4K Anamorphic: $0.18 / second ($1.08 for 6s take, $2.70 for 15s take).
- First-frame Image-to-Video (I2V) anchoring with `{ frame_type: 'first_frame', type: 'first_frame' }` and base64 data URI.

- [ ] **Step 1: Write failing test in `test/lanes/vultr.test.ts` for live pricing rates**

Verify that `VultrLane.price()` accurately reflects the verified rates ($0.09/s standard, $0.18/s 4K anamorphic) rather than outdated hardcoded estimates.

- [ ] **Step 2: Run test to verify it fails**

Run: `node node_modules/vitest/vitest.mjs run test/lanes/vultr.test.ts`
Expected: FAIL if rates do not match verified pricing.

- [ ] **Step 3: Update `src/lanes/vultr.ts` and `src/tools/video.ts`**

Update the pricing table and reservation calculations to:
- `standard` (1344×768): $0.09 / sec.
- `4K` (4608×2016 in 21:9 anamorphic scope): $0.18 / sec.
- Ensure duration accepts up to 15-second takes for credit efficiency.
- Ensure `frame_type: 'first_frame'` and `type: 'first_frame'` are cleanly dispatched with base64 data URI.

- [ ] **Step 4: Run test to verify it passes**

Run: `node node_modules/vitest/vitest.mjs run test/lanes/vultr.test.ts test/tools/video.test.ts`
Expected: PASS (all tests pass).

- [ ] **Step 5: Commit**

```bash
git add src/lanes/vultr.ts src/tools/video.ts test/lanes/vultr.test.ts test/tools/video.test.ts
git commit -m "feat(vultr): align pricing tiers to verified live rates ($0.09/s and $0.18/s 4K)"
```

---

### Task 4: Post-Production Cutting Room Hardening (DaVinci Resolve FCPXML & FFmpeg Assembly)

**Files:**
- Modify: `src/tools/editor.ts`
- Test: `test/tools/editor.test.ts`

**Interfaces:**
- Consumes: Film shots in sequence, rendered MP4 video takes, 48kHz WAV dialogue stems, and room-tone soundbeds.
- Produces:
  1. `timelines/<film_id>_timeline.fcpxml`: Apple FCPXML 1.10 file importing into DaVinci Resolve Studio with Video Track 1 (takes), Audio Track 1 (dialogue stems), Audio Track 2 (soundbeds), and accurate 24fps timecodes.
  2. `renders/rough_cut.mp4`: Automated FFmpeg concatenation with J/L-cuts, 0.3s audio crossfades, and EBU R128 loudness normalization.

- [ ] **Step 1: Write test in `test/tools/editor.test.ts` for multi-track FCPXML 1.10 generation**

Verify that `film_export_xml` writes valid FCPXML 1.10 containing both video and dual audio tracks with proper XML element nesting and timecode formats (`s/24s`).

- [ ] **Step 2: Run test to verify it passes/fails**

Run: `node node_modules/vitest/vitest.mjs run test/tools/editor.test.ts`

- [ ] **Step 3: Harden `film_export_xml` and `film_assemble` in `src/tools/editor.ts`**

Ensure that:
- Every clip asset has an absolute file URI pointing to `file://...` so DaVinci Resolve locates media instantly without "Missing Media" warnings.
- FFmpeg concat script includes audio fade filters (`afade=t=in:d=0.3`, `afade=t=out:d=0.3`) for professional J/L cut audio smoothing.

- [ ] **Step 4: Run test to verify it passes**

Run: `node node_modules/vitest/vitest.mjs run test/tools/editor.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/tools/editor.ts test/tools/editor.test.ts
git commit -m "feat(editor): harden multi-track DaVinci FCPXML 1.10 and FFmpeg rough-cut assembly"
```

---

### Task 5: Remote Codex MCP Configuration & End-to-End Production Verification

**Files:**
- Create: `docs/CODEX_DIRECTING_GUIDE.md`
- Create: `test/e2e/codex_pipeline.test.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: MCP Client (Codex / Claude) connecting to `http://159.203.139.253:8080/sse`.
- Produces: Step-by-step verified execution run creating a project, registering assets, formulating prompts, rendering on Vultr GPU, and exporting DaVinci Resolve timeline.

- [ ] **Step 1: Write E2E test in `test/e2e/codex_pipeline.test.ts`**

Simulate a full agent run through all 7 tiers:
1. `film_create`
2. `asset_register` (character Corvus + location Vulcan Foundry)
3. `sequence_lock_geo`
4. `shot_create` (optics, 180° line, rig)
5. `flow_prompt_sheet` & `flow_prompt_plate`
6. `render_shot`
7. `film_export_xml`

- [ ] **Step 2: Run test to verify it passes**

Run: `node node_modules/vitest/vitest.mjs run test/e2e/codex_pipeline.test.ts`
Expected: PASS.

- [ ] **Step 3: Author `docs/CODEX_DIRECTING_GUIDE.md`**

Provide the exact configuration block for Codex (`codex config.json` or `mcp_settings.json`):
```json
{
  "mcpServers": {
    "frontier-studio": {
      "url": "http://159.203.139.253:8080/sse"
    }
  }
}
```
Include complete instructions on directing sequences, managing 4K turnaround plates, audio recording, and importing the exported FCPXML into DaVinci Resolve.

- [ ] **Step 4: Run full test suite across the entire project**

Run: `node node_modules/vitest/vitest.mjs run`
Expected: 100% PASS across all test files.

- [ ] **Step 5: Push to GitHub & deploy on VPS `159.203.139.253`**

```bash
git push origin main
ssh -n root@159.203.139.253 "cd /opt/frontier-studio-mcp && git pull && npm run build && systemctl restart frontier-studio"
```

---
