import { LIMITS } from '../../shared/src/limits.ts';

// Just enough of the format to know what is kept: https://www.w3.org/Graphics/JPEG/itu-t81.pdf, annex B.

const START = 0xd8;
const SCAN = 0xda;
const END = 0xd9;
/** Baseline, extended and progressive: what every browser shows. */
const FRAMES = new Set([0xc0, 0xc1, 0xc2]);
/** Tables and the restart interval. */
const NEEDED = new Set([0xc4, 0xdb, 0xdd]);

/** The picture without what programs and cameras write beside it, such as the place where it was taken. Null when
 *  it is no JPEG, or larger on a side than Boardom makes them. */
export function cleanJpeg(data: Buffer): Buffer | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== START) return null;
  const kept = [data.subarray(0, 2)];
  let framed = false;
  let at = 2;
  while (at + 4 <= data.length) {
    const marker = data[at + 1] ?? 0;
    const end = at + 2 + data.readUInt16BE(at + 2);
    if (data[at] !== 0xff || end < at + 4 || end > data.length) return null;
    if (marker === SCAN) {
      const isWhole = data.at(-2) === 0xff && data.at(-1) === END;
      return framed && isWhole ? Buffer.concat([...kept, data.subarray(at)]) : null;
    }
    if (FRAMES.has(marker)) {
      if (framed || end < at + 9) return null;
      const [height, width] = [data.readUInt16BE(at + 5), data.readUInt16BE(at + 7)];
      if (!height || !width || height > LIMITS.pictureSide || width > LIMITS.pictureSide) return null;
      framed = true;
    }
    if (FRAMES.has(marker) || NEEDED.has(marker)) kept.push(data.subarray(at, end));
    at = end;
  }
  return null;
}
