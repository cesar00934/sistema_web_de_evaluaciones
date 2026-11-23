import { AcademicChart } from "./academic-chart";

export interface ResultsSummary {
  total: number;
  pending: number;
  passed: number;
  average: number | null;
  maximum: number | null;
  minimum: number | null;
  courses: { area: string; count: number; average: number }[];
  topics: { topic: string; percentage: number }[];
  distribution: { label: number; count: number }[] | null;
}

const number = new Intl.NumberFormat("es-PE");
const percent = (value: number) => `${Math.round(value)} %`;
const grades = ["< 25 %", "25–<50 %", "50–<75 %", "75–<100 %", "100 %"];

function Ring({
  first,
  second,
  firstLabel,
  secondLabel,
  secondColor,
}: {
  first: number;
  second: number;
  firstLabel: string;
  secondLabel: string;
  secondColor: string;
}) {
  const total = first + second;
  if (!total) return <p className="muted">No hay datos para este indicador.</p>;
  const share = (first / total) * 100;
  return (
    <div className="result-ring-layout">
      <div
        className="result-ring"
        style={{
          background: `conic-gradient(var(--green) ${share}%, ${secondColor} 0)`,
        }}
        aria-hidden="true"
      >
        <strong>{percent(share)}</strong>
      </div>
      <ul className="result-chart-legend">
        {[
          { name: firstLabel, value: first, color: "var(--green)" },
          { name: secondLabel, value: second, color: secondColor },
        ].map(({ name, value, color }) => (
          <li key={name}>
            <span
              className="result-legend-dot"
              style={{ backgroundColor: color }}
              aria-hidden="true"
            />
            <span>{name}</span>
            <strong>
              {number.format(value)} · {percent((value / total) * 100)}
            </strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ResultsAnalytics({ summary }: { summary: ResultsSummary }) {
  const confirmed = Math.max(0, summary.total - summary.pending);
  const courses = [...summary.courses].sort((a, b) => b.count - a.count);
  const highestCourseCount = Math.max(
    1,
    ...courses.map((course) => course.count),
  );
  const distribution = new Map(
    summary.distribution?.map(({ label, count }) => [label, count]),
  );
  const largestBucket = Math.max(1, ...distribution.values());
  const topics = [...summary.topics].sort(
    (a, b) => a.percentage - b.percentage,
  );

  return (
    <section className="result-analytics" aria-label="Análisis de resultados">
      <div className="section-title">
        <h2>Resumen de resultados</h2>
        <a href="#detalle-resultados" className="text-link">
          Ver tabla de resultados
        </a>
      </div>
      <div className="stat-grid">
        {[
          ["Resultados registrados", number.format(summary.total)],
          ["Confirmados", number.format(confirmed)],
          ["Por revisar", number.format(summary.pending)],
          ["Promedio de notas registradas", summary.average?.toFixed(2) ?? "—"],
        ].map(([label, value]) => (
          <article className="stat-card" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <div className="result-chart-grid">
        <section className="card">
          <h3>Estado de revisión</h3>
          <Ring
            first={confirmed}
            second={summary.pending}
            firstLabel="Confirmados"
            secondLabel="Por revisar"
            secondColor="#a9681f"
          />
        </section>
        <section className="card">
          <h3>Aprobación</h3>
          <p className="muted">
            Resultados confirmados con nota de 11 o más en la escala registrada.
          </p>
          <Ring
            first={summary.passed}
            second={Math.max(0, confirmed - summary.passed)}
            firstLabel="Aprobados"
            secondLabel="Por debajo de 11"
            secondColor="#ad5549"
          />
        </section>
        <section className="card">
          <h3>Distribución de notas</h3>
          <p className="muted">
            Resultados confirmados por porcentaje de la escala de su evaluación.
          </p>
          {confirmed ? (
            <ul className="result-columns">
              {grades.map((label, index) => {
                const value = distribution.get(index) ?? 0;
                return (
                  <li key={label}>
                    <strong>{number.format(value)}</strong>
                    <div className="result-column-track" aria-hidden="true">
                      <span
                        style={{ height: `${(value / largestBucket) * 100}%` }}
                      />
                    </div>
                    <small>{label}</small>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">Aún no hay notas confirmadas.</p>
          )}
        </section>
        <section className="card">
          <h3>Resultados confirmados por área</h3>
          <p className="muted">
            Cantidad de resultados y promedio en la escala registrada.
          </p>
          <div className="result-chart-scroll">
            <AcademicChart
              maximum={highestCourseCount}
              rows={courses.map((course) => ({
                label: course.area || "Sin área",
                value: course.count,
                detail: `${number.format(course.count)} · Prom. ${Number(course.average).toFixed(2)}`,
              }))}
            />
          </div>
        </section>
        <section className="card">
          <h3>Logro por tema</h3>
          <p className="muted">
            Porcentaje del puntaje revisado, ordenado de menor a mayor logro.
          </p>
          <div className="result-chart-scroll">
            <AcademicChart
              maximum={100}
              rows={topics.map((topic) => ({
                label: topic.topic,
                value: Number(topic.percentage),
                detail: `${Number(topic.percentage).toFixed(1)} %`,
              }))}
            />
          </div>
        </section>
        <section className="card">
          <h3>Rango de notas confirmadas</h3>
          <p className="muted">
            Ubicación del promedio entre los extremos observados en la escala
            registrada.
          </p>
          {summary.minimum != null &&
          summary.maximum != null &&
          summary.average != null ? (
            <>
              <div className="result-range-track" aria-hidden="true">
                <span
                  style={{
                    left: `${
                      summary.maximum === summary.minimum
                        ? 50
                        : ((summary.average - summary.minimum) /
                            (summary.maximum - summary.minimum)) *
                          100
                    }%`,
                  }}
                />
              </div>
              <dl className="result-range-labels">
                {[
                  ["Mínima", summary.minimum],
                  ["Promedio", summary.average],
                  ["Máxima", summary.maximum],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{Number(value).toFixed(2)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p className="muted">Aún no hay notas confirmadas.</p>
          )}
        </section>
      </div>
    </section>
  );
}
