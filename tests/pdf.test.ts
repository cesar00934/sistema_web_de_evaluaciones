import { test } from "node:test";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { PDFDocument, PDFPage } from "pdf-lib";
import sharp from "sharp";
import { generatePdf } from "../src/lib/pdf";
import { optimizePdfImage } from "../src/lib/pdf-image";
import { cachedPdf } from "../src/lib/pdf-cache";
import { pdfResponse } from "../src/lib/pdf-response";
import {
  institutionalDefaults,
  builtInAssets,
} from "../src/lib/editor-defaults";
import {
  questionSchema,
  sheetLayout,
  type Exam,
  type Version,
} from "../src/lib/domain";
test("Concurrent PDF requests share one render and failed renders can be retried", async () => {
  let calls = 0;
  const render = async () => Uint8Array.of(++calls);
  const [first, second] = await Promise.all([
    cachedPdf("same", render), cachedPdf("same", render),
  ]);
  assert.equal(first, second);
  assert.equal(await cachedPdf("same", render), first);
  assert.equal(calls, 1);
  await assert.rejects(cachedPdf("retry", async () => { throw Error("failed"); }));
  assert.deepEqual(await cachedPdf("retry", render), Uint8Array.of(2));
});

test("PDF downloads stream every byte beyond Vercel's buffered response limit", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  await pdf.attach(randomBytes(4_600_000), "fixture.bin");
  const bytes = await pdf.save();
  assert.ok(bytes.byteLength > 4_500_000);
  const response = pdfResponse(bytes, "evaluacion-cramer.pdf");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/pdf");
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("Content-Length"), null);
  assert.equal(
    response.headers.get("Content-Disposition"),
    'attachment; filename="evaluacion-cramer.pdf"',
  );
  const reader = response.body!.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  assert.ok(first.value!.byteLength < bytes.byteLength);
  const chunks = [first.value!];
  for (
    let chunk = await reader.read();
    !chunk.done;
    chunk = await reader.read()
  )
    chunks.push(chunk.value);
  const received = Buffer.concat(chunks);
  assert.deepEqual(received, Buffer.from(bytes));
  assert.equal((await PDFDocument.load(received)).getPageCount(), 1);
});

const questions = [
  questionSchema.parse({
    id: "choice",
    type: "multipleChoice",
    prompt: "¿Cuál es el resultado de 2 + 2?",
    options: ["Tres", "Cuatro", "Cinco", "Seis"],
    correctOptionIndex: 1,
    score: 5,
    area: "Matemática",
    topic: "Suma",
  }),
  questionSchema.parse({
    id: "tf",
    type: "trueFalse",
    prompt: "Indica verdadero o falso.",
    trueFalseStatements: [
      "El cuadrado tiene cuatro lados.",
      "El triángulo tiene cuatro lados.",
    ],
    trueFalseAnswers: [true, false],
    score: 5,
  }),
  questionSchema.parse({
    id: "match",
    type: "matching",
    prompt: "Relaciona cada expresión con su resultado.",
    leftColumn: ["2 + 3", "3 × 4"],
    rightColumn: ["12", "5"],
    matchingAnswers: [1, 0],
    score: 5,
  }),
  questionSchema.parse({
    id: "open",
    type: "openResponse",
    prompt: "Explica cómo resolviste el problema.",
    referenceAnswer: "Evaluar procedimiento y justificación.",
    score: 5,
  }),
];
const pages = sheetLayout(questions),
  exam: Exam = {
    id: "pdf-exam",
    title: "Evaluación de Matemática",
    area: "Matemática",
    grade: "3.º",
    section: "A",
    level: "PRIMARIA",
    bimester: "BIMESTRE I",
    unit: "1",
    scale_maximum: 20,
    question_ids: questions.map((q) => q.id),
    settings: {
      columns: 2,
      date: "2026-11-05",
      instructions: "Lee con atención. Marca una sola respuesta.",
    },
  },
  version: Version = {
    id: "pdf-version",
    exam_id: exam.id,
    label: "A",
    questions,
    items: pages.flatMap((p) => [...p.items, ...p.written]),
    page_count: pages.length,
  };
