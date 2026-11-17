import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { sheetLayout, geometry as G, type Exam, type Version } from "./domain";
import {
  renderInstitutionalQuestions,
  drawInstitutionalFooters,
} from "./institutional-pdf";
export type PdfMode =
  "original" | "sheet" | "answers" | "keys";
const green = rgb(0.03, 0.49, 0.44),
  black = rgb(0, 0, 0);
function lines(text: string, font: PDFFont, size: number, width: number) {
  const result: string[] = [];
  for (const paragraph of text.replaceAll("\r", "").split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (font.widthOfTextAtSize(word, size) > width) {
        if (line) {
          result.push(line);
          line = "";
        }
        let part = "";
        for (const ch of word) {
          if (font.widthOfTextAtSize(part + ch, size) > width) {
            result.push(part);
            part = "";
          }
          part += ch;
        }
        line = part;
        continue;
      }
      if (line && font.widthOfTextAtSize(line + " " + word, size) > width) {
        result.push(line);
        line = word;
      } else line += (line ? " " : "") + word;
    }
    result.push(line);
  }
  return result;
}
export async function generatePdf(
  exam: Exam,
  version: Version,
  institution = "COLEGIO CRAMER",
  mode: PdfMode = "original",
  loadImage?: (path: string) => Promise<Uint8Array>,
  logos?: { left?: string; right?: string },
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(
      await readFile(
        path.join(process.cwd(), "public/fonts/Roboto-Regular.ttf"),
      ),
      { subset: true },
    ),
    bold = await pdf.embedFont(
      await readFile(path.join(process.cwd(), "public/fonts/Roboto-Bold.ttf")),
      { subset: true },
    );
  function text(
    page: PDFPage,
    value: string,
    x: number,
    top: number,
    size = 10,
    font = regular,
  ) {
    page.drawText(value, {
      x,
      y: G.height - top - size,
      font,
      size,
      color: black,
    });
  }
  function centerText(
    page: PDFPage,
    value: string,
    top: number,
    size: number,
    font = regular,
  ) {
    const x = (G.width - font.widthOfTextAtSize(value, size)) / 2;
    text(page, value, x, top, size, font);
  }
  function fitLine(value: string, font: PDFFont, size: number, width: number) {
    const line = value.replace(/\s+/g, " ").trim();
    if (font.widthOfTextAtSize(line, size) <= width) return line;
    const characters = Array.from(line);
    while (font.widthOfTextAtSize(`${characters.join("")}…`, size) > width)
      characters.pop();
    return `${characters.join("").trimEnd()}…`;
  }
  async function qr(
    page: PDFPage,
    pageNumber: number,
    x = 447,
    top = 75,
    size = 84,
  ) {
    const png = await QRCode.toBuffer(
      `CE1|${exam.id}|${version.id}|${pageNumber}`,
      { errorCorrectionLevel: "M", margin: 2, width: 300 },
    );
    const img = await pdf.embedPng(png);
    page.drawImage(img, {
      x,
      y: G.height - top - size,
      width: size,
      height: size,
    });
  }
  if (logos?.left || logos?.right)
    exam = {
      ...exam,
      settings: {
        ...exam.settings,
        institutional: {
          ...((exam.settings.institutional as Record<string, unknown>) ?? {}),
          ...(logos.left ? { logoLeft: logos.left } : {}),
          ...(logos.right ? { logoRight: logos.right } : {}),
        },
      },
    };
  if (mode !== "answers") {
    await renderInstitutionalQuestions(
      pdf,
      exam,
      version,
      regular,
      loadImage,
      mode === "keys",
    );
    drawInstitutionalFooters(pdf, exam, regular);
  }
  if (mode === "answers" || mode === "sheet") {
    const layouts = sheetLayout(version.questions);
    for (const layout of layouts) {
      const page = pdf.addPage([G.width, G.height]);
      for (const [x, y] of [
        [32, 32],
        [G.width - 45, 32],
        [G.width - 45, G.height - 45],
        [32, G.height - 45],
      ])
        page.drawRectangle({
          x,
          y: G.height - y - 13,
          width: 13,
          height: 13,
          color: black,
        });
      centerText(
        page,
        fitLine(`${institution} · HOJA DE RESPUESTAS`, bold, 14, G.width - 110),
        54,
        14,
        bold,
      );
      const fields = [
        `Área: ${exam.area || "—"}`,
        `Grado: ${exam.grade || "—"} · Sección: ${exam.section || "—"}`,
        `Bimestre: ${exam.bimester || "—"}`,
      ];
      fields.forEach((field, index) =>
        text(page, fitLine(field, regular, 10, 360), 65, 89 + index * 18),
      );
      const studentLabel = "Alumno:";
      text(page, studentLabel, 65, 168, 10, bold);
      page.drawLine({
        start: {
          x: 65 + bold.widthOfTextAtSize(studentLabel, 10) + 7,
          y: G.height - 180,
        },
        end: { x: G.width - 65, y: G.height - 180 },
        thickness: 0.6,
        color: black,
      });
      await qr(page, layout.pageNumber, 447, 83, 84);
      layout.items.forEach((item, row) => {
        const top = G.firstY + row * G.row;
        text(page, `${item.label}.`, 70, top - 7, 10, bold);
        for (let o = 0; o < item.optionCount; o++) {
          const x = G.firstX + o * G.option;
          text(
            page,
            item.type === "trueFalse"
              ? o === 0
                ? "V"
                : "F"
              : String.fromCharCode(65 + o),
            x - 20,
            top - 7,
            10,
          );
          page.drawCircle({
            x,
            y: G.height - top,
            size: 6.5,
            borderColor: black,
            borderWidth: 0.8,
          });
        }
      });
      layout.written.forEach((item) => {
        const top = item.top!;
        const ls = lines(`${item.label}. ${item.prompt}`, bold, 10, 465);
        if (ls.length > 2)
          throw Error(
            `Enunciado ${item.label}: excede dos líneas en hoja escrita. Reduce el enunciado o su subtítulo.`,
          );
        ls.forEach((l, i) => text(page, l, 65, top + i * 12, 10, bold));
        text(page, "Escribe tu respuesta:", 65, top + 28, 9);
        for (let line = 0; line < 4; line++)
          page.drawLine({
            start: { x: 65, y: G.height - top - 45 - line * 19 },
            end: { x: 530, y: G.height - top - 45 - line * 19 },
            thickness: 0.5,
            color: rgb(0.6, 0.6, 0.6),
          });
      });
      centerText(page, `Página ${layout.pageNumber} de ${layouts.length}`, 822, 9);
    }
  }
  pdf.setTitle(`${institution} - ${exam.title}`);
  pdf.setAuthor(institution);
  return pdf.save();
}
export async function reportPdf(
  rows: Record<string, unknown>[],
  institution: string,
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(
    await readFile(path.join(process.cwd(), "public/fonts/Roboto-Regular.ttf")),
    { subset: true },
  );
  let page = pdf.addPage([842, 595]),
    y = 540;
  const header = () => {
    page.drawText(`${institution} · Resultados académicos`, {
      x: 35,
      y: 555,
      font,
      size: 16,
      color: green,
    });
    page.drawText("Alumno / Evaluación / Nota / Pendientes", {
      x: 35,
      y: 530,
      font,
      size: 10,
    });
    y = 505;
  };
  header();
  for (const r of rows) {
    const value = `${r.student} | ${r.exam} | ${Number(r.grade).toFixed(2)} | ${r.pending}`;
    for (const l of lines(value, font, 10, 770)) {
      if (y < 40) {
        page = pdf.addPage([842, 595]);
        header();
      }
      page.drawText(l, { x: 35, y, font, size: 10 });
      y -= 16;
    }
    y -= 6;
  }
  return pdf.save();
}
