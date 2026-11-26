import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import type { Filters, ResultRow } from "./result-query";

type CourseStudent = ResultRow["students"] & {
  confirmed: number;
  total: number;
};

const ink = rgb(0.09, 0.2, 0.17);
const green = rgb(0.08, 0.3, 0.23);
const muted = rgb(0.29, 0.37, 0.34);
const line = rgb(0.82, 0.87, 0.84);
const tint = rgb(0.93, 0.97, 0.95);
const stripe = rgb(0.97, 0.98, 0.97);
const white = rgb(1, 1, 1);
const pageWidth = 842,
  pageHeight = 595,
  margin = 36;
const tableWidth = pageWidth - margin * 2;
const columns = [
  { title: "N.º", width: 40, center: true },
  { title: "Apellidos", width: 211 },
  { title: "Nombres", width: 211 },
  { title: "Nivel y grado", width: 130 },
  { title: "Sección", width: 82, center: true },
  { title: "Nota / 20", width: 96, center: true },
];

function groupResults(rows: ResultRow[]) {
  const courses = new Map<string, Map<string, CourseStudent>>();
  const students = new Set<string>();
  for (const row of rows) {
    const course = row.versions.exams.area.trim() || "Sin área asignada";
    const id = JSON.stringify([row.owner_id, row.student_id]);
    students.add(id);
    let members = courses.get(course);
    if (!members) courses.set(course, (members = new Map()));
    let student = members.get(id);
    if (!student) {
      student = { ...row.students, confirmed: 0, total: 0 };
      members.set(id, student);
    }
    if (row.pending === 0) {
      student.confirmed++;
      student.total +=
        (Number(row.grade) / Number(row.versions.scale_maximum)) * 20;
    }
  }
  return { courses, students };
}

const formatCount = new Intl.NumberFormat("es-PE");
const order = new Intl.Collator("es-PE", {
  numeric: true,
  sensitivity: "base",
});
const displayDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value.split("-").reverse().join("/")
    : value;

