import jsQR from "jsqr";
import { parseIdentity } from "./domain";
export type SheetIdentity = NonNullable<ReturnType<typeof parseIdentity>>;
type ScanContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function locateSheet(context: ScanContext) {
  const { width, height } = context.canvas;
  function decode(x: number, y: number, w: number, h: number) {
    const raster = context.getImageData(x, y, w, h);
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
  return (
    decode(left, 0, width - left, Math.ceil(height * 0.38)) ??
    decode(0, 0, width, height)
  );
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
