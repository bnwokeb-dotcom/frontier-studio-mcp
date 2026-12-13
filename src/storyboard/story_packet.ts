// src/storyboard/story_packet.ts — Highest-story-mode storyboard packet.
// Story first: no dramatic question, no packet. Every panel carries its
// beat function, blocking (locked geo), camera rationale, motion map
// scaled to the shot duration, and first/last frame prompts compiled
// through the Task 8 render compiler with verbatim descriptors.
// Reference legality is enforced by buildReferenceSet (Omni rules).
import { errValidation } from '../errors.js';
import { compileRenderPrompt } from '../prompt/render_compile.js';
import { buildReferenceSet, type RefImage } from '../lanes/reference_set.js';
import type { CameraBlock, CinematicsBlock } from '../store/shot.js';

export interface StoryPacketShot {
  id: string;
  sequence: string;
  action: string;
  geoBlock: string;
  refs: RefImage[];
  camera: CameraBlock;
  cinematics?: CinematicsBlock;
  dialogue?: Array<{ voiceRef?: string; line: string; tactic?: string; subtext?: string }>;
  durationS: number;
}

export interface MotionSegment {
  phase: 'ESTABLISH' | 'ACTION' | 'CONSEQUENCE';
  startS: number;
  endS: number;
  text: string;
}

export interface StoryPanel {
  shotId: string;
  beatFunction: string;
  startS: number;
  durationS: number;
  blocking: string;
  cameraLine: string;
  lightingLine: string;
  dialogueTactics: string[];
  panelPrompt: string;
  firstFramePrompt: string;
  lastFramePrompt: string;
  motionMap: MotionSegment[];
  refs: RefImage[];
}

export interface StoryPacket {
  sequence: string;
  dramaticQuestion: string;
  totalDurationS: number;
  keyShotId: string;
  lookLine: string;
  pacingLine: string;
  panels: StoryPanel[];
}

export interface StoryPacketOptions {
  sequence: string;
  dramaticQuestion: string;
  descriptors?: Record<string, string>;
  beats?: Record<string, string>;
}

const TURN_TACTIC_RE = /remind|knife|stake|confess|name him|own law/i;

function defaultBeat(index: number, count: number, shot: StoryPacketShot): string {
  if (index === 0) return 'open — impossible image / concealment';
  if (index === count - 1) return 'button — residue the next scene inherits';
  if (shot.camera.framing === 'extreme_close_up' || shot.camera.lens === '85mm') return 'pressure detail — the cut tightens';
  const hasDialogue = (shot.dialogue ?? []).length > 0;
  return hasDialogue ? 'escalate — negotiation turn' : 'escalate — wordless pressure';
}

function keyShotScore(shot: StoryPacketShot, index: number, count: number): number {
  let score = 0;
  if (shot.camera.framing === 'extreme_close_up') score += 2;
  for (const d of shot.dialogue ?? []) {
    if (d.tactic && TURN_TACTIC_RE.test(d.tactic)) score += 3;
  }
  if (index === count - 1) score += 1;
  return score;
}

