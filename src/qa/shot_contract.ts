// src/qa/shot_contract.ts — Shot-contract linter (deterministic, no model calls).
//
// Runs BEFORE any image/video generation: it rejects contracts that would waste
// a paid render (conflicting camera moves, speaking shots with no character
// reference, unverified voice locks, stuffed anatomy negatives) and returns a
// normalized contract an external grader (Sim MCP) can patch and re-submit.
//
// Exclusion policy: only a short, explicit output-surface allowlist may be
// forwarded to an adapter that declares support for it. Anatomy/deformation
// negatives are never injected.

export const EXCLUSION_ALLOWLIST = [
  'subtitles',
  'captions',
  'watermarks',
  'logos',
  'borders',
  'timestamp',
  'ui_overlay',
  'text_overlay',
] as const;
export type Exclusion = (typeof EXCLUSION_ALLOWLIST)[number];

/** Terms that mark a stuffed anatomy/quality negative paragraph. */
const STUFFED_NEGATIVE_TERMS = [
  'fingers', 'hands', 'deformed', 'blurry', 'bad anatomy', 'extra limbs', 'mutated',
  'disfigured', 'ugly', 'worst quality', 'low quality', 'jpeg artifacts', 'poorly drawn',
];
const MAX_NEGATIVE_WORDS = 12;

const CAMERA_MOVE_WORDS = [
  'static', 'pan', 'tilt', 'dolly_in', 'dolly_out', 'truck_left', 'truck_right',
  'pedestal_up', 'pedestal_down', 'orbit_180', 'rack_focus', 'zoom_in', 'zoom_out',
  'handheld', 'crane', 'whip_pan',
];

export interface CameraContract {
  move?: string;
  moves?: string[];
  lens?: string;
  framing?: string;
  screen_direction?: string;
}

export interface RefContract {
  asset_id: string;
  role: 'character' | 'location' | 'prop' | 'style' | 'size_ref' | string;
}

export interface DialogueContract {
  character_id?: string;
  line: string;
  voice_lock_id?: string;
}

export interface LightingContract {
  key_direction?: string;
  color_temp_k?: number;
  shadow_hardness?: string;
  exposure_lock?: boolean;
  forbidden_shifts?: string[];
}

export interface ShotContractInput {
  shot_id?: string;
  action: string;
  camera?: CameraContract;
  refs?: RefContract[];
  dialogue?: DialogueContract[];
  /** Known valid voice locks: character_id -> voice_lock_id. */
  voice_locks?: Record<string, string>;
  exclusions?: string[];
  negative_prompt?: string;
  lighting_contract?: LightingContract;
  /** Adapter capability: may it receive exclusions at all? Default true. */
  supports_exclusions?: boolean;
}

export interface NormalizedShotContract {
  shot_id?: string;
  action: string;
  camera: { move?: string; lens?: string; framing?: string; screen_direction?: string };
  refs: RefContract[];
  dialogue: Array<{ character_id?: string; line: string; voice_lock_id?: string; voice_lock_verified: boolean }>;
  exclusions: Exclusion[];
  lighting_contract?: LightingContract;
  /** Never forwarded: negatives are not part of a normalized contract. */
  negative_prompt_removed: boolean;
}

export interface ShotLintResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  normalized_contract: NormalizedShotContract;
}

export function sanitizeExclusions(requested: string[] | undefined): {
  accepted: Exclusion[];
  rejected: string[];
} {
  const accepted: Exclusion[] = [];
  const rejected: string[] = [];
  for (const raw of requested ?? []) {
    const e = raw.trim().toLowerCase();
    if (e.length === 0) continue;
    if ((EXCLUSION_ALLOWLIST as readonly string[]).includes(e)) {
      if (!accepted.includes(e as Exclusion)) accepted.push(e as Exclusion);
    } else {
      rejected.push(raw);
    }
  }
  return { accepted, rejected };
}

/** True when the negative text is a stuffed anatomy/quality paragraph. */
export function isStuffedNegative(text: string | undefined): boolean {
  if (!text || text.trim().length === 0) return false;
  const lower = text.toLowerCase();
  const words = lower.split(/\s+/).filter(Boolean);
  const hitsAnatomy = STUFFED_NEGATIVE_TERMS.some((term) => lower.includes(term));
  return hitsAnatomy || words.length > MAX_NEGATIVE_WORDS;
}

