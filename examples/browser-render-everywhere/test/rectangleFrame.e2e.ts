import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { canonicalJsonPort, type JsonObject, type JsonValue } from '@flyingrobots/geordi-core';

class MissingRectangleGoldenError extends Error {}

function isRecord(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rectangleGolden() {
  const path = new URL('../../../fixtures/render-everywhere/frame-hashes.geordi.json', import.meta.url);
  const manifest = canonicalJsonPort.parse(readFileSync(path, 'utf8'));
  if (Array.isArray(manifest)) {
    for (const entry of manifest as readonly JsonValue[]) {
      if (!isRecord(entry)) continue;
      const { id, width, height, hash } = entry;
      if (id !== 'render-everywhere:hello-panel') continue;
      if (typeof width === 'number' && typeof height === 'number' && typeof hash === 'string') {
        return { width, height, hash };
      }
    }
  }
  throw new MissingRectangleGoldenError();
}

test('the rectangle canvas has the shared canonical frame hash', { tag: '@frame-hash' }, async ({ page }) => {
  const golden = rectangleGolden();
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
