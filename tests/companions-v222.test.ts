/**
 * 2.2.2: every evolution with synthetic data. For each Atlas form (26) and Nova form (11):
 *  - the threshold reaches exactly that form, and one minute / one hundredth below it does not;
 *  - the form renders (SVG, labelled, crisp: no blur filters), each form's artwork is distinct;
 *  - the higher forms each carry their own signature emblem;
 *  - the evolution sequence into it renders with a visible, labelled Close control and the right title.
 * The names, thresholds and rarities are pinned so a redesign cannot silently change them.
 */
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ATLAS_STAGES, NOVA_STAGES, atlasState, novaStage, evolutionTier } from '../shared/companions';
import { AtlasArt, NovaArt, atlasSignature, novaSignature } from '../src/components/CompanionArt';
import { EvolutionOverlay, type EvolutionInfo } from '../src/components/Evolution';

const ATLAS_PINNED = 'Dragon Egg 0 Common|Emberling 10 Common|Pyrix 20 Common|Ignivar 30 Uncommon|Vortex 40 Uncommon|Venomfang 50 Uncommon|Azureon 60 Rare|Inferion 75 Rare|Voidfang 90 Rare|Crystarion 100 Epic|Nocturion 125 Epic|Aetherion 150 Epic|Astravex 175 Legendary|Celestior 200 Legendary|Solaryx 225 Legendary|Nebulon 250 Legendary|Galaxion 300 Mythical|Astral Sovereign 350 Mythical|Cosmoryx 400 Mythical|Void Emperor 450 Mythical|Universion 500 Ascended|Divine Leviathan 600 Ascended|Eternion 700 Ascended|Transcendent Draco 800 Ascended|Infinity Sovereign 900 Ascended|Origin of Eternity 1000 Absolute';
const NOVA_PINNED = 'Starborn Egg 0 Common|Solaryx 3 Common|Astralyth 3.5 Uncommon|Aetheris 4 Uncommon|Celestara 4.5 Rare|Crystallion 5 Epic|Nebularis 5.5 Epic|Andromedrix 6 Legendary|Eternova 6.25 Legendary|Galactic Sovereign 6.5 Mythical|Celestial Ascendant 6.75 Ascended';

/** The drawing alone: without the label and stage number, which always differ. */
const drawing = (svg: string) => svg.replace(/aria-label="[^"]*"/, '').replace(/data-stage="\d+"/, '');
const crisp = (svg: string) => !/feGaussianBlur|filter=|blur\(/.test(svg);

describe('2.2.2 forms are unchanged', () => {
  it('keeps the 26 Atlas and 11 Nova forms, thresholds, names and rarities', () => {
    expect(ATLAS_STAGES.map((s) => `${s.name} ${s.at} ${s.rarity}`).join('|')).toBe(ATLAS_PINNED);
    expect(NOVA_STAGES.map((s) => `${s.name} ${s.at} ${s.rarity}`).join('|')).toBe(NOVA_PINNED);
  });
});

function evo(kind: 'atlas' | 'nova', n: number): EvolutionInfo {
  const list = kind === 'atlas' ? ATLAS_STAGES : NOVA_STAGES;
  const Art = kind === 'atlas' ? AtlasArt : NovaArt;
  const st = list[n - 1];
  return {
    companion: kind === 'atlas' ? 'Atlas' : 'Nova', kind, tier: evolutionTier(kind, n), stageName: st.name, stageNumber: n, stageCount: list.length,
    rank: st.rank, rarity: st.rarity, rarityColor: '#111827', milestone: 'synthetic', achievement: null, rewards: [], legendary: n === list.length,
    before: h(Art, { stage: n - 1, size: 200, still: true }), after: h(Art, { stage: n, size: 200, still: true }), afterStill: h(Art, { stage: n, size: 200, still: true }),
  } as unknown as EvolutionInfo;
}

describe('2.2.2 every Atlas evolution (synthetic study minutes)', () => {
  const seen = new Map<string, number>();
  for (const st of ATLAS_STAGES) {
    it(`form ${st.n}: ${st.name}`, () => {
      expect(atlasState(st.at * 60).stage.n).toBe(st.n);
      if (st.n > 1) expect(atlasState(st.at * 60 - 1).stage.n).toBe(st.n - 1);
      const svg = renderToStaticMarkup(h(AtlasArt, { stage: st.n, size: 120, still: true }));
      expect(svg).toContain(`data-stage="${st.n}"`);
      expect(svg).toContain(st.name);
      expect(crisp(svg)).toBe(true);
      expect(seen.has(drawing(svg)), `form ${st.n} looks identical to form ${seen.get(drawing(svg))}`).toBe(false);
      seen.set(drawing(svg), st.n);
      if (st.n >= 13) expect(atlasSignature(st.n)).toBeTruthy();
      // The silhouette (locked form) never shows the emblem or effects, only the shape.
      expect(renderToStaticMarkup(h(AtlasArt, { stage: st.n, size: 120, silhouette: true }))).toContain('cmp-silhouette');
      if (st.n > 1) {
        const overlay = renderToStaticMarkup(h(EvolutionOverlay, { info: evo('atlas', st.n), animations: false, sounds: false, onDone: () => {} }));
        expect(overlay).toContain(`became ${st.name}`);
        expect(overlay).toContain(`data-tier="${evolutionTier('atlas', st.n)}"`);
        expect(overlay).toMatch(/aria-label="Close"[^>]*data-testid="evolution-x"/);
        expect(overlay).toContain('overlay-root');
      }
    });
  }
  it('the higher forms each have their own signature', () => {
    const sigs = ATLAS_STAGES.filter((s) => s.n >= 13).map((s) => atlasSignature(s.n));
    expect(new Set(sigs).size).toBe(sigs.length);
  });
});

describe('2.2.2 every Nova evolution (synthetic official averages)', () => {
  const seen = new Map<string, number>();
  for (const st of NOVA_STAGES) {
    it(`form ${st.n}: ${st.name}`, () => {
      expect(novaStage(st.at).n).toBe(st.n);
      if (st.n > 1) expect(novaStage(Math.round((st.at - 0.01) * 100) / 100).n).toBe(st.n - 1);
      const svg = renderToStaticMarkup(h(NovaArt, { stage: st.n, size: 120, still: true }));
      expect(svg).toContain(`data-stage="${st.n}"`);
      expect(crisp(svg)).toBe(true);
      expect(seen.has(drawing(svg)), `form ${st.n} looks identical to form ${seen.get(drawing(svg))}`).toBe(false);
      seen.set(drawing(svg), st.n);
      if (st.n >= 6) expect(novaSignature(st.n)).toBeTruthy();
      if (st.n > 1) {
        const overlay = renderToStaticMarkup(h(EvolutionOverlay, { info: evo('nova', st.n), animations: false, sounds: false, onDone: () => {} }));
        expect(overlay).toContain(`became ${st.name}`);
        expect(overlay).toMatch(/aria-label="Close"[^>]*data-testid="evolution-x"/);
      }
    });
  }
  it('the higher forms each have their own signature', () => {
    const sigs = NOVA_STAGES.filter((s) => s.n >= 6).map((s) => novaSignature(s.n));
    expect(new Set(sigs).size).toBe(sigs.length);
  });
});
