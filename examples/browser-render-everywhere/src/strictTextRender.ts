import type {
  RenderFixtureStrictTextFixtureManifest,
  RenderFixtureStrictTextOutlineEvidenceGlyph,
  RenderFixtureStrictTextOutlineEvidencePack,
} from '@flyingrobots/geordi-render-fixture';

export interface BrowserStrictTextOutlineRenderReport {
  readonly commandCount: number;
  readonly drawGlyphCount: number;
  readonly evidenceKind: string;
  readonly evidencePackId: string;
  readonly fixtureId: string;
  readonly glyphCount: number;
  readonly rendererName: 'browser-wasm-outline-glyphs';
  readonly textProfile: string;
}

export interface BrowserStrictTextOutlineRenderResult {
  readonly canvas: HTMLCanvasElement;
  readonly evidence: RenderFixtureStrictTextOutlineEvidencePack;
  readonly fixture: RenderFixtureStrictTextFixtureManifest;
  readonly report: BrowserStrictTextOutlineRenderReport;
}

export function strictTextOutlineReport(
  fixture: RenderFixtureStrictTextFixtureManifest,
  evidence: RenderFixtureStrictTextOutlineEvidencePack,
): BrowserStrictTextOutlineRenderReport {
  const glyphEvidence = new Map<number, RenderFixtureStrictTextOutlineEvidenceGlyph>();
  for (const glyph of evidence.glyphs) {
    glyphEvidence.set(glyph.glyphId, glyph);
  }

  let glyphCount = 0;
  let drawGlyphCount = 0;
  let commandCount = 0;

  for (const run of fixture.glyphRuns) {
    for (const glyph of run.glyphs) {
      glyphCount += 1;
      const evidenceGlyph = glyphEvidence.get(glyph.glyphId);
      if (evidenceGlyph?.draws !== true) {
        continue;
      }

      drawGlyphCount += 1;
      commandCount += evidenceGlyph.commands.length;
    }
  }

  return {
    commandCount,
    drawGlyphCount,
    evidenceKind: evidence.evidenceKind,
    evidencePackId: evidence.id,
    fixtureId: fixture.id,
    glyphCount,
    rendererName: 'browser-wasm-outline-glyphs',
    textProfile: fixture.textProfile,
  };
}