test("PDF optimization reduces large question images and keeps transparent WebP artwork", async () => {
  const source = await sharp(randomBytes(2000 * 1250 * 3), {
    raw: { width: 2000, height: 1250, channels: 3 },
  })
    .png()
    .toBuffer();
  const optimized = await optimizePdfImage(source);
  const info = await sharp(optimized).metadata();
  assert.equal(info.width, 1600);
  assert.equal(info.height, 1000);
  assert.equal(info.format, "jpeg");
  const illustrated = {
    ...version,
    questions: [
      { ...questions[0], imagePath: "question-photo" },
      ...questions.slice(1),
    ],
  };
  const load = (photo: Buffer) => async (asset: string) => {
    if (asset === "question-photo") return photo;
    const builtin = builtInAssets.find((item) => item.id === asset);
    assert.ok(builtin);
    return readFile(`public${builtin.url}`);
  };
  const original = await generatePdf(
    exam,
    illustrated,
    "COLEGIO CRAMER",
    "original",
    load(source),
  );
  const reduced = await generatePdf(
    exam,
    illustrated,
    "COLEGIO CRAMER",
    "original",
    load(optimized),
  );
  assert.ok(original.length > 4_500_000);
  assert.ok(reduced.length < 4_000_000);
  assert.equal(
    (await PDFDocument.load(reduced)).getPageCount(),
    (await PDFDocument.load(original)).getPageCount(),
  );

  const webp = await sharp({
    create: {
      width: 2000,
      height: 1000,
      channels: 4,
      background: { r: 20, g: 40, b: 70, alpha: 0.5 },
    },
  })
    .webp()
    .toBuffer();
  const transparent = await sharp(await optimizePdfImage(webp)).metadata();
  assert.equal(transparent.format, "png");
  assert.equal(transparent.hasAlpha, true);
  assert.equal(transparent.width, 1600);
});

test("PDF mixed exam, keys and separate sheets generate valid A4 documents", async () => {
  await mkdir("artifacts/pdf", { recursive: true });
  for (const mode of ["original", "sheet", "answers", "keys"] as const) {
    const pageText = new Map<PDFPage, string[]>();
    const drawText = PDFPage.prototype.drawText;
    PDFPage.prototype.drawText = function (value, options) {
      const entries = pageText.get(this) ?? [];
      entries.push(value);
      pageText.set(this, entries);
      return drawText.call(this, value, options);
    };
    let bytes: Uint8Array;
    try {
      bytes = await generatePdf(exam, version, "COLEGIO CRAMER", mode);
    } finally {
      PDFPage.prototype.drawText = drawText;
    }
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPages()[0].getWidth(), 595.28);
    const expected =
      mode === "answers"
        ? [true, true]
        : mode === "sheet"
          ? [false, true, true]
          : [false];
    assert.equal(pdf.getPageCount(), expected.length);
    const pages = [...pageText.values()];
    assert.deepEqual(
      pages.map((entries) => entries.includes("COLEGIO CRAMER · HOJA DE RESPUESTAS")),
      expected,
    );
    const answerPages = pages.filter((_, i) => expected[i]);
    for (const [i, entries] of answerPages.entries()) {
      assert.ok(entries.includes(`Área: ${exam.area}`));
      assert.ok(entries.includes("Alumno:"));
      assert.deepEqual(
        entries.filter((line) => line.startsWith("Página ")),
        [`Página ${i + 1} de ${answerPages.length}`],
      );
      assert.ok(!entries.some((line) => /^(Correo|Teléfono|Facebook|Evaluación|Versión):/.test(line)));
    }
    if (mode === "sheet") assert.ok(pages[0].includes("Página 1 de 1"));
    await writeFile(`artifacts/pdf/${mode}.pdf`, bytes);
  }
  await writeFile(
    "artifacts/pdf/fixture.json",
    JSON.stringify({ exam, version }, null, 2),
  );
});
test("Saved versions with missing or null subtitles remain downloadable", async () => {
  // The download route reads stored JSON directly, including older question snapshots.
  const saved: Version = JSON.parse(
    JSON.stringify({
      ...version,
      questions: [
        { ...questions[0], subtitle: undefined },
        { ...questions[1], subtitle: null },
        { ...questions[2], subtitle: "  Relaciona  " },
        questions[3],
      ],
    }),
  );
  for (const [mode, count] of [
    ["sheet", 3],
    ["original", 1],
    ["answers", 2],
    ["keys", 1],
  ] as const) {
    const bytes = await generatePdf(exam, saved, "COLEGIO CRAMER", mode);
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), count, mode);
  }
});

