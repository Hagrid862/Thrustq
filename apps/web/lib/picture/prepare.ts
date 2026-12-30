/** The side of the square the web app sends: twice the largest size it is drawn at, for dense screens. */
export const PICTURE_SIDE = 256;

const encode = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));

/**
 * The chosen file as the picture to send (#700): the middle square of it, `PICTURE_SIDE` wide, drawn anew. That keeps
 * an upload far below the server's limit whatever the camera made, and leaves the file's metadata (where a photo was
 * taken) behind, because only the pixels are drawn. Rejects when the browser can't read the file as a picture. A
 * browser that can't encode WebP gives PNG.
 */
export async function preparePicture(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = PICTURE_SIDE;
    canvas.height = PICTURE_SIDE;
    const context = canvas.getContext('2d');
    if (!context || side === 0) throw new Error('The picture could not be drawn');
    // A transparent picture would let the initials drawn under it show through.
    context.fillStyle = 'white';
    context.fillRect(0, 0, PICTURE_SIDE, PICTURE_SIDE);
    context.imageSmoothingQuality = 'high';
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      PICTURE_SIDE,
      PICTURE_SIDE,
    );
    const encoded = await encode(canvas, 'image/webp');
    if (!encoded) throw new Error('The picture could not be encoded');
    return encoded;
  } finally {
    bitmap.close();
  }
}
