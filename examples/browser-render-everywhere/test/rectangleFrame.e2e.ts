import { expect, test } from '@playwright/test';
import manifest from '../../../fixtures/render-everywhere/frame-hashes.geordi.json';

test('the rectangle canvas has the shared canonical frame hash', async ({ page }) => {
  const golden = manifest.find(entry => typeof entry === 'object' && entry.id === 'render-everywhere:hello-panel');
  if (typeof golden !== 'object') throw new MissingRectangleGoldenError();
  await page.addInitScript(() => {
    class UnexpectedFrameReadbackError extends Error {}
    CanvasRenderingContext2D.prototype.getImageData = () => { throw new UnexpectedFrameReadbackError(); };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Rectangles' }).click();
  const canvas = page.locator('canvas[data-geordi-render-canvas="true"]');
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-frame-hash', golden.hash);
  await expect(canvas).toHaveAttribute('width', String(golden.width));
  await expect(canvas).toHaveAttribute('height', String(golden.height));
});

test('a missing rectangle module produces a visible failure', async ({ page }) => {
  await page.route('**/geordi_raster_wasm.wasm', route => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('Could not load the rectangle WebAssembly renderer.');
  await expect(page.locator('[data-frame-hash]')).toHaveCount(0);
});

class MissingRectangleGoldenError extends Error {}