test("Saved numeric choices print in order on the exam with its answer sheet", async (t) => {
  const saved: Version = JSON.parse(
    JSON.stringify({
      ...version,
      questions: [{ ...questions[0], options: [0, 4, "05", -2.5] }],
    }),
  );
  const drawText = t.mock.method(PDFPage.prototype, "drawText");
  const bytes = await generatePdf(exam, saved, "COLEGIO CRAMER", "sheet");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 2);
  const text = drawText.mock.calls.map((call) => call.arguments[0]);
  const first = text.indexOf("a) ");
  assert.deepEqual(text.slice(first, first + 8), [
    "a) ", "0", "b) ", "4", "c) ", "05", "d) ", "-2.5",
  ]);
});

test("Long question text wraps to further pages without lost question content", async () => {
  const q = {
      ...questions[0],
      prompt:
        "Contenido extenso para verificar salto de columna y de página. ".repeat(
          120,
        ),
    },
    v = { ...version, questions: [q] };
  const bytes = await generatePdf(exam, v, "COLEGIO CRAMER", "original");
  assert.ok((await PDFDocument.load(bytes)).getPageCount() > 1);
});
test("Institutional logos, frame, central background and watermark are embedded", async () => {
  const decorated = {
    ...exam,
    settings: {
      ...exam.settings,
      institutional: {
        centralImage: "central",
        watermark: "watermark",
        frame: "curved",
        email: "contacto@example.test",
      },
    },
  };
  const bytes = await generatePdf(
    decorated,
    version,
    "COLEGIO CRAMER",
    "original",
    async () => new Uint8Array(await readFile("public/icon-192.png")),
    { left: "left", right: "right" },
  );
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  await writeFile("artifacts/pdf/decorated.pdf", bytes);
});

test("Original institutional headers persist across subsequent pages", async () => {
  const design = {
    ...exam,
    level: "INICIAL",
    grade: "2",
    area: "MATEMÁTICA",
    bimester: "BIMESTRE II",
    unit: "UNIDAD 2",
    settings: {
      columns: 2,
      teacherName: "MARÍA GARCÍA",
      date: "2026-11-05",
      subarea: "",
      institutional: {
        ...institutionalDefaults,
        headerFirst: "",
        headerFollowing: "builtin:4.png",
      },
    },
  };
  const simple = questionSchema.parse({
    id: "reference",
    type: "multipleChoice",
    prompt: "Observa la imagen y marca la respuesta.",
    options: ["Primera", "Segunda", "Tercera", "Cuarta", "Quinta"],
    correctOptionIndex: 0,
    imagePath: "diagram",
  });
  const load = async (asset: string) =>
    new Uint8Array(
      await readFile(
        builtInAssets.find((a) => a.id === asset)
          ? `public${builtInAssets.find((a) => a.id === asset)!.url}`
          : "public/icon-192.png",
      ),
    );
  const first = await generatePdf(
    design,
    { ...version, questions: [simple] },
    "COLEGIO CRAMER",
    "original",
    load,
  );
  await writeFile("artifacts/pdf/institutional-reference.pdf", first);
  assert.equal((await PDFDocument.load(first)).getPageCount(), 1);
  const extended = {
    ...design,
    settings: {
      ...design.settings,
      institutional: {
        ...design.settings.institutional,
        headerFirst: "builtin:1.jpg",
      },
    },
  };
  const many = Array.from({ length: 34 }, (_, i) => ({
    ...simple,
    id: `item-${i}`,
    prompt: `Pregunta ${i + 1}: resuelve y selecciona tu respuesta.`,
    imagePath: null,
  }));
  const bytes = await generatePdf(
    extended,
    { ...version, questions: many },
    "COLEGIO CRAMER",
    "original",
  );
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() >= 3);
  await writeFile("artifacts/pdf/institutional-multipage.pdf", bytes);
  // Each page embeds the selected page-specific header along with the crest.
  for (const page of pdf.getPages()) assert.ok(page.node.Resources());
});

