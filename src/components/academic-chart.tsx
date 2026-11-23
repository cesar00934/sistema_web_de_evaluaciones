export function AcademicChart({
  rows,
  maximum,
  empty = "Aún no hay resultados para mostrar.",
}: {
  rows: { label: string; value: number; detail: string; pending?: boolean }[];
  maximum: number;
  empty?: string;
}) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="academic-chart">
      {rows.map(({ label, value, detail, pending }) => (
        <li key={label}>
          <div className="chart-label">
            <strong>{label}</strong>
            <span>{detail}</span>
          </div>
          <div className={pending ? "chart-track chart-pending" : "chart-track"} aria-hidden="true">
            <div
              style={{
                width: `${Math.min(100, Math.max(0, (value / Math.max(maximum, 1)) * 100))}%`,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ReviewCoverage({
  total,
  pending,
}: {
  total: number;
  pending: number;
}) {
  const confirmed = total - pending;
  return (
    <AcademicChart
      maximum={total}
      rows={
        total
          ? [
              {
                label: "Confirmados",
                value: confirmed,
                detail: `${confirmed} de ${total}`,
              },
              {
                label: "Por revisar",
                value: pending,
                detail: `${pending} de ${total}`,
              pending: true,
              },
            ]
          : []
      }
    />
  );
}
