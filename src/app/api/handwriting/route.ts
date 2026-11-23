import { NextRequest, NextResponse } from "next/server";
import { authenticated } from "@/lib/supabase/server";
import {
  decodeHandwritingLine,
  readHandwritingLines,
} from "@/lib/handwriting-server";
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
        return Promise.all(lines.map(decodeHandwritingLine));
      })
      .catch(() => null);
    if (!images)
      return respond(
        { error: "Los recortes de escritura no son válidos." },
        400,
      );
    return respond({
      lines: await readHandwritingLines(images, request.signal),
    });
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