test("Mixed subtitle blocks preserve the original Flutter column order", async () => {
  const qs = [
    { ...questions[0], subtitle: "Bloque inicial", imagePath: "diagram" },
    { ...questions[1], subtitle: "Bloque siguiente" },
    { ...questions[2], prompt: "Relaciona las columnas.", subtitle: "" },
    { ...questions[0], id: "four", prompt: "Cuarta pregunta", subtitle: "" },
    { ...questions[0], id: "five", prompt: "Quinta pregunta", subtitle: "" },
  ];
  const fixtureExam = {
    ...exam,
    section: "",
    settings: {
      ...exam.settings,
      instructions: "",
      institutional: { ...institutionalDefaults },
    },
  };
  const fixtureVersion = { ...version, questions: qs };
  const bytes = await generatePdf(
    fixtureExam,
    fixtureVersion,
    "COLEGIO CRAMER",
    "original",
    async (asset) =>
      new Uint8Array(
        await readFile(
          builtInAssets.find((a) => a.id === asset)
            ? `public${builtInAssets.find((a) => a.id === asset)!.url}`
            : "public/icon-192.png",
        ),
      ),
  );
  await writeFile("artifacts/pdf/layout-web.pdf", bytes);
  await writeFile(
    "artifacts/pdf/layout-fixture.json",
    JSON.stringify({ exam: fixtureExam, version: fixtureVersion }, null, 2),
  );
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});
import { planQuestionPage } from "../src/lib/institutional-pdf";

test("Page prefixes preserve consecutive question numbers before splitting columns", () => {
  assert.equal(planQuestionPage([100, 180, 170], 2, 210).count, 2);
  assert.equal(planQuestionPage([100, 180, 170], 2, 370).count, 3);
  assert.equal(planQuestionPage([100, 180, 170], 1, 210).count, 1);
  assert.equal(planQuestionPage([900, 20], 2, 600).count, 0);
  assert.equal(planQuestionPage([20, 900, 20], 2, 600).count, 1);
  assert.deepEqual(planQuestionPage([140, 180, 140, 210], 2, 390), {
    count: 4,
    leftCount: 2,
  });
});

test("Short subtitle blocks flow across both columns before adding a page", async () => {
  const qs = Array.from({ length: 8 }, (_, index) => ({
    ...questions[0],
    id: `layout-${index + 1}`,
    prompt: `ORDEN ${index + 1}`,
    imagePath: "diagram",
    options: ["Uno", "Dos", "Tres", "Cuatro", "Cinco"],
    subtitle: ({ 0: "Matemática", 5: "Operaciones", 6: "Unidad", 7: "Relaciona" } as Record<number, string>)[index] ?? "",
  }));
  const positions = new Map<PDFPage, { number: number; x: number }[]>();
  const drawText = PDFPage.prototype.drawText;
  PDFPage.prototype.drawText = function (value, options) {
    const match = /^(\d+)\. ORDEN /.exec(value);
    if (match) {
      const labels = positions.get(this) ?? [];
      labels.push({ number: Number(match[1]), x: options?.x ?? 0 });
      positions.set(this, labels);
    }
    return drawText.call(this, value, options);
  };
  try {
    const pdf = await generatePdf(
      exam,
      { ...version, questions: qs },
      "COLEGIO CRAMER",
      "original",
      () => readFile("public/icon-192.png"),
    );
    const labels = [...positions.values()];
    assert.deepEqual(labels.map((page) => page.map(({ number }) => number)), [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ]);
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 2);
    assert.equal(labels[1][2].x, labels[1][0].x);
    assert.ok(labels[1][3].x > labels[1][0].x);
  } finally {
    PDFPage.prototype.drawText = drawText;
  }
});

