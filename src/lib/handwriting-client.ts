import type { WrittenText } from "./review-reading";
import {
  maxHandwritingLineBytes,
  maxHandwritingLines,
} from "./handwriting-limits";
export interface WrittenCrop {
  questionId: string;
  label: string;
  lines: Blob[];
}
async function transcribeBatch(lines: Blob[]) {
  const body = new FormData();
  for (const line of lines) {
    if (line.size > maxHandwritingLineBytes)
      throw Error("Un recorte de escritura excede el tamaño permitido.");
    body.append("line", line, "recorte.png");
  }

  for (let attempt = 0; ; attempt++) {
    const response = await fetch("/api/handwriting", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(115_000),
    });
    if ((response.status === 429 && attempt < 3) || (response.status === 503 && attempt === 0)) {
      await new Promise((resolve) =>
        setTimeout(resolve, 4000 * (attempt + 1) + Math.random() * 1000),
      );
      continue;
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok)
      throw Error(payload?.error ?? "No se pudo leer la escritura.");
    if (
      !Array.isArray(payload?.lines) ||
      payload.lines.length !== lines.length ||
      !payload.lines.every((line: unknown) => typeof line === "string")
    )
      throw Error("El lector devolvió una transcripción incompleta.");
    return (payload.lines as string[]).map((text, i) => ({ text, uncertain: payload.uncertain?.[i] === true }));
  }
}

export async function recognizeHandwriting(
  crops: WrittenCrop[],
  progress: (text: string) => void,
): Promise<WrittenText[]> {
  const source = crops.flatMap((crop) => crop.lines);
  const lines: { text: string; uncertain: boolean }[] = [];
  for (let offset = 0; offset < source.length; offset += maxHandwritingLines) {
    progress("Leyendo respuestas manuscritas en el servidor…");
    lines.push(
      ...(await transcribeBatch(
        source.slice(offset, offset + maxHandwritingLines),
      )),
    );
  }
  let offset = 0;
  return crops.map((crop) => {
    const detected = lines.slice(offset, offset + crop.lines.length);
    const text = detected.map(line => line.text).filter(Boolean).join("\n");
    offset += crop.lines.length;
    return {
      questionId: crop.questionId,
      label: crop.label,
      text,
      engine: "OCR del servidor",
      warning: text.trim()
        ? detected.some(line => line.uncertain) ? "Lectura parcial. Comprueba las palabras y cifras en la hoja." : undefined
        : "No se reconoció texto legible. Revisa la respuesta.",
    };
  });
}
