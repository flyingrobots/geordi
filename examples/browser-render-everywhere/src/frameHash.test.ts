import { describe, expect, it } from 'vitest';
import fixture from '../../../fixtures/render-everywhere/frame-hash-vectors.geordi.json';
import { frameHash, FrameHashInputError } from './frameHash';

describe('geordi-frame-hash/1', () => {
  it.each(fixture.vectors)('matches the shared $width × $height vector', async (vector) => {
    const rgba = Uint8Array.from(Buffer.from(vector.rgba8, 'hex'));
    await expect(frameHash(vector.width, vector.height, rgba)).resolves.toBe(vector.digest);
  });

  it('rejects invalid dimensions even for an empty payload', async () => {
    for (const invalid of [-1, 0.5, 2 ** 32, NaN]) {
      await expect(frameHash(invalid, 0, new Uint8Array())).rejects.toThrow(FrameHashInputError);
      await expect(frameHash(0, invalid, new Uint8Array())).rejects.toThrow(FrameHashInputError);
    }
    await expect(frameHash(1, 1, new Uint8Array(3))).rejects.toThrow(FrameHashInputError);
  });
});
