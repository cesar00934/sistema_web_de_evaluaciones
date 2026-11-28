import { NextRequest, NextResponse } from "next/server";
import { authenticated } from "@/lib/supabase/server";
import { repetitiveReading } from "@/lib/review-reading";
import sharp from "sharp";
import { readSpanishLine } from "@/lib/spanish-ocr.mjs";
import {
  createHandwritingQueue,
  HandwritingBusy,
} from "@/lib/handwriting-queue";
import {
  maxHandwritingBodyBytes,
  maxHandwritingLineBytes,
  maxHandwritingLines,
} from "@/lib/handwriting-limits";

export const runtime = "nodejs";
export const maxDuration = 120;
const acquire = createHandwritingQueue();

function respond(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      ...(status === 429 ? { "Retry-After": "4" } : {}),
    },
  });
}

async function readForm(request: Request, contentType: string) {
  const reader = request.body?.getReader();
  if (!reader) throw Error("No se enviaron recortes.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxHandwritingBodyBytes) {
        await reader.cancel();
        throw Error("Los recortes exceden el tamaño permitido.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(bytes, {
    headers: { "Content-Type": contentType },
  }).formData();
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin)
    return respond({ error: "Origen no autorizado." }, 403);
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data;"))
    return respond({ error: "Formato de solicitud inválido." }, 415);
  if (Number(request.headers.get("content-length")) > maxHandwritingBodyBytes)
    return respond({ error: "Los recortes exceden el tamaño permitido." }, 413);

  const session = await authenticated().catch(() => null);
  if (!session)
    return respond(
      { error: "Vuelve a iniciar sesión para usar el lector." },
      401,
    );

  let release: (() => void) | undefined;
  try {
    release = await acquire(session.user.id, request.signal);
    const images = await readForm(request, contentType)
      .then(async (form) => {
        const lines = form.getAll("line");
        if (
          !lines.length ||
          lines.length > maxHandwritingLines ||
          !lines.every(
            (file): file is File =>
              file instanceof File &&
              file.type === "image/png" &&
              file.size > 0 &&
              file.size <= maxHandwritingLineBytes,
          )
        )
          throw Error("Recortes inválidos.");
        return Promise.all(lines.map(async (file) => {
          const source = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 1_000_000 });
          const meta = await source.metadata();
          if (meta.format !== "png" || (meta.pages ?? 1) !== 1) throw Error("PNG inválido");
          return source.flatten({ background: "#fff" }).resize({ height: 80, width: 2000, fit: "inside" }).png().toBuffer();
        }));
      })
      .catch(() => null);
    if (!images)
      return respond(
        { error: "Los recortes de escritura no son válidos." },
        400,
      );
    const lines: string[] = [];
    const uncertain: boolean[] = [];
    for (const png of images) {
      request.signal.throwIfAborted();
      const fast = await readSpanishLine(png);
      let text = fast.confidence >= 45 ? fast.text : "";
      if (!text && process.env.HANDWRITING_MODEL_CACHE_DIR) {
        try {
          const { decodeHandwritingLine, readHandwritingLines } = await import("@/lib/handwriting-server");
          const image = await decodeHandwritingLine(new Blob([new Uint8Array(png)]));
          text = (await readHandwritingLines([image], request.signal))[0] || text;
        } catch {
          console.warn("Handwriting fallback unavailable");
        }
      }
      lines.push(repetitiveReading(text) ? "" : text);
      uncertain.push(fast.confidence < 70 || !lines.at(-1));
    }
    return respond({ lines, uncertain });
  } catch (error) {
    if (error instanceof HandwritingBusy)
      return respond({ error: error.message }, 429);
    return respond(
      {
        error:
          "El lector no está disponible. La respuesta queda para revisión.",
      },
      503,
    );
  } finally {
    release?.();
  }
}
