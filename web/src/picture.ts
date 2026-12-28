import { LIMITS } from '../../shared/src/limits.ts';
import { CallError } from './call-error.ts';
import { strings } from './strings.ts';

/** Shown at 36 pixels at most, on screens of up to three times that and with room to grow. */
const SIDE = 256;
const QUALITIES = [0.85, 0.6, 0.35];

const jpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });

/** The middle of a picture as a small square. Drawn anew, so nothing else in the file goes along, such as where a
 *  photo was taken. */
export async function squareJpeg(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new CallError('bad_picture', strings.badPicture);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const pen = canvas.getContext('2d');
  const { width, height } = bitmap;
  const side = Math.min(width, height);
  if (pen) {
    // A JPEG has no see-through parts: they would turn black.
    pen.fillStyle = '#ffffff';
    pen.fillRect(0, 0, SIDE, SIDE);
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, SIDE, SIDE);
  }
  bitmap.close();
  for (const quality of QUALITIES) {
    const made = await jpeg(canvas, quality);
    if (made && made.size <= LIMITS.picture) return made;
  }
  throw new CallError('bad_picture', strings.badPicture);
}
