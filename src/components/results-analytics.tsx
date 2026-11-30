import { Pager, TABLE_PAGE_SIZE } from "./common";
import { useId, useState, type ReactNode } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Legend,
  PieChart,
  Pie,
} from "recharts";

type Point = { name: string; value: number; n: number };
export interface ResultsSummary {
  total: number;
  pending: number;
  students: number;
  exams: number;
  passed: number;
  average: number | null;
  courses: Point[];
  groups: (Point & { section: string })[];
  trend: Point[];
  distribution: Record<string, number>;
  dimensions: (Point & { kind: string })[];
  heat: { class: string; topic: string; value: number; n: number }[];
}
const green = "var(--chart-1)",
  amber = "var(--chart-5)",
  palette = [
    green,
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
    "var(--chart-6)",
  ];
const fmt = (n: number) =>
  n.toLocaleString("es-PE", { maximumFractionDigits: 1 });
const pct = (n: number) => fmt(n) + " %";
function Panel({
  title,
  description,
  children,
  rows,
}: {
  title: string;
  description: string;
  children: ReactNode;
  rows: string[][];
}) {
  const [requestedPage, setPage] = useState(0);
  const page = Math.min(
    requestedPage,
    Math.max(0, Math.ceil(rows.length / TABLE_PAGE_SIZE) - 1),
  );
  return (
    <section className="card bi-panel">
      <h3>{title}</h3>
      <p className="muted">{description}</p>
      {rows.length ? (
        <>
          {children}
          <details>
            <summary>Ver datos de {title.toLowerCase()}</summary>
            <table>
              <tbody>
                {rows
                  .slice(page * TABLE_PAGE_SIZE, (page + 1) * TABLE_PAGE_SIZE)
                  .map((row, i) => (
                    <tr key={i}>
                      {row.map((v, j) => (
                        <td key={j}>{v}</td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
            <Pager page={page} count={rows.length} setPage={setPage} />
          </details>
        </>
      ) : (
        <p className="bi-empty">Sin datos suficientes con estos filtros.</p>
      )}
    </section>
  );
}
const grid = <CartesianGrid stroke="#dde7e4" strokeDasharray="3 4" />;
function Bars({
  data,
  horizontal = false,
  frequency = false,
  threshold,
}: {
  data: Point[];
  horizontal?: boolean;
  frequency?: boolean;
  threshold: number;
}) {
  const sideways =
    horizontal ||
    (!frequency && (data.length > 8 || data.some((x) => x.name.length > 15)));
  const axis = {
    tick: { fontSize: 11, fill: "#435d57" },
    axisLine: false,
    tickLine: false,
  };
  const domain = frequency ? undefined : [0, 100];
  return (
    <div className="bi-scroll">
      <ResponsiveContainer
        width="100%"
        height={sideways ? Math.max(180, data.length * 34 + 40) : 245}
      >
        <BarChart
          data={data}
          layout={sideways ? "vertical" : "horizontal"}
          margin={{ left: 0, right: 20, top: 15, bottom: 5 }}
          barCategoryGap={frequency ? "2%" : "25%"}
        >
          {grid}
          {sideways ? (
            <>
              <XAxis {...axis} type="number" domain={domain} unit="%" />
              <YAxis
                {...axis}
                type="category"
                dataKey="name"
                width={108}
                tickFormatter={(s) => String(s).slice(0, 18)}
              />
            </>
          ) : (
            <>
              <XAxis {...axis} dataKey="name" interval="preserveStartEnd" />
              <YAxis
                {...axis}
                width={45}
                allowDecimals={!frequency}
                domain={domain}
                unit={frequency ? "" : "%"}
              />
            </>
          )}
          <Tooltip
            formatter={(v) => (frequency ? fmt(Number(v)) : pct(Number(v)))}
          />
          <Bar
            dataKey="value"
            name={frequency ? "Resultados" : "Rendimiento"}
            fill={green}
            maxBarSize={frequency ? 100 : 36}
          />
          {!frequency &&
            (sideways ? (
              <ReferenceLine
                x={threshold}
                stroke={amber}
                strokeDasharray="5 3"
              />
            ) : (
              <ReferenceLine
                y={threshold}
                stroke={amber}
                strokeDasharray="5 3"
              />
            ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
export function ResultsAnalytics({
  summary: s,
  threshold,
  onThreshold,
}: {
  summary: ResultsSummary;
  threshold: number;
  onThreshold: (v: number) => void;
}) {
  const [tab, setTab] = useState("Resumen general");
  const gradientId = useId();
  const confirmed = s.total - s.pending;
  const counts = [
    { name: "Aprobados", value: s.passed, fill: green },
    { name: "Por debajo del umbral", value: confirmed - s.passed, fill: amber },
  ];
  const bins = Array.from({ length: 10 }, (_, i) => ({
    name: i * 10 + "–" + (i + 1) * 10,
    value: s.distribution[i] ?? 0,
    n: 0,
  }));
  const sections = Array.from(new Set(s.groups.map((g) => g.section)));
  const grouped = new Map<string, Record<string, string | number>>();
  for (const g of s.groups) {
    const row = grouped.get(g.name) ?? { name: g.name };
    row["s" + sections.indexOf(g.section)] = g.value;
    grouped.set(g.name, row);
  }
  const groupsHorizontal =
    grouped.size > 8 || [...grouped.keys()].some((k) => k.length > 14);
  const detail = (p: Point) => [p.name, pct(p.value), "n = " + p.n];
  const heatTopics = [...new Set(s.heat.map((x) => x.topic))],
    heatClasses = [...new Set(s.heat.map((x) => x.class))];
  const [requestedHeatPage, setHeatPage] = useState(0);
  const heatPage = Math.min(
    requestedHeatPage,
    Math.max(0, Math.ceil(heatClasses.length / TABLE_PAGE_SIZE) - 1),
  );
  const heatMap = new Map(
    s.heat.map((x) => [JSON.stringify([x.class, x.topic]), x]),
  );
  return (
    <section className="result-analytics bi-dashboard">
      <div className="section-title">
        <h2>Rendimiento académico</h2>
        <a href="#detalle-resultados">Resultados individuales</a>
      </div>
      <div className="bi-tools">
        <div>
          {["Resumen general", "Análisis académico"].map((t) => (
            <button
              type="button"
              className={t === tab ? "primary" : "secondary"}
              aria-pressed={t === tab}
              onClick={() => setTab(t)}
              key={t}
            >
              {t}
            </button>
          ))}
        </div>
        <label>
          Umbral de aprobación{" "}
          <select
            value={threshold}
            onChange={(e) => onThreshold(Number(e.target.value))}
          >
            {[50, 55, 60, 65, 70, 75, 80, 85, 90].map((x) => (
              <option key={x} value={x}>
                {x} %
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="stat-grid">
        {[
          ["Promedio confirmado", s.average == null ? "—" : pct(s.average)],
          ["Evaluaciones aplicadas", s.exams],
          ["Alumnos evaluados", s.students],
          ["Aprobación", confirmed ? pct((100 * s.passed) / confirmed) : "—"],
          ["Resultados confirmados", confirmed],
          ["Pendientes de revisión", s.pending],
        ].map(([label, value]) => (
          <article className="stat-card" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      {s.pending > 0 && (
        <p className="bi-alert">
          {s.pending} resultados esperan revisión.{" "}
          <a href="#detalle-resultados">Consultar resultados</a>
        </p>
      )}
      {s.dimensions.some((d) => d.n >= 3 && d.value < threshold) && (
        <p className="bi-alert">
          Hay temas o competencias bajo el umbral entre los que reúnen al menos
          tres respuestas.{" "}
          <button
            className="text-button"
            onClick={() => setTab("Análisis académico")}
          >
            Ver rendimiento detallado
          </button>
        </p>
      )}
      <div className="result-chart-grid">
        {tab === "Resumen general" ? (
          <>
            <Panel
              title="Evolución académica"
              description="Promedio confirmado por mes del primer escaneo, como porcentaje de la escala de cada examen."
              rows={s.trend.map(detail)}
            >
              <ResponsiveContainer width="100%" height={245}>
                <AreaChart
                  data={s.trend}
                  margin={{ left: 0, right: 20, top: 15, bottom: 5 }}
                >
                  <defs>
                    <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={green} stopOpacity={0.32} />
                      <stop
                        offset="100%"
                        stopColor={green}
                        stopOpacity={0.02}
                      />
                    </linearGradient>
                  </defs>
                  {grid}
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} width={45} unit="%" />
                  <Tooltip formatter={(v) => pct(Number(v))} />
                  <ReferenceLine
                    y={threshold}
                    stroke={amber}
                    strokeDasharray="5 3"
                  />
                  <Area
                    dataKey="value"
                    name="Promedio"
                    stroke={green}
                    strokeWidth={3}
                    dot
                    fill={"url(#" + gradientId + ")"}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </Panel>
            <Panel
              title="Aprobación"
              description={
                "Resultados confirmados con rendimiento igual o superior al " +
                pct(threshold) +
                "."
              }
              rows={
                confirmed
                  ? counts.map((c) => [
                      c.name,
                      String(c.value),
                      pct((c.value / confirmed) * 100),
                    ])
                  : []
              }
            >
              <div className="bi-ring">
                <ResponsiveContainer width="100%" height={185}>
                  <PieChart>
                    <Pie
                      data={counts}
                      dataKey="value"
                      innerRadius={60}
                      outerRadius={82}
                      startAngle={90}
                      endAngle={-270}
                    />
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <strong>
                  {confirmed ? pct((s.passed / confirmed) * 100) : "—"}
                </strong>
              </div>
              <div className="bi-key">
                {counts.map((c) => (
                  <span key={c.name}>
                    <i style={{ background: c.fill }} />
                    {c.name} · {c.value}
                  </span>
                ))}
              </div>
            </Panel>
            <Panel
              title="Rendimiento por área"
              description="Promedio de notas normalizadas. La línea indica el umbral seleccionado."
              rows={s.courses.map(detail)}
            >
              <Bars data={s.courses} threshold={threshold} />
            </Panel>
            <Panel
              title="Distribución de calificaciones"
              description="Resultados por intervalo de diez puntos porcentuales. El límite superior pertenece al intervalo siguiente, salvo el 100 %."
              rows={
                confirmed
                  ? bins.map((b) => [b.name + " %", String(b.value)])
                  : []
              }
            >
              <Bars data={bins} threshold={threshold} frequency />
            </Panel>
          </>
        ) : (
          <>
            <Panel
              title="Grados y secciones"
              description="Promedio confirmado por grupo. Una sección sin resultados queda en blanco."
              rows={s.groups.map((g) => [
                g.name,
                g.section,
                pct(g.value),
                "n = " + g.n,
              ])}
            >
              <div className="bi-scroll">
                <ResponsiveContainer
                  width="100%"
                  height={
                    groupsHorizontal
                      ? Math.max(260, grouped.size * sections.length * 18 + 80)
                      : 270
                  }
                >
                  <BarChart
                    data={[...grouped.values()]}
                    layout={groupsHorizontal ? "vertical" : "horizontal"}
                  >
                    {grid}
                    {groupsHorizontal ? (
                      <>
                        <XAxis type="number" domain={[0, 100]} unit="%" />
                        <YAxis type="category" dataKey="name" width={90} />
                      </>
                    ) : (
                      <>
                        <XAxis dataKey="name" />
                        <YAxis domain={[0, 100]} unit="%" width={45} />
                      </>
                    )}
                    <Tooltip formatter={(v) => pct(Number(v))} />
                    <Legend />
                    {sections.map((sec, i) => (
                      <Bar
                        key={sec}
                        name={sec}
                        dataKey={"s" + i}
                        maxBarSize={32}
                        fill={palette[i % palette.length]}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
            {["competency", "topic"].map((kind) => {
              const data = s.dimensions.filter((d) => d.kind === kind);
              return (
                <Panel
                  key={kind}
                  title={
                    kind === "topic"
                      ? "Rendimiento por tema"
                      : "Rendimiento por competencia"
                  }
                  description={kind === "competency"
                    ? "Porcentaje de puntos obtenidos. Las preguntas sin competencia asignada se agrupan por separado."
                    : "Puntos obtenidos sobre puntos posibles, de menor a mayor logro. La línea marca el umbral de referencia."}
                  rows={data.map(detail)}
                >
                  <Bars data={data} horizontal threshold={threshold} />
                </Panel>
              );
            })}
            <Panel
              title="Dificultades por grado y tema"
              description="Logro ponderado por puntos. Cada celda muestra el logro y la cantidad de alumnos con resultados confirmados. El ámbar señala valores bajo el umbral."
              rows={
                s.heat.map((x) => [
                      x.class,
                      x.topic,
                      pct(x.value),
                      x.n === 1 ? "1 alumno" : x.n + " alumnos",
                    ])
              }
            >
              <div className="bi-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Grado</th>
                      {heatTopics.map((t) => (
                        <th key={t}>{t}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {heatClasses
                      .slice(
                        heatPage * TABLE_PAGE_SIZE,
                        (heatPage + 1) * TABLE_PAGE_SIZE,
                      )
                      .map((c) => (
                        <tr key={c}>
                          <th>{c}</th>
                          {heatTopics.map((t) => {
                            const e = heatMap.get(JSON.stringify([c, t]));
                            return (
                              <td
                                key={t}
                                title={
                                  e ? (e.n === 1 ? "1 alumno" : e.n + " alumnos") : "Sin resultados"
                                }
                                style={{
                                  background: e
                                    ? e.value < threshold
                                      ? "#f9e5cd"
                                      : "#d4ece3"
                                    : undefined,
                                }}
                              >
                                {e ? <>{pct(e.value)}<br /><small>{e.n === 1 ? "1 alumno" : e.n + " alumnos"}</small></> : "—"}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                  </tbody>
                </table>
                <Pager
                  page={heatPage}
                  count={heatClasses.length}
                  setPage={setHeatPage}
                />
              </div>
            </Panel>
          </>
        )}
      </div>
    </section>
  );
}
