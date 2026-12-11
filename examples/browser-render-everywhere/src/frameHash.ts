// The NUL terminator is part of the geordi-frame-hash/1 domain separator.
const domain = new TextEncoder().encode('geordi-frame/1\0');

export class FrameHashInputError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'FrameHashInputError';
  }
}

export async function frameHash(width: number, height: number, rgba: Uint8Array): Promise<string> {
  for (const dimension of [width, height]) {
    if (!Number.isInteger(dimension) || dimension < 0 || dimension > 0xffff_ffff) {
      throw new FrameHashInputError('Frame dimensions must be unsigned 32-bit integers');
    }
  }
  if (rgba.byteLength !== width * height * 4) {
    throw new FrameHashInputError('Frame dimensions must match the straight RGBA8 payload');
  }

  const headerSize = domain.length + 12;
  const input = new Uint8Array(headerSize + rgba.byteLength);
  input.set(domain);
  const fields = new DataView(input.buffer, domain.length, 12);
  fields.setUint32(0, width, true);
  fields.setUint32(4, height, true);
  fields.setUint32(8, 1, true);
  input.set(rgba, headerSize);

  const digest = await crypto.subtle.digest('SHA-256', input);
  return 'sha256:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
