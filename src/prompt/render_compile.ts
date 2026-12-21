// src/prompt/render_compile.ts — Omni/Veo anatomy prompt compiler (Task 8).
// Pure composition, no I/O. Compiles a stored shot + verbatim descriptors
// into the Google video prompt anatomy (subject → action → scene → camera
// → style → audio) per the official prompt guide. The H3 lane keeps its
// byte-pinned composeH3Prompt untouched; this compiler serves Omni/Veo
// lanes and prompt-only fallbacks.
import { errValidation } from '../errors.js';
import type { CameraBlock, CinematicsBlock } from '../store/shot.js';
import { sanitizeVideoDialogue } from '../tools/h3prompt.js';
import { movementPhrase, type CameraMovement } from './camera_vocabulary.js';

export type RenderMode = 't2v' | 'i2v' | 'refs';

export interface RenderDialogueLine {
  speakerName: string;
  line: string;
}

export interface RenderCompileParts {
  action: string;
  camera: CameraBlock;
  cinematics?: CinematicsBlock;
  geoBlock?: string;
  /** Verbatim character descriptor blocks — injected unchanged (law). */
  descriptors?: string[];
  dialogue?: RenderDialogueLine[];
  sfx?: string;
  mode: RenderMode;
  /** I2V only: motion direction. String (free text) or structured channels
   *  per the official guide: camera motion / subject animation /
   *  environmental animation, emitted as separate labeled lines. */
  motion?: string | { camera?: string; subject?: string; environment?: string };
}

export interface RenderCompileResult {
  prompt: string;
  negativePrompt: string;
  warnings: string[];
}

const PROMPT_CAP = 8000;

// Banned slop tokens (spec §16.2): scrubbed from free action/motion text
// with a warning. Descriptors are verbatim law and are never scrubbed.
const BANNED_TOKENS = ['8k', 'masterpiece', 'unreal engine', 'glowing runes', 'hyperrealistic', 'trending on artstation'];

const NEGATIVE_PROMPT = 'morphing, identity drift, extra subjects, watermark, text overlay, cross-hatching, mesh lines';

function scrubBanned(text: string, warnings: string[], where: string): string {
  let out = text;
  const hit: string[] = [];
  for (const tok of BANNED_TOKENS) {
    const re = new RegExp(tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    if (re.test(out)) { hit.push(tok); out = out.replace(re, ''); }
  }
  if (hit.length > 0) {
    warnings.push(`scrubbed banned token(s) from ${where}: ${hit.join(', ')}`);
    out = out.replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim();
  }
  return out;
}

const human = (s: string) => s.replace(/_/g, ' ');

export function compileRenderPrompt(parts: RenderCompileParts): RenderCompileResult {
  const warnings: string[] = [];
  const lines: string[] = [];

  if (parts.mode === 'i2v') {
    const m = parts.motion;
    const hasMotion = typeof m === 'string' ? m.trim().length > 0 : m && (m.camera?.trim() || m.subject?.trim() || m.environment?.trim());
    if (!hasMotion) {
      throw errValidation('i2v mode requires motion text', 'describe camera movement, subject animation, and environmental changes only — the source frame already carries subject, scene, and light');
    }
    // Motion-only law: the locked first frame IS the subject/scene/style.
    lines.push('Animate the reference frame; the subject carries the scene — move only what follows.');
    if (typeof m === 'string') {
      lines.push(`Motion: ${scrubBanned(m, warnings, 'motion text')}`);
    } else if (m) {
      if (m.camera?.trim()) lines.push(`Camera motion: ${scrubBanned(m.camera, warnings, 'camera motion')}`);
      if (m.subject?.trim()) lines.push(`Subject animation: ${scrubBanned(m.subject, warnings, 'subject animation')}`);
      if (m.environment?.trim()) lines.push(`Environmental animation: ${scrubBanned(m.environment, warnings, 'environmental animation')}`);
    }
  } else {
    if (parts.descriptors && parts.descriptors.length > 0) {
      lines.push(`Subject: ${parts.descriptors.join(' ')}`);
    }
    lines.push(`Action: ${scrubBanned(parts.action, warnings, 'action text')}`);
  }

  if (parts.geoBlock) {
    lines.push(`Setting (spatial map, locked across every shot of this scene): ${parts.geoBlock}`);
  }

  const c = parts.camera;
  const framing = c.framing ? ` (${human(c.framing)})` : '';
  const rig = c.rig ? ` [${c.rig}] ` : '';
  const dof = c.depthOfField ? `, ${human(c.depthOfField)} depth of field` : '';
  lines.push(`Camera: ${c.lens}${framing} — the camera ${rig}${c.move}${dof}. ${c.reason}`);
  if (c.movement) {
    const dir = c.screenDirection ? `; screen direction ${human(c.screenDirection)}` : '';
    lines.push(`Camera movement: ${movementPhrase(c.movement as CameraMovement)}${dir}.`);
  } else if (c.screenDirection) {
    lines.push(`Screen direction: ${human(c.screenDirection)}.`);
  }

  if (parts.cinematics) {
    const cn = parts.cinematics;
    const details: string[] = [];
    if (cn.filmStock) details.push(`stock ${human(cn.filmStock)}`);
    if (cn.lensGlass) details.push(`optics ${human(cn.lensGlass)}`);
    if (cn.lightingSetup) details.push(`lighting ${human(cn.lightingSetup)}`);
    if (cn.colorTemp) details.push(`color temperature ${human(cn.colorTemp)}`);
    if (cn.atmosphere) details.push(`atmosphere ${human(cn.atmosphere)}`);
    if (details.length > 0) lines.push(`Visual style: cinematic realism, ${details.join(', ')}.`);
  }

  for (const d of parts.dialogue ?? []) {
    const clean = sanitizeVideoDialogue(d.line);
    if (clean) lines.push(`${d.speakerName} says: ${clean}`);
  }
  lines.push(parts.sfx ? `Soundscape: room tone; ${parts.sfx}.` : 'Soundscape: room tone.');

  const prompt = lines.join('\n');
  if (prompt.length > PROMPT_CAP) {
    throw errValidation(
      `prompt is ${prompt.length} chars (cap ${PROMPT_CAP})`,
      'shorten the action text — descriptors are verbatim law and never trimmed',
    );
  }
  return { prompt, negativePrompt: NEGATIVE_PROMPT, warnings };
}
