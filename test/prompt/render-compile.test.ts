// test/prompt/render-compile.test.ts — Task 8: Omni/Veo anatomy compiler.
// Pure function: shot record -> Google video prompt anatomy (§15.1 recipe),
// verbatim descriptors, motion-only I2V mode, banned-token scrub, cap law.
import { describe, it, expect } from 'vitest';
import { compileRenderPrompt } from '../../src/prompt/render_compile.js';

const base = {
  action: 'Mara lifts the bronze seal from the basalt block and holds it toward the throne balcony.',
  camera: { lens: '50mm', move: 'slow dolly in', reason: 'pressure closes on the choice', framing: 'medium_ots' as const },
  cinematics: {
    filmStock: 'kodak_vision3_500t' as const,
    lensGlass: 'anamorphic_2x_oval_bokeh' as const,
    lightingSetup: 'chiaroscuro_high_contrast' as const,
    colorTemp: 'daylight_5600k' as const,
    atmosphere: 'dust_particulates' as const,
  },
  geoBlock: 'RAISED OBSIDIAN DAIS north; basalt block center-left; throne balcony south.',
  descriptors: ['MARA VENN — treaty auditor, late 30s, unbound dark hair, grey linen robe, bronze seal chain.'],
  dialogue: [{ speakerName: 'MARA VENN', line: 'Your Majesty. The seal is genuine.' }],
  sfx: 'wind snaps banners; chain links tick',
  mode: 'refs' as const,
};

describe('compileRenderPrompt', () => {
  it('emits Google anatomy in order: subject, action, scene, camera, style, audio', () => {
    const r = compileRenderPrompt(base);
    const idx = (s: string) => r.prompt.indexOf(s);
    expect(idx('MARA VENN — treaty auditor')).toBeGreaterThanOrEqual(0); // descriptor verbatim
    expect(r.prompt).toContain(base.action); // action verbatim
    expect(idx(base.action)).toBeLessThan(idx('RAISED OBSIDIAN DAIS')); // action before scene
    expect(idx('RAISED OBSIDIAN DAIS')).toBeLessThan(idx('Camera')); // scene before camera
    expect(r.prompt).toContain('50mm');
    expect(r.prompt).toContain('slow dolly in');
    expect(r.prompt).toContain('kodak vision3 500t'); // cinematics humanized (underscores -> spaces)
    expect(r.prompt).toContain('MARA VENN says: Your Majesty. The seal is genuine.');
    expect(r.prompt).not.toContain('"Your Majesty'); // no quotation marks around speech
    expect(r.negativePrompt).toContain('morphing');
    expect(r.negativePrompt).toContain('identity drift');
  });

  it('I2V mode is motion-only: no descriptor re-description, general subject terms', () => {
    const r = compileRenderPrompt({ ...base, mode: 'i2v', motion: 'slow dolly in; banners snap in wind; her free hand tightens on the chain' });
    expect(r.prompt).not.toContain('treaty auditor, late 30s'); // descriptor NOT re-described
    expect(r.prompt).toContain('the subject');
    expect(r.prompt).toContain('slow dolly in');
    expect(r.prompt).toContain('banners snap'); // environmental motion carried
  });

  it('I2V structured motion emits camera/subject/environment channels separately', () => {
    const r = compileRenderPrompt({
      ...base, mode: 'i2v',
      motion: { camera: 'slow dolly in', subject: 'her free hand tightens on the latch', environment: 'steam crosses the frame' },
    });
    expect(r.prompt).toContain('Camera motion: slow dolly in');
    expect(r.prompt).toContain('Subject animation: her free hand tightens');
    expect(r.prompt).toContain('Environmental animation: steam crosses');
  });

  it('scrubs banned slop tokens from action with warnings, descriptors untouched', () => {
    const r = compileRenderPrompt({ ...base, action: 'An 8K masterpiece with glowing runes as she lifts the seal, Unreal Engine render' });
    expect(r.prompt).not.toContain('masterpiece');
    expect(r.prompt).not.toContain('Unreal Engine');
    expect(r.prompt).not.toContain('glowing runes');
    expect(r.warnings.join(' ')).toMatch(/scrubbed/i);
    expect(r.prompt).toContain(base.descriptors[0]); // verbatim law wins for descriptors
  });

  it('refuses prompts over the 8000-char cap', () => {
    expect(() => compileRenderPrompt({ ...base, action: 'word '.repeat(2000) })).toThrow(/8000/);
  });

  it('omits dialogue and scene sections cleanly when absent', () => {
    const r = compileRenderPrompt({ ...base, dialogue: [], geoBlock: undefined, sfx: undefined });
    expect(r.prompt).not.toContain('says:');
    expect(r.prompt).not.toContain('Setting');
    expect(r.prompt).toContain('room tone');
  });
});