export function buildStoryPacket(shots: StoryPacketShot[], opts: StoryPacketOptions): StoryPacket {
  if (!opts.dramaticQuestion?.trim()) {
    throw errValidation(
      'storyboard packet requires a dramatic question',
      'state the question this sequence turns on ("Will X betray Y before Z?") — no question, no packet',
    );
  }
  const inSeq = shots.filter((s) => s.sequence === opts.sequence).sort((a, b) => a.id.localeCompare(b.id));
  if (inSeq.length === 0) {
    throw errValidation(`sequence "${opts.sequence}" has no shots`, 'create shots for this sequence before storyboarding it');
  }

  let cursor = 0;
  const panels: StoryPanel[] = inSeq.map((shot, i) => {
    buildReferenceSet(shot.refs); // legality law: throws on >6 / >3 per character / >2 characters
    const descriptors = shot.refs
      .map((r) => opts.descriptors?.[r.assetId])
      .filter((d): d is string => Boolean(d?.trim()));
    const dialogue = (shot.dialogue ?? []).map((d) => ({ speakerName: d.voiceRef ?? 'speaker', line: d.line }));
    const compiled = compileRenderPrompt({
      action: shot.action, camera: shot.camera, cinematics: shot.cinematics,
      geoBlock: shot.geoBlock, descriptors, dialogue, mode: 'refs',
    });
    const firstFramePrompt = compiled.prompt;
    const lastFramePrompt = `${compiled.prompt}\nFinal frame: motion settled — ${shot.action} (ending state held in the same composition, light direction unchanged).`;
    const d = shot.durationS;
    const motionMap: MotionSegment[] = [
      { phase: 'ESTABLISH', startS: 0, endS: Number((d * 0.3).toFixed(2)), text: `Blocking holds: ${shot.geoBlock.split(';')[0]}. Camera ${shot.camera.move}.` },
      { phase: 'ACTION', startS: Number((d * 0.3).toFixed(2)), endS: Number((d * 0.7).toFixed(2)), text: shot.action },
      { phase: 'CONSEQUENCE', startS: Number((d * 0.7).toFixed(2)), endS: Number(d.toFixed(2)), text: `Settle into the final frame: ${shot.camera.reason}.` },
    ];
    const panel: StoryPanel = {
      shotId: shot.id,
      beatFunction: opts.beats?.[shot.id] ?? defaultBeat(i, inSeq.length, shot),
      startS: Number(cursor.toFixed(2)),
      durationS: shot.durationS,
      blocking: shot.geoBlock,
      cameraLine: `${shot.camera.lens} ${shot.camera.framing ? `(${shot.camera.framing.replace(/_/g, ' ')}) ` : ''}${shot.camera.rig ? `[${shot.camera.rig}] ` : ''}${shot.camera.move} — ${shot.camera.reason}`,
      lightingLine: shot.cinematics
        ? `${shot.cinematics.lightingSetup?.replace(/_/g, ' ') ?? 'motivated'} · ${shot.cinematics.colorTemp?.replace(/_/g, ' ') ?? ''} · ${shot.cinematics.filmStock?.replace(/_/g, ' ') ?? ''}`.trim()
        : 'motivated practical light',
      dialogueTactics: (shot.dialogue ?? []).map((x) => x.tactic ?? '(untagged)'),
      panelPrompt: firstFramePrompt,
      firstFramePrompt,
      lastFramePrompt,
      motionMap,
      refs: shot.refs,
    };
    cursor += shot.durationS;
    return panel;
  });

  let keyShotId = inSeq[0].id; let best = -1;
  inSeq.forEach((s, i) => { const sc = keyShotScore(s, i, inSeq.length); if (sc >= best) { best = sc; keyShotId = s.id; } });

  const firstCine = inSeq.find((s) => s.cinematics)?.cinematics;
  const lookLine = firstCine
    ? `${firstCine.lightingSetup?.replace(/_/g, ' ') ?? 'motivated light'} · ${firstCine.colorTemp?.replace(/_/g, ' ') ?? ''} · ${firstCine.filmStock?.replace(/_/g, ' ') ?? ''}`.trim()
    : 'motivated practical light';

  return {
    sequence: opts.sequence,
    dramaticQuestion: opts.dramaticQuestion.trim(),
    totalDurationS: Number(cursor.toFixed(2)),
    keyShotId,
    lookLine,
    pacingLine: `${inSeq.length} shots / ${cursor.toFixed(1)}s — ${inSeq.length >= 6 ? 'measured escalation toward the key shot' : 'compressed proof rhythm; expand coverage at feature scale'}`,
    panels,
  };
}

export function renderStoryPacketMarkdown(packet: StoryPacket): string {
  const lines: string[] = [
    `SCENE: ${packet.sequence} — "${packet.dramaticQuestion}"`,
    `TOTAL: ${packet.totalDurationS}s across ${packet.panels.length} shots`,
    '',
  ];
  packet.panels.forEach((p, i) => {
    lines.push(`${i + 1}. [${p.shotId} · ${p.startS}s · ${p.durationS}s] ${p.beatFunction}`);
    lines.push(`   BLOCKING: ${p.blocking}`);
    lines.push(`   CAMERA: ${p.cameraLine}`);
    lines.push(`   LIGHT: ${p.lightingLine}`);
    if (p.dialogueTactics.length) lines.push(`   TACTICS: ${p.dialogueTactics.join(' · ')}`);
    lines.push(`   MOTION: ${p.motionMap.map((m) => `${m.phase} ${m.startS}-${m.endS}s`).join(' | ')}`);
    lines.push('');
  });
  const key = packet.panels.find((p) => p.shotId === packet.keyShotId);
  lines.push(`KEY SHOT: ${packet.keyShotId} — ${key?.beatFunction ?? ''}`);
  lines.push(`LOOK: ${packet.lookLine}`);
  lines.push(`PACING: ${packet.pacingLine}`);
  return lines.join('\n') + '\n';
}
