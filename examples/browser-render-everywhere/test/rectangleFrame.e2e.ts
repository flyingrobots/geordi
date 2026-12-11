import { expect, test } from '@playwright/test';
import { expectCanonicalFrame, goldenFor, prepareFrameEvidence } from './frameEvidence.js';

test('the rectangle canvas has the shared canonical frame hash', async ({ page, browserName }, testInfo) => {
  const id = 'render-everywhere:hello-panel';
  const directory = prepareFrameEvidence(id, browserName, testInfo);
  const golden = goldenFor(id);
  await page.addInitScript(() => {
    class UnexpectedFrameReadbackError extends Error {}
    CanvasRenderingContext2D.prototype.getImageData = () => { throw new UnexpectedFrameReadbackError(); };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Rectangles' }).click();
  const canvas = page.locator('canvas[data-geordi-render-canvas="true"]');
  await expect(canvas).toBeVisible();
  await expectCanonicalFrame(canvas, golden, 'fixtures/render-everywhere/hello-panel', directory, testInfo);
});

test('a missing rectangle module produces a visible failure', async ({ page }) => {
  await page.route('**/geordi_raster_wasm.wasm', route => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('Could not load the rectangle WebAssembly renderer.');
  await expect(page.locator('[data-frame-hash]')).toHaveCount(0);
});