export async function academicReportPdf(
  rows: ResultRow[],
  institution: string,
  filters: Filters,
  indicators: [string, number | string][] = [],
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regularBytes, boldBytes] = await Promise.all(
    ["Roboto-Regular.ttf", "Roboto-Bold.ttf"].map((name) =>
      readFile(path.join(process.cwd(), "public/fonts", name)),
    ),
  );
  const regular = await pdf.embedFont(regularBytes, { subset: true });
  const bold = await pdf.embedFont(boldBytes, { subset: true });
  const supported = new Set(regular.getCharacterSet());
  const { courses, students } = groupResults(rows);
  const issued = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
  const period =
    filters.from || filters.until
      ? `Escaneos: ${filters.from ? displayDate(filters.from) : "inicio"} a ${filters.until ? displayDate(filters.until) : "hoy"}`
      : "Periodo de escaneo: todas las fechas";

  function fit(value: string, font: PDFFont, size: number, width: number) {
    let clean = Array.from(
      value.normalize("NFC").replace(/\s+/g, " ").trim(),
      (letter) => (supported.has(letter.codePointAt(0)!) ? letter : "?"),
    ).join("");
    if (font.widthOfTextAtSize(clean, size) <= width) return clean;
    const letters = Array.from(clean);
    do {
      letters.pop();
      clean = letters.join("").trimEnd() + "…";
    } while (letters.length && font.widthOfTextAtSize(clean, size) > width);
    return clean;
  }

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = 0;
  const draw = (
    value: string,
    x: number,
    baseline: number,
    size: number,
    font = regular,
    color = ink,
  ) => page.drawText(value, { x, y: baseline, font, size, color });
  function header() {
    page.drawRectangle({
      x: margin,
      y: 548,
      width: tableWidth,
      height: 5,
      color: green,
    });
    draw(fit(institution, bold, 11, 500), margin, 531, 11, bold, green);
    draw("Registro de calificaciones por área", margin, 504, 22, bold);
    draw(period, margin, 481, 10, regular, muted);
    const caption = `${formatCount.format(students.size)} alumnos · ${formatCount.format(courses.size)} áreas · Emitido el ${issued}`;
    draw(
      caption,
      pageWidth - margin - regular.widthOfTextAtSize(caption, 9),
      481,
      9,
      regular,
      muted,
    );
    y = 458;
  }
  function section(course: string, total: number, continued: boolean) {
    page.drawRectangle({
      x: margin,
      y: y - 25,
      width: tableWidth,
      height: 25,
      color: tint,
    });
    const label = continued ? `${course} · continuación` : course;
    draw(
      fit(label, bold, 12, tableWidth - 150),
      margin + 9,
      y - 17,
      12,
      bold,
      green,
    );
    const count = `${formatCount.format(total)} alumnos`;
    draw(
      count,
      pageWidth - margin - 9 - regular.widthOfTextAtSize(count, 9),
      y - 17,
      9,
      regular,
      muted,
    );
    y -= 25;
    page.drawRectangle({
      x: margin,
      y: y - 24,
      width: tableWidth,
      height: 24,
      color: green,
    });
    let x = margin;
    for (const column of columns) {
      const inset = column.center
        ? (column.width - bold.widthOfTextAtSize(column.title, 9)) / 2
        : 8;
      draw(column.title, x + inset, y - 16, 9, bold, white);
      x += column.width;
    }
    y -= 24;
  }
  header();
  draw("Resumen académico", margin, y - 18, 16, bold, green);
  y -= 45;
  indicators.forEach(([key, value], index) => {
    const x = margin + (index % 3) * 250;
    draw(key, x, y, 10, regular, muted);
    draw(String(value), x, y - 21, 17, bold);
    if (index % 3 === 2) y -= 53;
  });
  y -= 58;
  const applied = [
    filters.area,
    filters.bimester,
    filters.grade,
    filters.section,
    filters.version,
    filters.student,
    filters.pending ? "Solo pendientes" : "",
  ].filter(Boolean);
  if (applied.length) {
    draw(
      fit("Filtros: " + applied.join(" · "), regular, 10, tableWidth),
      margin,
      y,
      10,
    );
    y -= 25;
  }
  const bins = Array.from({ length: 5 }, () => 0);
  for (const r of rows)
    if (!r.pending)
      bins[Math.min(4, Math.floor((5 * r.grade) / r.versions.scale_maximum))]++;
  if (bins.some(Boolean)) {
    draw("Distribución del rendimiento confirmado", margin, y, 13, bold);
    y -= 24;
    for (const [i, n] of bins.entries()) {
      draw(i * 20 + "–" + (i + 1) * 20 + " %", margin, y, 10);
      const width = (n / Math.max(...bins)) * 420;
      if (width)
        page.drawRectangle({
          x: margin + 85,
          y: y - 2,
          width,
          height: 10,
          color: green,
        });
      draw(String(n), margin + 92 + width, y, 10);
      y -= 21;
    }
  }
  if (rows.length) {
    page = pdf.addPage([pageWidth, pageHeight]);
    header();
  }
  if (!rows.length)
    draw(
      "No hay calificaciones para los filtros seleccionados.",
      margin,
      y - 14,
      11,
      regular,
      muted,
    );

  for (const [course, members] of [...courses].sort(([a], [b]) =>
    order.compare(a, b),
  )) {
    if (y < 128) {
      page = pdf.addPage([pageWidth, pageHeight]);
      header();
    }
    const roster = [...members.values()].sort(
      (a, b) =>
        order.compare(a.level ?? "", b.level ?? "") ||
        order.compare(a.grade, b.grade) ||
        order.compare(a.section, b.section) ||
        order.compare(a.last_names, b.last_names) ||
        order.compare(a.first_names, b.first_names),
    );
    section(course, roster.length, false);
    for (const [index, student] of roster.entries()) {
      if (y < 71) {
        page = pdf.addPage([pageWidth, pageHeight]);
        header();
        section(course, roster.length, true);
      }
      if (index % 2 === 0)
        page.drawRectangle({
          x: margin,
          y: y - 21,
          width: tableWidth,
          height: 21,
          color: stripe,
        });
      const values = [
        String(index + 1),
        student.last_names,
        student.first_names,
        [student.level, student.grade].filter(Boolean).join(" ") || "—",
        student.section || "—",
        student.confirmed
          ? (student.total / student.confirmed).toFixed(2)
          : "—",
      ];
      let x = margin;
      for (const [i, column] of columns.entries()) {
        const font = i === 5 ? bold : regular;
        const value = fit(values[i], font, 9.5, column.width - 14);
        const inset = column.center
          ? (column.width - font.widthOfTextAtSize(value, 9.5)) / 2
          : 8;
        draw(value, x + inset, y - 14, 9.5, font);
        x += column.width;
      }
      y -= 21;
    }
    y -= 16;
  }

  const pages = pdf.getPages();
  for (const [index, current] of pages.entries()) {
    page = current;
    page.drawLine({
      start: { x: margin, y: 44 },
      end: { x: pageWidth - margin, y: 44 },
      thickness: 0.7,
      color: line,
    });
    draw(
      "La nota por área es el promedio de las calificaciones definitivas en la escala de 0 a 20.",
      margin,
      28,
      8,
      regular,
      muted,
    );
    const number = `Página ${index + 1} de ${pages.length}`;
    draw(
      number,
      pageWidth - margin - regular.widthOfTextAtSize(number, 8),
      28,
      8,
      regular,
      muted,
    );
  }
  pdf.setTitle("Registro de calificaciones por área");
  pdf.setAuthor(institution);
  return pdf.save();
}
