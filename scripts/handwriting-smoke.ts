import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  decodeHandwritingLine,
  readHandwritingLines,
} from "../src/lib/handwriting-server";
import {
  createHandwritingQueue,
  HandwritingBusy,
} from "../src/lib/handwriting-queue";

async function main() {
  const acquire = createHandwritingQueue(4, 60_000);
  const signal = new AbortController().signal;
  const finish = await acquire("active", signal);
  const queued = [1, 2, 3].map(async (index) => {
    const release = await acquire(String(index), signal);
    release();
    return index;
  });
  await assert.rejects(acquire("overflow", signal), HandwritingBusy);
  await assert.rejects(acquire("active", signal), HandwritingBusy);
  finish();
  assert.deepEqual(await Promise.all(queued), [1, 2, 3]);
  const blocked = await acquire("active", signal);
  const cancelled = new AbortController();
  const waiting = acquire("cancelled", cancelled.signal);
  cancelled.abort();
  await assert.rejects(waiting, HandwritingBusy);
  blocked();
  const releasedAfterCancel = await acquire("cancelled", signal);
  releasedAfterCancel();
  console.log("Cola acotada, saturación y cancelación verificadas.");

  const sample = process.env.HANDWRITING_SMOKE_IMAGE;
  const bytes = sample
    ? await readFile(sample)
    : await fetch(
        "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/handwriting.jpg",
      ).then(async (response) => {
        if (!response.ok)
          throw Error("No se pudo obtener la muestra de TrOCR.");
        return Buffer.from(await response.arrayBuffer());
      });
  const png = await sharp(bytes)
    .resize({ width: 1000, withoutEnlargement: true })
    .png()
    .toBuffer();
  const image = await decodeHandwritingLine(
    new Blob([new Uint8Array(png)], { type: "image/png" }),
  );
  const [cold, warm] = await Promise.all(
    ["teacher-one", "teacher-two"].map(async (account) => {
      const release = await acquire(account, signal);
      try {
        return await readHandwritingLines([image]);
      } finally {
        release();
      }
    }),
  );
  assert.match(cold[0], /Brown.*commented/i);
  assert.deepEqual(cold, warm);
  console.log("Dos solicitudes simultáneas procesadas: " + cold[0]);
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
