import {
  PDFDocument,
  rgb,
  type PDFPage,
  type PDFFont,
  type PDFImage,
} from "pdf-lib";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pdfFontBytes } from "./pdf-fonts";
import {
  geometry as G,
  type Exam,
  type Version,
  type Question,
} from "./domain";
import { institutionalDefaults, builtInAssets } from "./editor-defaults";
const border = rgb(56 / 255, 142 / 255, 60 / 255),
  gray = rgb(0.46, 0.46, 0.46),
  black = rgb(0, 0, 0);
const ascentRatios = new WeakMap<PDFFont, number>();
function ttfAscent(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let head = 0,
    hhea = 0;
  for (let i = 0; i < view.getUint16(4); i++) {
    const pos = 12 + i * 16,
      tag = String.fromCharCode(...bytes.subarray(pos, pos + 4));
    if (tag === "head") head = view.getUint32(pos + 8);
    if (tag === "hhea") hhea = view.getUint32(pos + 8);
  }
  return view.getInt16(hhea + 4) / view.getUint16(head + 18);
}
function textAscent(font: PDFFont, size: number) {
  // Match Dart PDF's hhea ascent; pdf-lib's descender:false uses unscaled font units.
  return ascentRatios.has(font)
    ? ascentRatios.get(font)! * size
    : (font.heightAtSize(size) * 1900) / 2400;
}
export function wrapText(
  value: string,
  font: PDFFont,
  size: number,
  width: number,
) {
  const lines: string[] = [];
  for (const p of value.replaceAll("\r", "").split("\n")) {
    let line = "";
    for (const word of p.split(/\s+/)) {
      const chars =
        font.widthOfTextAtSize(word, size) > width ? [...word] : [word];
      for (const part of chars) {
        const sep = chars.length > 1 ? "" : line ? " " : "";
        if (line && font.widthOfTextAtSize(line + sep + part, size) > width) {
          lines.push(line);
          line = part;
        } else line += sep + part;
      }
    }
    lines.push(line);
  }
  return lines;
}
function frame(
  page: PDFPage,
  x: number,
  top: number,
  width: number,
  height: number,
  style: string,
) {
  if (style === "none") return;
  const common = {
    borderColor: border,
    borderWidth: 1.2,
    ...(style === "dotted" ? { borderDashArray: [2, 2] } : {}),
  };
  if (style === "curved") {
    const r = 8;
    page.drawSvgPath(
      `M ${r} 0 H ${width - r} Q ${width} 0 ${width} ${r} V ${height - r} Q ${width} ${height} ${width - r} ${height} H ${r} Q 0 ${height} 0 ${height - r} V ${r} Q 0 0 ${r} 0 Z`,
      { x, y: G.height - top, ...common },
    );
  } else
    page.drawRectangle({
      x,
      y: G.height - top - height,
      width,
      height,
      ...common,
    });
}
type TextOp = {
  kind: "text";
  x: number;
  top: number;
  height: number;
  text: string;
  font: PDFFont;
  size: number;
  color?: ReturnType<typeof rgb>;
};
type ImageOp = {
  kind: "image";
  x: number;
  top: number;
  height: number;
  width: number;
  image: PDFImage;
};
type LineOp = {
  kind: "line";
  x: number;
  top: number;
  height: number;
  width: number;
};
type Op = TextOp | ImageOp | LineOp;
export async function renderInstitutionalQuestions(
  pdf: PDFDocument,
  exam: Exam,
  version: Version,
  regular: PDFFont,
  loadImage: ((p: string) => Promise<Uint8Array>) | undefined,
  answers: boolean,
) {
  const decoration: Record<string, unknown> = {
    ...institutionalDefaults,
    ...((exam.settings.institutional as Record<string, unknown>) ?? {}),
  };
  const style = String(decoration.frame),
    columns = exam.settings.columns === 1 ? 1 : 2,
    margin = 25,
    outerWidth = G.width - 50,
    innerWidth = outerWidth - 16,
    cellWidth = (innerWidth - (columns - 1) * 10) / columns;
  const [cambriaBytes, italicBytes, robotoBytes] = await Promise.all(
    ["CAMBRIAB.TTF", "CAMBRIAI.TTF", "Roboto-Regular.ttf"].map((name) =>
      pdfFontBytes(name),
    ),
  );
  const bold = await pdf.embedFont(cambriaBytes, { subset: true }),
    italic = await pdf.embedFont(italicBytes, { subset: true });
  ascentRatios.set(bold, ttfAscent(cambriaBytes));
  ascentRatios.set(italic, ttfAscent(italicBytes));
  ascentRatios.set(regular, ttfAscent(robotoBytes));
  const images = new Map<string, Promise<PDFImage>>();
  async function image(asset: unknown) {
    if (typeof asset !== "string" || !asset) return null;
    let pending = images.get(asset);
    if (!pending) {
      pending = embedImage(asset);
      images.set(asset, pending);
    }
    return pending;
  }
  async function embedImage(asset: string) {
    const builtin = builtInAssets.find((a) => a.id === asset);
    if (!loadImage && !builtin)
      throw Error("No se pudo cargar una imagen institucional");
    const bytes = loadImage
      ? await loadImage(asset)
      : new Uint8Array(
          await readFile(path.join(process.cwd(), "public", builtin!.url)),
        );
    let embedded: PDFImage;
    try {
      embedded = await pdf.embedPng(bytes);
    } catch {
      embedded = await pdf.embedJpg(bytes);
    }
    return embedded;
  }
  const [first, following, central, watermark] = await Promise.all([
    image(decoration.headerFirst || decoration.logoLeft),
    image(decoration.headerFollowing || decoration.logoRight),
    decoration.centralImage === "builtin:fc.png"
      ? null
      : image(decoration.centralImage),
    image(decoration.watermark),
  ]);
  // The bundled print asset contains the original PNG and its alpha mask,
  // already compressed as PDF objects so a cold function can copy them directly.
  const bundledCrest =
    decoration.centralImage === "builtin:fc.png"
      ? (
          await pdf.embedPdf(
            await readFile(
              path.join(process.cwd(), "public/institutional/fc-print.pdf"),
            ),
            [0],
          )
        )[0]
      : null;
  const text = (
    page: PDFPage,
    value: string,
    x: number,
    top: number,
    size = 10,
    font = regular,
    color = black,
  ) =>
    page.drawText(value, {
      x,
      y: G.height - top - textAscent(font, size),
      font,
      size,
      color,
    });
  function fitText(
    page: PDFPage,
    value: string,
    x: number,
    top: number,
    width: number,
    size = 10,
    font = regular,
  ) {
    let s = size;
    while (s > 7 && font.widthOfTextAtSize(value, s) > width) s -= 0.25;
    if (font.widthOfTextAtSize(value, s) > width)
      throw Error(
        "Un dato del encabezado es demasiado largo. Reduce su texto.",
      );
    text(page, value, x, top, s, font);
  }
  function drawContained(
    page: PDFPage,
    img: PDFImage,
    x: number,
    top: number,
    width: number,
    height: number,
  ) {
    const scale = Math.min(width / img.width, height / img.height);
    page.drawImage(img, {
      x: x + (width - img.width * scale) / 2,
      y: G.height - top - (height + img.height * scale) / 2,
      width: img.width * scale,
      height: img.height * scale,
    });
  }
  function backgrounds(page: PDFPage) {
    if (bundledCrest) {
      page.drawPage(bundledCrest, {
        x: (G.width - 400) / 2,
        y: G.height - 675,
        width: 400,
        height: 400,
        opacity: 0.13,
      });
    } else if (central) {
      const width = 400,
        height = (central.height / central.width) * width;
      page.drawImage(central, {
        x: (G.width - width) / 2,
        y: G.height - 275 - height,
        width,
        height,
        opacity: 0.13,
      });
    }
    if (watermark) {
      const width = 200,
        height = (watermark.height / watermark.width) * width;
      page.drawImage(watermark, {
        x: G.width - 35 - width,
        y: 42,
        width,
        height,
        opacity: 0.4,
      });
    }
  }
  function metadata(page: PDFPage, top: number) {
    const rows = [
      [
        ["Nivel: ", exam.level],
        ["Área: ", exam.area],
        ["Bimestre: ", exam.bimester],
      ],
      [
        [
          "Grado: ",
          exam.grade + (exam.section ? ` · Sección: ${exam.section}` : ""),
        ],
        ["Sub-área: ", String(exam.settings.subarea ?? "")],
        ["Fecha: ", formatDate(String(exam.settings.date ?? ""))],
      ],
      [
        ["Docente: ", String(exam.settings.teacherName ?? "")],
        ["Unidad: ", exam.unit],
        ["", ""],
      ],
    ];
    const rowHeight = bold.heightAtSize(10);
    const height = 28 + 3 * rowHeight;
    frame(page, margin, top, outerWidth, height, style);
    rows.forEach((row, r) =>
      row.forEach(([label, value], c) => {
        const x = margin + 12 + (c * (outerWidth - 16)) / 3,
          y = top + 8 + r * (rowHeight + 4);
        fitText(page, label, x, y, (outerWidth - 16) / 3 - 8, 10, bold);
        const labelWidth = bold.widthOfTextAtSize(label, 10);
        fitText(
          page,
          value,
          x + labelWidth,
          y,
          (outerWidth - 16) / 3 - labelWidth - 8,
          10,
          italic,
        );
      }),
    );
    return top + height;
  }
  const questionPages: PDFPage[] = [];
  let page: PDFPage,
    bodyTop = 0,
    cursor = 0,
    bodyBottom = 0;
  async function newPage() {
    if (page) finishFrame();
    page = pdf.addPage([G.width, G.height]);
    questionPages.push(page);
    backgrounds(page);
    const n = questionPages.length;
    let y = 25;
    if (n === 1 && first) {
      drawContained(page, first, margin, y, outerWidth, 150);
      y += 150;
    }
    y += 10;
    if (n === 1) y = metadata(page, y);
    y += 10;
    if (n === 1) {
      const student = String(exam.settings.studentName ?? ""),
        label = String(decoration.studentLabel ?? "Apellidos y nombres");
      const studentHeight = 16 + bold.heightAtSize(10);
      frame(page, margin, y, outerWidth, studentHeight, style);
      const lw = bold.widthOfTextAtSize(label + ": ", 10);
      text(page, label + ": ", margin + 8, y + 8, 10, bold);
      if (student)
        fitText(
          page,
          student,
          margin + 8 + lw,
          y + 8,
          outerWidth - lw - 20,
          10,
          italic,
        );
      else
        page.drawLine({
          start: { x: margin + 8 + lw, y: G.height - y - 18 },
          end: { x: G.width - margin - 8, y: G.height - y - 18 },
          thickness: 0.5,
          color: black,
        });
      y += studentHeight;
      const instructions = String(exam.settings.instructions ?? "").trim();
      if (instructions) {
        const wrapped = wrapText(instructions, regular, 10, outerWidth - 16),
          height =
            16 +
            bold.heightAtSize(10) +
            4 +
            wrapped.length * regular.heightAtSize(10);
        y += 10;
        if (y + height > 720)
          throw Error(
            "Las indicaciones son demasiado largas para la primera página.",
          );
        frame(page, margin, y, outerWidth, height, style);
        text(page, "INDICACIONES:", margin + 8, y + 8, 10, bold);
        wrapped.forEach((l, i) =>
          text(
            page,
            l,
            margin + 8,
            y + 8 + bold.heightAtSize(10) + 4 + i * regular.heightAtSize(10),
            10,
          ),
        );
        y += height;
      }
    }
    if (n > 1 && following) {
      drawContained(page, following, margin, y, outerWidth, 150);
      y += 150;
    }
    y += 10;
    bodyTop = y;
    cursor = y + 8;
    bodyBottom = cursor;
  }
  function finishFrame() {
    if (bodyBottom > bodyTop + 8)
      frame(page, margin, bodyTop, outerWidth, bodyBottom - bodyTop + 8, style);
  }
  async function questionOps(
    q: Question,
    index: number,
    x: number,
  ): Promise<{ ops: Op[]; height: number }> {
    let y = 8;
    const ops: Op[] = [];
    const put = (value: string, size = 10, font = regular, color = black) => {
      for (const line of wrapText(value, font, size, cellWidth - 16)) {
        ops.push({
          kind: "text",
          x: x + 8,
          top: y,
          height: font.heightAtSize(size),
          text: line,
          font,
          size,
          color,
        });
        y += font.heightAtSize(size);
      }
    };
    put(`${index + 1}. ${q.prompt}`, 12);
    y += 4;
    if (q.imagePath) {
      const img = await image(q.imagePath);
      if (img) {
        y += 6;
        const scale = Math.min((cellWidth - 16) / img.width, 80 / img.height),
          w = img.width * scale,
          h = img.height * scale;
        ops.push({
          kind: "image",
          x: x + (cellWidth - w) / 2,
          top: y + (80 - h) / 2,
          width: w,
          height: h,
          image: img,
        });
        y += 86;
      }
    }
    if (q.type === "multipleChoice") {
      q.options.forEach((o, i) => {
        const label = `${String.fromCharCode(97 + i)}) `,
          labelWidth = regular.widthOfTextAtSize(label, 10),
          lineHeight = regular.heightAtSize(10);
        ops.push({
          kind: "text",
          x: x + 8,
          top: y,
          height: lineHeight,
          text: label,
          font: regular,
          size: 10,
        });
        // Older saved versions can contain numeric choices, including zero.
        for (const line of wrapText(
          String(o),
          regular,
          10,
          cellWidth - 16 - labelWidth,
        )) {
          ops.push({
            kind: "text",
            x: x + 8 + labelWidth,
            top: y,
            height: lineHeight,
            text: line,
            font: regular,
            size: 10,
          });
          y += lineHeight;
        }
        y += 2;
      });
      if (answers) {
        y += 4;
        put(
          `Respuesta: ${String.fromCharCode(97 + (q.correctOptionIndex ?? 0))}`,
          9,
          bold,
          border,
        );
      }
    }
    if (q.type === "trueFalse") {
      q.trueFalseStatements.forEach((s, i) => {
        const label = `${i + 1}. `,
          labelWidth = regular.widthOfTextAtSize(label, 10),
          lineHeight = regular.heightAtSize(10);
        const answer = answers
          ? `(${q.trueFalseAnswers[i] ? "V" : "F"})`
          : "(   )";
        y += 2;
        ops.push({
          kind: "text",
          x: x + 8,
          top: y,
          height: lineHeight,
          text: label,
          font: regular,
          size: 10,
        });
        ops.push({
          kind: "text",
          x: x + cellWidth - 8 - regular.widthOfTextAtSize(answer, 10),
          top: y,
          height: lineHeight,
          text: answer,
          font: regular,
          size: 10,
          color: answers ? border : black,
        });
        for (const line of wrapText(
          s,
          regular,
          10,
          cellWidth - 16 - labelWidth - 60,
        )) {
          ops.push({
            kind: "text",
            x: x + 8 + labelWidth,
            top: y,
            height: lineHeight,
            text: line,
            font: regular,
            size: 10,
          });
          y += lineHeight;
        }
        y += 2;
      });
    }
    if (q.type === "matching") {
      const col = (cellWidth - 26) / 2,
        start = y;
      const rightOps: Op[] = [];
      for (const [i, s] of ["Columna B:", ...q.rightColumn].entries()) {
        for (const l of wrapText(
          i === 0 ? s : `${String.fromCharCode(96 + i)}) ${s}`,
          regular,
          i === 0 ? 10 : 9,
          col,
        )) {
          rightOps.push({
            kind: "text",
            x: x + 18 + col,
            top: y,
            height: regular.heightAtSize(i === 0 ? 10 : 9),
            text: l,
            font: regular,
            size: i === 0 ? 10 : 9,
          });
          y += regular.heightAtSize(i === 0 ? 10 : 9);
        }
        if (i > 0) y += 2;
      }
      y = start;
      for (const [i, s] of ["Columna A:", ...q.leftColumn].entries()) {
        for (const l of wrapText(
          i === 0 ? s : `${i}. ${s}`,
          regular,
          i === 0 ? 10 : 9,
          col,
        )) {
          ops.push({
            kind: "text",
            x: x + 8,
            top: y,
            height: regular.heightAtSize(i === 0 ? 10 : 9),
            text: l,
            font: regular,
            size: i === 0 ? 10 : 9,
          });
          y += regular.heightAtSize(i === 0 ? 10 : 9);
        }
        if (i > 0) y += 2;
      }
      const leftHeight = y;
      ops.push(...rightOps);
      y = Math.max(leftHeight, ...rightOps.map((o) => o.top + o.height), start);
      if (answers) {
        y += 4;
        put(
          "Relaciones: " +
            q.matchingAnswers
              .map((v, i) => `${i + 1}-${String.fromCharCode(97 + v)}`)
              .join(", "),
          9,
          bold,
          border,
        );
      }
    }
    if (q.type === "openResponse") {
      y += answers ? 40 : 6;
      put(
        answers ? `Respuesta: ${q.referenceAnswer}` : "Respuesta:",
        9,
        bold,
        answers ? border : black,
      );
      if (!answers) {
        for (let row = 0; row < 3; row++) {
          const left = row === 0 ? 65 : 8;
          if (row > 0) y += 17;
          ops.push({
            kind: "line",
            x: x + left,
            top: y - 3,
            height: 1,
            width: cellWidth - 15 - left,
          });
        }
      }
    }
    return { ops, height: y + 8 };
  }
  await newPage();
  async function writeRow(ops: Op[], height: number) {
    let offset = 0;
    while (offset < height) {
      const contentBottom =
        G.height - 5 - 8 - 12 - regular.heightAtSize(8) - 10 - 8;
      let available = contentBottom - cursor;
      if (
        height - offset > available &&
        cursor > bodyTop + 8 &&
        height - offset <= contentBottom - bodyTop - 8
      ) {
        await newPage();
        available = contentBottom - cursor;
      }
      let take = Math.min(height - offset, available);
      let previous = -1;
      while (previous !== take) {
        previous = take;
        for (const op of ops)
          if (
            op.top >= offset &&
            op.top < offset + take &&
            op.top + op.height > offset + take
          )
            take = Math.min(take, op.top - offset);
      }
      if (take < 12 && take < height - offset) {
        await newPage();
        continue;
      }
      for (const op of ops) {
        if (op.top < offset || op.top + op.height > offset + take + 0.01)
          continue;
        const top = cursor + op.top - offset;
        if (op.kind === "text")
          text(
            page,
            op.text,
            margin + 8 + op.x,
            top,
            op.size,
            op.font,
            op.color,
          );
        else if (op.kind === "image")
          page.drawImage(op.image, {
            x: margin + 8 + op.x,
            y: G.height - top - op.height,
            width: op.width,
            height: op.height,
          });
        else
          page.drawLine({
            start: { x: margin + 8 + op.x, y: G.height - top },
            end: { x: margin + 8 + op.x + op.width, y: G.height - top },
            thickness: 0.5,
            color: black,
          });
      }
      cursor += take;
      bodyBottom = cursor;
      offset += take;
      if (offset < height) await newPage();
    }
  }
  const contentBottom =
    G.height - 5 - 8 - 12 - regular.heightAtSize(8) - 10 - 8;
  function subtitleRow(subtitle: string, width: number) {
    const lines = subtitle ? wrapText(subtitle, bold, 11, width) : [];
    const lineHeight = bold.heightAtSize(11);
    return {
      ops: lines.map((line, i): Op => ({
        kind: "text",
        x: 8,
        top: 16 + i * lineHeight,
        height: lineHeight,
        text: line,
        font: bold,
        size: 11,
      })),
      height: lines.length ? 27 + lines.length * lineHeight : 0,
    };
  }

  // A section heading stays with its first question, including in the right column.
  const measured: { ops: Op[]; height: number }[] = [];
  let subtitle = "";
  for (let i = 0; i < version.questions.length; i += 4) {
    const batch = version.questions.slice(i, i + 4);
    const questions = await Promise.all(
      batch.map((question, index) => questionOps(question, i + index, 0)),
    );
    for (const [index, question] of questions.entries()) {
      const nextSubtitle = batch[index].subtitle?.trim() ?? "";
      if (!nextSubtitle || nextSubtitle === subtitle) {
        measured.push(question);
        continue;
      }
      subtitle = nextSubtitle;
      if (i + index === 0) {
        const heading = subtitleRow(subtitle, innerWidth - 16);
        await writeRow(heading.ops, heading.height);
        measured.push(question);
        continue;
      }
      const heading = subtitleRow(subtitle, cellWidth - 16);
      measured.push({
        ops: [
          ...heading.ops,
          ...question.ops.map((op) => ({
            ...op,
            top: op.top + heading.height,
          })),
        ],
        height: heading.height + question.height,
      });
    }
  }

  let start = 0;
  while (start < measured.length) {
    const remaining = measured.slice(start);
    const plan = planQuestionPage(
      remaining.map(({ height }) => height),
      columns,
      contentBottom - cursor,
    );
    if (!plan.count) {
      if (cursor > bodyTop + 8) {
        await newPage();
        continue;
      }
      // A question taller than the usable page continues before later questions.
      await writeRow(remaining[0].ops, remaining[0].height + 10);
      start++;
      continue;
    }

    const columnTop = cursor;
    for (const question of remaining.slice(0, plan.leftCount))
      await writeRow(question.ops, question.height + 10);
    const leftBottom = cursor;
    if (plan.leftCount < plan.count) {
      cursor = columnTop;
      for (const question of remaining.slice(plan.leftCount, plan.count)) {
        const ops = question.ops.map((op) => ({
          ...op,
          x: op.x + cellWidth + 10,
        }));
        await writeRow(ops, question.height + 10);
      }
    }
    cursor = Math.max(leftBottom, cursor);
    bodyBottom = cursor;
    start += plan.count;
    if (start < measured.length) await newPage();
  }
  finishFrame();
  return questionPages;
}
function formatDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value.split("-").reverse().join("-")
    : value;
}
export function drawInstitutionalFooters(
  pdf: PDFDocument,
  exam: Exam,
  font: PDFFont,
) {
  const d = {
    ...institutionalDefaults,
    ...((exam.settings.institutional as Record<string, unknown>) ?? {}),
  };
  if (d.showFooter === false) return;
  const pages = pdf.getPages();
  for (const [i, p] of pages.entries()) {
    const footerTop = G.height - 5 - 8 - 12 - font.heightAtSize(8);
    p.drawLine({
      start: { x: 25, y: G.height - footerTop },
      end: { x: G.width - 25, y: G.height - footerTop },
      color: border,
      thickness: 1,
    });
    const label = String(d.footerPageLabel ?? "Página {pagina} de {total}")
      .replaceAll("{pagina}", String(i + 1))
      .replaceAll("{total}", String(pages.length));
    let size = 8;
    const values = [
      `Correo: ${String(d.email ?? "")}`,
      `Teléfono: ${String(d.phone ?? "")}`,
      `Facebook: ${String(d.facebook ?? "")}`,
    ];
    while (
      size > 5 &&
      values.reduce((n, v) => n + font.widthOfTextAtSize(v, size), 0) +
        40 +
        font.widthOfTextAtSize(label, size) >
        G.width - 74
    )
      size -= 0.25;
    let x = 37;
    for (const value of values) {
      p.drawText(value, {
        x,
        y: G.height - footerTop - 6 - textAscent(font, size),
        font,
        size,
        color: gray,
      });
      x += font.widthOfTextAtSize(value, size) + 20;
    }
    p.drawText(label, {
      x: G.width - 37 - font.widthOfTextAtSize(label, size),
      y: G.height - footerTop - 6 - textAscent(font, size),
      font,
      size,
      color: gray,
    });
  }
}

/** Largest consecutive prefix that fits, read down the left column and then the right. */
export function planQuestionPage(
  heights: readonly number[],
  columns: number,
  available: number,
) {
  const totals = [0];
  for (const height of heights)
    totals.push(totals[totals.length - 1] + height + 10);

  for (let count = heights.length; count > 0; count--) {
    if (columns !== 2) {
      if (totals[count] <= available) return { count, leftCount: count };
      continue;
    }
    if (totals[count] <= available)
      return { count, leftCount: Math.ceil(count / 2) };
    if (totals[count] > 2 * available) continue;
    for (let split = count - 1; split > 0; split--) {
      if (
        totals[split] <= available &&
        totals[count] - totals[split] <= available
      )
        return { count, leftCount: split };
    }
  }
  return { count: 0, leftCount: 0 };
}