function cameraMoves(camera: CameraContract | undefined): string[] {
  if (!camera) return [];
  const raw = [camera.move ?? '', ...(camera.moves ?? [])].join(',');
  const found: string[] = [];
  for (const token of raw.split(/[,+;]|\band\b/).map((t) => t.trim().toLowerCase()).filter(Boolean)) {
    for (const move of CAMERA_MOVE_WORDS) {
      if (token.includes(move) && !found.includes(move)) found.push(move);
    }
  }
  return found;
}

export function lintShotContract(input: ShotContractInput): ShotLintResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. One camera move per shot.
  const moves = cameraMoves(input.camera);
  if (moves.length > 1) {
    errors.push(`conflicting_camera_moves: ${moves.join(', ')}`);
  }

  // 2. Speaking shots need a character reference.
  const refs = input.refs ?? [];
  const hasCharacterRef = refs.some((r) => r.role === 'character');
  if ((input.dialogue ?? []).length > 0 && !hasCharacterRef) {
    errors.push('missing_character_refs_on_speaking_shot');
  }

  // 3. Voice locks must exist and match the Bible.
  const locks = input.voice_locks ?? {};
  const knownLockValues = new Set(Object.values(locks));
  const dialogue = (input.dialogue ?? []).map((d) => {
    let verified = false;
    if (d.character_id) {
      const expected = locks[d.character_id];
      if (!d.voice_lock_id) errors.push(`voice_lock_missing: ${d.character_id}`);
      else if (!expected) errors.push(`voice_lock_unverified: ${d.character_id} (no enrolled lock)`);
      else if (expected !== d.voice_lock_id) errors.push(`voice_lock_mismatch: ${d.character_id} ${d.voice_lock_id} != ${expected}`);
      else verified = true;
    } else if (d.voice_lock_id) {
      if (!knownLockValues.has(d.voice_lock_id)) errors.push(`voice_lock_unverified: ${d.voice_lock_id}`);
      else verified = true;
    }
    return { ...d, voice_lock_verified: verified };
  });

  // 4. Exclusions: allowlist only, and only when the adapter supports them.
  const { accepted, rejected } = sanitizeExclusions(input.exclusions);
  if (rejected.length > 0) warnings.push(`exclusions_rejected: ${rejected.join(', ')}`);
  const supportsExclusions = input.supports_exclusions !== false;
  if (accepted.length > 0 && !supportsExclusions) {
    warnings.push('exclusions_not_supported_by_adapter: omitted');
  }

  // 5. Never forward stuffed negatives.
  const stuffed = isStuffedNegative(input.negative_prompt);
  if (stuffed) {
    errors.push('negative_prompt_stuffed: remove anatomy/quality stuffing; use exclusions for output surfaces');
  } else if (input.negative_prompt) {
    warnings.push('negative_prompt_dropped: negatives are not part of the normalized contract');
  }

  // 6. Lighting contract must be complete when declared.
  const lc = input.lighting_contract;
  if (lc) {
    if (!lc.key_direction) errors.push('lighting_contract_incomplete: key_direction');
    if (!Number.isFinite(lc.color_temp_k)) errors.push('lighting_contract_incomplete: color_temp_k');
    if (typeof lc.exposure_lock !== 'boolean') errors.push('lighting_contract_incomplete: exposure_lock');
    if (lc.forbidden_shifts !== undefined && !Array.isArray(lc.forbidden_shifts)) {
      errors.push('lighting_contract_incomplete: forbidden_shifts must be string[]');
    }
  }

  // 7. One action per shot (a warning: the director may still want it).
  const sentences = input.action.split(/[.!?]\s+|\s+then\s+|\s*;\s*/).filter((s) => s.trim().length > 0);
  if (sentences.length > 1) warnings.push('multiple_actions_in_one_shot');

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    normalized_contract: {
      ...(input.shot_id ? { shot_id: input.shot_id } : {}),
      action: input.action,
      camera: {
        ...(moves[0] ? { move: moves[0] } : {}),
        ...(input.camera?.lens ? { lens: input.camera.lens } : {}),
        ...(input.camera?.framing ? { framing: input.camera.framing } : {}),
        ...(input.camera?.screen_direction ? { screen_direction: input.camera.screen_direction } : {}),
      },
      refs,
      dialogue,
      exclusions: supportsExclusions ? accepted : [],
      ...(lc ? { lighting_contract: lc } : {}),
      negative_prompt_removed: Boolean(input.negative_prompt),
    },
  };
}
