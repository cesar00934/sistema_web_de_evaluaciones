import jsQR from "jsqr";
import { parseIdentity } from "./domain";
export type SheetIdentity = NonNullable<ReturnType<typeof parseIdentity>>;
type ScanContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function locateSheet(context: ScanContext) {
  const { width, height } = context.canvas;
  function decode(x: number, y: number, w: number, h: number, scale = 1) {
    let raster: ImageData;
    if (scale === 1) {
      raster = context.getImageData(x, y, w, h);
    } else {
      const enlarged = new OffscreenCanvas(w * scale, h * scale);
      const ctx = enlarged.getContext("2d", { willReadFrequently: true })!;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(context.canvas, x, y, w, h, 0, 0, enlarged.width, enlarged.height);
      w = enlarged.width;
      h = enlarged.height;
      raster = ctx.getImageData(0, 0, w, h);
    }
    const qr = jsQR(raster.data, w, h, { inversionAttempts: "attemptBoth" });
    const identity = qr && parseIdentity(qr.data);
    if (!qr || !identity) return null;
    const {
      topLeftCorner: origin,
      topRightCorner: right,
      bottomLeftCorner: bottom,
    } = qr.location;
    const dx = right.x - origin.x;
    const dy = right.y - origin.y;
    if (
      dx * (bottom.y - origin.y) - dy * (bottom.x - origin.x) <= 0 ||
      Math.abs(dx) <= Math.abs(dy)
    )
      throw Error(
        "Orientaci�n de hoja no v�lida. Fotograf�a la p�gina completa de frente.",
      );
    return { identity, upsideDown: dx < 0 };
  }
  // The printed QR is in the upper right. Keep full-page recovery for offset or inverted photos.
  const left = Math.floor(width * 0.52);
  const cropWidth = width - left;
  const cropHeight = Math.ceil(height * 0.38);
  if (cropWidth > 640) {
    const preview = decode(left, 0, cropWidth, cropHeight, 640 / cropWidth);
    if (preview) return preview;
  }
  const first = decode(left, 0, cropWidth, cropHeight);
  if (first) return first;
  if (cropWidth <= 600) {
    for (const scale of [4, 3, 2]) {
      if (cropWidth * cropHeight * scale * scale > 1_500_000) continue;
      const recovered = decode(left, 0, cropWidth, cropHeight, scale)
        ?? decode(0, height - cropHeight, cropWidth, cropHeight, scale);
      if (recovered) return recovered;
    }
  }
  return decode(0, 0, width, height);
}
/** Reads identity only: never recognizes answers, uploads files or saves grades. */
export function identifySheet(image: HTMLImageElement) {
  const rotate = image.naturalWidth > image.naturalHeight;
  const sw = rotate ? image.naturalHeight : image.naturalWidth;
  const sh = rotate ? image.naturalWidth : image.naturalHeight;
  const scale = Math.min(1, 2200 / sh);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c) throw Error("No se pudo leer el QR de la imagen.");
  if (rotate) {
    c.translate(canvas.width, 0);
    c.rotate(Math.PI / 2);
    c.drawImage(image, 0, 0, canvas.height, canvas.width);
  } else c.drawImage(image, 0, 0, canvas.width, canvas.height);
  return locateSheet(c)?.identity ?? null;
}
