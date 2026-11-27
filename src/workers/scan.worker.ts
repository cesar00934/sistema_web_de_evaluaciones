import { cropWrittenAnswers } from "../lib/written-crops";
import { locateSheet } from "../lib/sheet-identity";
import { type SheetPage } from "../lib/domain";
import { processOmr } from "../lib/omr";
const ctx = self as unknown as {
  onmessage: (e: MessageEvent) => void;
  postMessage: (v: unknown) => void;
};
ctx.onmessage = async (e) => {
  try {
    const { file, pages, examId, versionId, pageNumber, readWritten } =
      e.data as {
        file: File;
        pages: SheetPage[];
        examId: string;
        versionId: string;
        pageNumber: number;
        readWritten: boolean;
      };
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
      ),
    )
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    });
    if (bitmap.width * bitmap.height > 32_000_000) {
      bitmap.close();
      throw Error(
        "Imagen mayor de 32 megapíxeles. Reduce dimensiones antes de cargar.",
      );
    }
    const rotate = bitmap.width > bitmap.height,
      sw = rotate ? bitmap.height : bitmap.width,
      sh = rotate ? bitmap.width : bitmap.height,
      factor = Math.min(1, 2200 / sh),
      canvas = new OffscreenCanvas(
        Math.round(sw * factor),
        Math.round(sh * factor),
      ),
      c = canvas.getContext("2d", { willReadFrequently: true })!;
    if (rotate) {
      c.translate(canvas.width, 0);
      c.rotate(Math.PI / 2);
      c.drawImage(bitmap, 0, 0, canvas.height, canvas.width);
    } else c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const location = locateSheet(c);
    if (!location)
      throw Error("No se pudo confirmar el QR. Vuelve a capturar la hoja.");
    const { identity } = location;
    if (
      identity.examId !== examId ||
      identity.versionId !== versionId ||
      identity.pageNumber !== pageNumber
    )
      throw Error(
        "El QR no corresponde al examen, versi�n o p�gina confirmados.",
      );
    const raster = c.getImageData(0, 0, canvas.width, canvas.height);
    if (location.upsideDown) {
      // Reverse whole RGBA pixels in place to rotate exactly 180 degrees.
      new Uint32Array(
        raster.data.buffer,
        raster.data.byteOffset,
        raster.data.length / 4,
      ).reverse();
    }
    const page = pages[identity.pageNumber - 1];
    if (!page) throw Error("Página fuera de la hoja.");
    let warning = "",
      answers;
    let written: Awaited<ReturnType<typeof cropWrittenAnswers>> = [];
    let writtenWarning: string | undefined;
    try {
      const needsWritten = readWritten && page.written.length > 0;
      const result = processOmr(raster, page, needsWritten);
      answers = result.answers;
      if (needsWritten && result.normalized) {
        try {
          written = await cropWrittenAnswers(result.normalized, page);
        } catch {
          writtenWarning =
            "No se pudo preparar el área de escritura. Revisa la imagen.";
        }
      }
    } catch (error) {
      warning = error instanceof Error ? error.message : "No se pudo reconocer";
      answers = [...page.items, ...page.written].map((i) => ({
        questionId: i.questionId,
        selected: null,
        status: i.type === "openResponse" ? "manualReview" : "ambiguous",
        confidence: 0,
      }));
    }
    ctx.postMessage({
      ok: true,
      hash,
      answers,
      page: page.pageNumber,
      warning,
      written,
      writtenWarning,
      identity,
    });
  } catch (error) {
    ctx.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : "Imagen no válida",
    });
  }
};
