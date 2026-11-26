import type { Cell, Row } from "write-excel-file/node";

export async function reportSpreadsheet(
  headers: string[],
  values: unknown[][],
  indicators?: [string, number | string][],
) {
  const { default: writeXlsxFile } = await import("write-excel-file/node");
  const data: Row[] = [
    headers.map((value) => ({ value, type: String, fontWeight: "bold" })),
    ...values.map((row) =>
      row.map((value): Cell =>
        typeof value === "number" && Number.isFinite(value)
          ? { value, type: Number }
          : { value: String(value ?? ""), type: String },
      ),
    ),
  ];
  if (indicators) {
    const summary: Row[] = indicators.map(([key, value]) => [
      { type: String, value: key },
      typeof value === "number"
        ? { type: Number, value }
        : { type: String, value },
    ]);
    return writeXlsxFile([
      {
        sheet: "Resultados",
        data,
        columns: headers.map(() => ({ width: 24 })),
      },
      {
        sheet: "Resumen",
        data: summary,
        columns: [{ width: 32 }, { width: 18 }],
      },
    ]).toBuffer();
  }
  return writeXlsxFile(data, {
    sheet: "Resultados",
    columns: headers.map(() => ({ width: 24 })),
  }).toBuffer();
}
