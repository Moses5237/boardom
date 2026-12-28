import { LIMITS } from '../../shared/src/limits.ts';

// Just enough of the format to know what is kept: https://www.w3.org/Graphics/JPEG/itu-t81.pdf, annex B.

const START = 0xd8;
const SCAN = 0xda;
const END = 0xd9;
/** Baseline, extended and progressive: what every browser shows. */
const FRAMES = new Set([0xc0, 0xc1, 0xc2]);
/** Tables and the restart interval. */
const NEEDED = new Set([0xc4, 0xdb, 0xdd]);

/** Where the picture data that starts at `from` ends: at the next marker. In the data, FF is followed by 0 or
 *  by a restart (D0 to D7). */
function endOfScan(data: Buffer, from: number): number {
  let at = data.indexOf(0xff, from);
  while (at >= 0 && at + 1 < data.length) {
    const next = data[at + 1] ?? 0;
    if (next !== 0 && (next < 0xd0 || next > 0xd7)) return at;
    at = data.indexOf(0xff, at + 2);
  }
  return data.length;
}

/** The picture without what programs and cameras write beside it, such as the place where it was taken. Null when
 *  it is no JPEG, has anything after its end, or is larger on a side than Boardom makes them. */
export function cleanJpeg(data: Buffer): Buffer | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== START) return null;
  const kept = [data.subarray(0, 2)];
  let [framed, scanned] = [false, false];
  let at = 2;
  while (at + 2 <= data.length) {
    const marker = data[at + 1] ?? 0;
    if (data[at] !== 0xff) return null;
    if (marker === END) {
      kept.push(data.subarray(at));
      return scanned && at + 2 === data.length ? Buffer.concat(kept) : null;
    }
    if (at + 4 > data.length) return null;
    let end = at + 2 + data.readUInt16BE(at + 2);
    if (end < at + 4 || end > data.length) return null;
    if (FRAMES.has(marker)) {
      if (framed || end < at + 9) return null;
      const [height, width] = [data.readUInt16BE(at + 5), data.readUInt16BE(at + 7)];
      if (!height || !width || height > LIMITS.pictureSide || width > LIMITS.pictureSide) return null;
      framed = true;
    } else if (marker === SCAN) {
      if (!framed) return null;
      scanned = true;
      end = endOfScan(data, end);
    }
    if (marker === SCAN || FRAMES.has(marker) || NEEDED.has(marker)) kept.push(data.subarray(at, end));
    at = end;
  }
  return null;
}
