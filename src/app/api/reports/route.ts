import { NextRequest, NextResponse } from "next/server";
import { authenticated } from "@/lib/supabase/server";
import {
  resultQuery,
  emptyFilters,
  type Filters,
  type ResultRow,
} from "@/lib/result-query";
import { csvCell } from "@/lib/domain";
import { pdfResponse } from "@/lib/pdf-response";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: NextRequest) {
  try {
    const { db, user } = await authenticated(),
      s = request.nextUrl.searchParams,
      filters = { ...emptyFilters };
    let exportOwner = user.id;
    if (s.get("scope") === "all") {
      const { data } = await db.rpc("is_admin");
      if (!data)
        return NextResponse.json(
          { error: "Solo el administrador puede exportar otras cuentas" },
          { status: 403 },
        );
      exportOwner = s.get("owner") ?? "";
    }
    for (const k of [
      "area",
      "bimester",
      "grade",
      "section",
      "student",
      "version",
      "from",
      "until",
    ] as const)
      filters[k] = (s.get(k) ?? "").slice(0, 200);
    filters.pending = s.get("pending") === "true";
    const format = s.get("format") ?? "csv";
    if (!["csv", "xlsx", "pdf"].includes(format))
      throw Error("Formato inválido");
    const threshold = Number(s.get("threshold") ?? 55);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100)
      throw Error("Umbral inválido");
    const scopedFilters: Filters = { ...filters, owner: exportOwner };
    const pageSize = 500;
    const fetchPage = (offset: number) =>
      resultQuery(db, scopedFilters, offset === 0).range(
        offset,
        offset + pageSize - 1,
      );
    const first = await fetchPage(0);
    if (first.error) throw first.error;
    const total = first.count ?? 0;
    const maximum = format === "pdf" ? 30_000 : 10_000;
    if (total > maximum)
      throw Error(
        `El reporte admite hasta ${maximum.toLocaleString("es-PE")} resultados. Aplica filtros para dividirlo.`,
      );
    const all = (first.data ?? []) as unknown as ResultRow[];
    for (let offset = pageSize; offset < total; offset += pageSize * 5) {
      const batch = await Promise.all(
        Array.from(
          { length: Math.min(5, Math.ceil((total - offset) / pageSize)) },
          (_, index) => fetchPage(offset + index * pageSize),
        ),
      );
      for (const result of batch) {
        if (result.error) throw result.error;
        all.push(...(result.data as unknown as ResultRow[]));
      }
    }
    const confirmed = all.filter((r) => r.pending === 0);
    const percentages = confirmed.map(
      (r) => (100 * r.grade) / r.versions.scale_maximum,
    );
    const indicators: [string, number | string][] = [
      [
        "Evaluaciones aplicadas",
        new Set(
          all.map((r) => JSON.stringify([r.owner_id, r.versions.exam_id])),
        ).size,
      ],
      [
        "Alumnos evaluados",
        new Set(all.map((r) => JSON.stringify([r.owner_id, r.student_id])))
          .size,
      ],
      ["Confirmados", confirmed.length],
      ["Pendientes", all.length - confirmed.length],
      [
        "Promedio confirmado (%)",
        confirmed.length
          ? Number(
              (
                percentages.reduce((a, b) => a + b, 0) / confirmed.length
              ).toFixed(1),
            )
          : "—",
      ],
      [
        "Aprobación (%)",
        confirmed.length
          ? Number(
              (
                (100 * percentages.filter((v) => v >= threshold).length) /
                confirmed.length
              ).toFixed(1),
            )
          : "—",
      ],
      ["Umbral (%)", threshold],
    ];
    if (format === "pdf") {
      const [{ academicReportPdf }, { data: settings }] = await Promise.all([
        import("@/lib/academic-report-pdf"),
        db
          .from("settings")
          .select("institution")
          .eq("owner_id", user.id)
          .maybeSingle(),
      ]);
      return pdfResponse(
        await academicReportPdf(
          all,
          settings?.institution ?? "COLEGIO CRAMER",
          filters,
          indicators,
        ),
        "registro-calificaciones.pdf",
      );
    }
    const rows = all.map((r) => ({
      student: `${r.students.last_names}, ${r.students.first_names}`,
      exam: r.versions.exams.title,
      version: r.versions.label,
      grade: r.grade,
      scale: r.versions.scale_maximum,
      percent: (100 * r.grade) / r.versions.scale_maximum,
      status: r.pending ? "Provisional" : "Confirmado",
      area: r.versions.exams.area,
      period: r.versions.exams.bimester,
      pending: r.pending,
      automatic: r.automatic_score,
      manual: r.manual_score,
      maximum: r.maximum_score,
      gradeClass: r.students.grade,
      section: r.students.section,
    }));
    const headers = [
      "Alumno",
      "Evaluación",
      "Versión",
      "Nota",
      "Escala máxima",
      "Rendimiento (%)",
      "Estado",
      "Área",
      "Bimestre",
      "Pendientes",
      "Automático",
      "Manual",
      "Máximo",
      "Grado",
      "Sección",
    ];
    const values = rows.map((r) => Object.values(r));
    let bytes: Buffer, type: string;
    if (format === "csv") {
      bytes = Buffer.from(
        "\uFEFF" +
          [headers, ...values]
            .map((row) => row.map(csvCell).join(","))
            .join("\r\n"),
        "utf8",
      );
      type = "text/csv; charset=utf-8";
    } else if (format === "xlsx") {
      const { reportSpreadsheet } = await import("@/lib/report-spreadsheet");
      bytes = await reportSpreadsheet(headers, values, indicators);
      type =
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    } else throw Error("Formato inválido");
    if (bytes.length > 4_000_000)
      throw Error(
        "El reporte supera 4 MB. Aplica filtros y exporta por grupos.",
      );
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="resultados.${format}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return NextResponse.json(
      {
        error:
          typeof e === "object" && e && "message" in e
            ? String(e.message)
            : "No se pudo exportar",
      },
      { status: 400 },
    );
  }
}
