import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { canonicalJsonPort, type JsonValue, type JsonObject } from '@flyingrobots/geordi-core';

const manifest = canonicalJsonPort.parse(readFileSync(
  new URL('../../../fixtures/render-everywhere/frame-hashes.geordi.json', import.meta.url), 'utf8',
));

class MissingStrictTextGoldenError extends Error {}

function goldenFor(id: string) {
  if (Array.isArray(manifest)) {
    for (const value of manifest as readonly JsonValue[]) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
      const { id: key, hash, width, height } = value as JsonObject;
      if (key === id && typeof hash === 'string' && typeof width === 'number' && typeof height === 'number') {
        return { hash, width, height };
      }
    }
  }
  throw new MissingStrictTextGoldenError(id);
}

for (const fixture of ['geordi', 'text-0123']) {
  test(`strict text ${fixture} reproduces the native frame`, { tag: '@frame-hash' }, async ({ page }) => {
    const id = `render-everywhere:strict-text:${fixture}`;
    const golden = goldenFor(id);
    await page.goto(`/?textFixture=${fixture}`);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const canvas = page.locator('canvas[data-geordi-strict-text-canvas="true"]');
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute('data-frame-hash', golden.hash);
    await expect(canvas).toHaveAttribute('width', String(golden.width));
    await expect(canvas).toHaveAttribute('height', String(golden.height));
    const report = page.locator('[data-geordi-strict-text-report]');
    await expect(report).toContainText(`fixtureId=${id} `);
    await expect(report).toContainText(`frameHash=${golden.hash}`);
    await expect(report).toContainText('browser-wasm-outline-glyphs');
  });
}

for (const [name, original, expected] of [
  ['bad-outline-command', 'outline-evidence', 'RenderFixtureInvalidStrictTextOutlineEvidencePackError'],
  ['unsupported-paint', 'outline-evidence', 'RenderFixtureInvalidStrictTextOutlineEvidencePackError'],
  ['missing-glyph-evidence', 'outline-evidence', 'RenderFixtureInvalidStrictTextEvidenceCoverageError'],
  ['unknown-glyph-evidence', 'outline-evidence', 'RenderFixtureInvalidStrictTextEvidenceCoverageError'],
  ['bad-line-box', 'strict-text', 'RenderFixtureInvalidStrictTextEvidenceLineBoxError'],
] as const) {
  test(`strict text preserves the ${name} refusal`, async ({ page }) => {
    const bytes = readFileSync(new URL(`../../../fixtures/render-everywhere/strict-text/failures/${name}.${original}.geordi.json`, import.meta.url));
    await page.route(`**/geordi.${original}.geordi.json`, route => route.fulfill({ body: bytes, contentType: 'application/json' }));
    await page.goto('/');
    const alert = page.getByRole('alert');
    await expect(alert).toHaveAttribute('data-diagnostic-code', expected);
    await expect(page.locator('[data-geordi-strict-text-canvas]')).toHaveCount(0);
  });
}
