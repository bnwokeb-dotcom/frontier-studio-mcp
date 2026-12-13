// test/storyboard/story-packet.test.ts — Highest-story-mode storyboard packet.
// Story first: dramatic question required, beat functions per shot, motion
// maps scaled to duration, reference-set legality enforced, key shot named.
import { describe, it, expect } from 'vitest';
import { buildStoryPacket, renderStoryPacketMarkdown, type StoryPacketShot } from '../../src/storyboard/story_packet.js';

const shot = (over: Partial<StoryPacketShot>): StoryPacketShot => ({
  id: 's1', sequence: 'seq01', action: 'Elara kneels by the hearth and pulls the shawl over the hidden wyrm.',
  geoBlock: 'HEARTH center-left; door NORTH; camera south looking north',
  refs: [{ assetId: 'char_elara', role: 'character' }, { assetId: 'loc_cottage', role: 'location' }],
  camera: { lens: '50mm', move: 'static', reason: 'ground the concealment before threat arrives', framing: 'medium_ots' },
  cinematics: { filmStock: 'kodak_vision3_500t', lightingSetup: 'chiaroscuro_high_contrast', colorTemp: 'daylight_5600k' },
  dialogue: [{ voiceRef: 'char_elara', line: 'Under the slats. Hush now.', tactic: 'conceal by instruction' }],
  durationS: 6,
  ...over,
});

const opts = {
  sequence: 'seq01',
  dramaticQuestion: 'Will the melt-line betray the child before dawn?',
  descriptors: { char_elara: 'ELARA — widow, dark hair bound, grey wool shawl.' },
};

describe('buildStoryPacket', () => {
  it('refuses to build without a dramatic question (story-first law)', () => {
    expect(() => buildStoryPacket([shot({})], { ...opts, dramaticQuestion: ' ' })).toThrow(/dramatic question/i);
  });

  it('assigns beat functions: open first, escalate middle, button last; explicit map wins', () => {
    const p = buildStoryPacket([
      shot({ id: 's1' }),
      shot({ id: 's2', dialogue: [{ voiceRef: 'char_king', line: 'Show me the boy.', tactic: 'command by statute' }] }),
      shot({ id: 's3', dialogue: [{ voiceRef: 'char_elara', line: 'Snow fell at midnight.', tactic: 'remind him of his own law' }] }),
    ], { ...opts, beats: { s2: 'turn — cost named' } });
    expect(p.panels[0].beatFunction).toMatch(/open/i);
    expect(p.panels[1].beatFunction).toBe('turn — cost named');
    expect(p.panels[2].beatFunction).toMatch(/button|residue/i);
    expect(p.keyShotId).toBe('s3'); // remind/law tactic = turn carrier
  });

  it('scales motion maps to duration and separates first/last frame prompts', () => {
    const p = buildStoryPacket([shot({ durationS: 10 })], opts);
    const panel = p.panels[0];
    expect(panel.motionMap).toHaveLength(3);
    const total = panel.motionMap.reduce((s, m) => s + (m.endS - m.startS), 0);
    expect(total).toBeCloseTo(10, 5);
    expect(panel.firstFramePrompt).not.toBe(panel.lastFramePrompt);
    expect(panel.panelPrompt).toContain('ELARA — widow'); // verbatim descriptor via compiler
    expect(panel.panelPrompt).toContain('Under the slats'); // scout: dialogue subtext not in prompt, action is
  });

  it('refuses illegal reference sets (>2 characters)', () => {
    const s = shot({
      refs: [
        { assetId: 'a', role: 'character' }, { assetId: 'b', role: 'character' },
        { assetId: 'c', role: 'character' }, { assetId: 'loc', role: 'location' },
      ],
    });
    expect(() => buildStoryPacket([s], opts)).toThrow(/2|characters/i);
  });

  it('renders scene-designer markdown with KEY SHOT and LOOK lines', () => {
    const p = buildStoryPacket([shot({}), shot({ id: 's2', dialogue: [{ voiceRef: 'char_king', line: 'Show me the boy.', tactic: 'command by statute' }] })], opts);
    const md = renderStoryPacketMarkdown(p);
    expect(md).toContain('SCENE');
    expect(md).toContain('KEY SHOT:');
    expect(md).toContain('LOOK:');
    expect(md).toContain('Will the melt-line betray the child before dawn?');
  });
});