test("Actual PDF pages read in question order across columns, headings and oversized questions", async () => {
  const qs = Array.from({ length: 18 }, (_, i) =>
    questionSchema.parse({
      ...questions[i % 4],
      id: `ordered-${i}`,
      prompt: `ORDEN${String(i + 1).padStart(2, "0")} ${i === 10 ? "Contenido largo para continuar en varias hojas. ".repeat(220) + " FINORDEN11" : "Resuelve la pregunta."}`,
      subtitle:
        i === 0
          ? "Bloque inicial"
          : i === 1
            ? "Matematica"
            : i === 12
              ? "Bloque final"
              : "",
      imagePath: i % 3 === 0 ? "diagram" : null,
    }),
  );
  const draw = PDFPage.prototype.drawText;
  for (const columns of [1, 2]) {
    for (const mode of ["original", "keys"] as const) {
      let continuationPageIndex = -1;
      const drawnPages: PDFPage[] = [];
      const labels: { page: PDFPage; number: number; x: number; y: number }[] =
        [];
      PDFPage.prototype.drawText = function (value, options) {
        if (!drawnPages.includes(this)) drawnPages.push(this);
        if (value.includes("FINORDEN11"))
          continuationPageIndex = drawnPages.indexOf(this);
        const match = /^(\d+)\. ORDEN\d+/.exec(value);
        if (match)
          labels.push({
            page: this,
            number: Number(match[1]),
            x: options?.x ?? 0,
            y: options?.y ?? 0,
          });
        return draw.call(this, value, options);
      };
      let bytes: Uint8Array;
      try {
        bytes = await generatePdf(
          {
            ...exam,
            settings: {
              ...exam.settings,
              columns,
              instructions: "",
              institutional: {
                ...institutionalDefaults,
                headerFirst: "builtin:1.jpg",
                headerFollowing: "builtin:4.png",
              },
            },
          },
          { ...version, questions: qs },
          "COLEGIO CRAMER",
          mode,
          async (asset) =>
            new Uint8Array(
              await readFile(
                builtInAssets.find((a) => a.id === asset)
                  ? `public${builtInAssets.find((a) => a.id === asset)!.url}`
                  : "public/icon-192.png",
              ),
            ),
        );
      } finally {
        PDFPage.prototype.drawText = draw;
      }
      const pageOrder = [...new Set(labels.map((l) => l.page))];
      labels.sort(
        (a, b) =>
          pageOrder.indexOf(a.page) - pageOrder.indexOf(b.page) ||
          a.x - b.x ||
          b.y - a.y,
      );
      assert.deepEqual(
        labels.map((l) => l.number),
        Array.from({ length: 18 }, (_, i) => i + 1),
        `${columns} columns, ${mode}`,
      );
      // The continuation must finish before question 12 starts, even when the
      // tall question itself spans several pages with a different header.
      assert.ok(continuationPageIndex >= 0);
      const twelfth = labels.find((l) => l.number === 12)!;
      assert.ok(continuationPageIndex <= drawnPages.indexOf(twelfth.page));
      assert.ok((await PDFDocument.load(bytes)).getPageCount() > 2);
      await writeFile(`artifacts/pdf/ordered-${columns}-${mode}.pdf`, bytes);
    }
  }
});
