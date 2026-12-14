import { expect, test } from '@playwright/test';

test('the harness serves the standalone raster module', async ({ page }) => {
  await page.goto('/');
  const exports = await page.evaluate(async () => {
    const response = await fetch('/geordi_raster_wasm.wasm');
    const { instance } = await WebAssembly.instantiateStreaming(response);
    return Object.keys(instance.exports);
  });
  expect(exports).toContain('render_ir');
});
