"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  FileText,
  Users,
  CheckCheck,
  Clock,
  ScanLine,
  BookOpen,
  ListChecks,
  ShieldCheck,
  Plus,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { browserClient } from "@/lib/supabase/client";
import { resultQuery, emptyFilters, type ResultRow } from "@/lib/result-query";
import { Heading, errorText } from "./common";
import { useWorkspace } from "./workspace-context";

type Activity = {
  total: number;
  pending: number;
  questions: number;
  activity: { day: string; total: number }[];
};
type ExamRow = {
  id: string;
  title: string;
  area: string;
  grade: string;
  section: string;
  bimester: string;
  saved_at: string;
};
type Snapshot = {
  exams: number;
  students: number;
  recent: ExamRow[];
  queue: ResultRow[];
  stats: Activity;
};
const correction = "/sistema/correccion",
  results = "/sistema/resultados",
  exams = "/sistema/examenes",
  create = exams + "?open=nuevo";
const number = new Intl.NumberFormat("es-PE");
const date = new Intl.DateTimeFormat("es-PE", {
  day: "numeric",
  month: "short",
  timeZone: "America/Lima",
});
const links = [
  ["/sistema/escaner", "Escanear respuestas", ScanLine],
  [correction, "Revisar correcciones", CheckCheck],
  ["/sistema/alumnos", "Registrar alumnos", Users],
  ["/sistema/preguntas", "Banco de preguntas", BookOpen],
  [results, "Consultar resultados", ListChecks],
] as const;

export function Dashboard() {
  const { id, role } = useWorkspace();
  const [days, setDays] = useState(30),
    [retry, setRetry] = useState(0);
  const [state, setState] = useState<{
    request: string;
    data?: Snapshot;
    error?: string;
  }>();
  const request = [id, days, retry].join(":");
  const current = state?.request === request ? state : undefined;
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    const db = browserClient();
    async function load() {
      try {
        const [stats, students, exams, queue] = await Promise.all([
          db.rpc("home_activity", { p_days: days }).abortSignal(signal),
          db
            .from("students")
            .select("id", { count: "exact", head: true })
            .eq("owner_id", id)
            .abortSignal(signal),
          db
            .from("exams")
            .select("id,title,area,grade,section,bimester,saved_at", {
              count: "exact",
            })
            .eq("owner_id", id)
            .is("archived_at", null)
            .order("saved_at", { ascending: false })
            .order("id")
            .limit(5)
            .abortSignal(signal),
          resultQuery(db, { ...emptyFilters, owner: id, pending: true }, false)
            .limit(5)
            .abortSignal(signal),
        ]);
        for (const response of [stats, students, exams, queue])
          if (response.error) throw response.error;
        if (!signal.aborted)
          setState({
            request,
            data: {
              stats: stats.data,
              students: students.count ?? 0,
              exams: exams.count ?? 0,
              recent: exams.data ?? [],
              queue: (queue.data ?? []) as unknown as ResultRow[],
            },
          });
      } catch (e) {
        if (!signal.aborted) setState({ request, error: errorText(e) });
      }
    }
    void load();
    return () => controller.abort();
  }, [id, days, request]);
  const data = current?.data;
  const confirmed = data ? data.stats.total - data.stats.pending : 0;
  const share = data?.stats.total ? (100 * confirmed) / data.stats.total : 0;
  const observed = new Map(data?.stats.activity.map((x) => [x.day, x.total]));
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "America/Lima",
  });
  const activity = Array.from({ length: days }, (_, i) => {
    const day = new Date(
      Date.parse(today + "T12:00:00Z") - (days - 1 - i) * 86400000,
    );
    return {
      day: date.format(day),
      total: observed.get(day.toISOString().slice(0, 10)) ?? 0,
    };
  });
  return (
    <div className="home-dashboard">
      <Heading
        title="Resumen académico"
        description="Consulta la actividad de tus evaluaciones y continúa el trabajo pendiente."
      >
        <Link href={create} className="button">
          <Plus size={17} />
          Crear evaluación
        </Link>
      </Heading>
      <section className="home-kpis" aria-label="Indicadores">
        {(
          [
            ["Evaluaciones activas", data?.exams, FileText, exams],
            ["Alumnos registrados", data?.students, Users, "/sistema/alumnos"],
            ["Resultados registrados", data?.stats.total, ListChecks, results],
            ["Confirmados", data ? confirmed : undefined, CheckCheck, results],
            ["Por revisar", data?.stats.pending, Clock, correction],
          ] as const
        ).map(([label, value, Icon, url]) => (
          <Link key={label} href={url} className="home-kpi card">
            <Icon size={19} aria-hidden />
            <span>{label}</span>
            <strong>{value == null ? "—" : number.format(value)}</strong>
          </Link>
        ))}
      </section>
      <section className="card home-shortcuts">
        <h2>Accesos rápidos</h2>
        <div>
          {[
            ...links,
            ...(role === "admin"
              ? [
                  [
                    "/sistema/administracion",
                    "Administrar usuarios",
                    ShieldCheck,
                  ] as const,
                ]
              : []),
          ].map(([url, label, Icon]) => (
            <Link key={url} href={url}>
              <Icon size={18} aria-hidden />
              {label}
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          ))}
        </div>
      </section>
      {current?.error && (
        <div role="alert" className="notice">
          No se pudo cargar el resumen. {current.error}{" "}
          <button className="secondary" onClick={() => setRetry((x) => x + 1)}>
            Reintentar
          </button>
        </div>
      )}
      {!current && (
        <div className="home-skeleton card" role="status">
          Cargando resumen académico…
        </div>
      )}
      {data && (
        <>
          <section className="home-panels">
            <article className="card">
              <div className="section-title">
                <h2>Actividad de resultados</h2>
                <select
                  aria-label="Periodo de actividad"
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                >
                  {[7, 30, 90].map((n) => (
                    <option key={n} value={n}>
                      Últimos {n} días
                    </option>
                  ))}
                </select>
              </div>
              <p className="muted">
                Resultados por fecha de última actualización.
              </p>
              {observed.size ? (
                <>
                  <ResponsiveContainer width="100%" height={195}>
                    <BarChart data={activity}>
                      <CartesianGrid stroke="var(--line)" vertical={false} />
                      <XAxis
                        dataKey="day"
                        minTickGap={22}
                        tick={{ fontSize: 11 }}
                      />
                      <YAxis allowDecimals={false} width={33} />
                      <Tooltip />
                      <Bar
                        name="Resultados"
                        dataKey="total"
                        fill="var(--chart-2)"
                        maxBarSize={25}
                        radius={[3, 3, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                  <details>
                    <summary>Consultar datos del gráfico</summary>
                    <ul>
                      {activity
                        .filter((x) => x.total)
                        .map((x) => (
                          <li key={x.day}>
                            {x.day} · {x.total}
                          </li>
                        ))}
                    </ul>
                  </details>
                </>
              ) : (
                <p className="home-empty">
                  Sin resultados actualizados en este periodo.
                </p>
              )}
            </article>
            <article className="card">
              <h2>Estado de revisión</h2>
              {data.stats.total ? (
                <>
                  <div className="home-review-bar" aria-hidden>
                    <span style={{ width: share + "%" }} />
                  </div>
                  <dl className="home-review-labels">
                    <div>
                      <dt>Confirmados</dt>
                      <dd>
                        {confirmed} · {share.toFixed(1)} %
                      </dd>
                    </div>
                    <div>
                      <dt>Pendientes</dt>
                      <dd>
                        {data.stats.pending} · {(100 - share).toFixed(1)} %
                      </dd>
                    </div>
                  </dl>
                </>
              ) : (
                <p className="home-empty">Aún no hay resultados registrados.</p>
              )}
            </article>
          </section>
          <section className="home-panels">
            <article className="card">
              <div className="section-title">
                <h2>Evaluaciones recientes</h2>
                <Link href={exams} className="text-link">
                  Ver todas
                </Link>
              </div>
              {data.recent.length ? (
                <ul className="home-list">
                  {data.recent.map((e) => (
                    <li key={e.id}>
                      <div>
                        <strong title={e.title}>{e.title}</strong>
                        <small>
                          {[
                            e.area,
                            [e.grade, e.section].filter(Boolean).join(" · "),
                            e.bimester,
                          ]
                            .filter(Boolean)
                            .join(" / ")}
                        </small>
                        <small>
                          Guardada el {date.format(new Date(e.saved_at))} ·
                          Activa
                        </small>
                      </div>
                      <Link
                        href={exams + "?open=" + encodeURIComponent(e.id)}
                        className="button secondary"
                        aria-label={"Abrir " + e.title}
                      >
                        Abrir
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="home-empty">
                  Todavía no tienes evaluaciones activas.
                </p>
              )}
            </article>
            <article className="card">
              <div className="section-title">
                <h2>Cola de correcciones</h2>
                <Link href={correction} className="text-link">
                  Ver correcciones
                </Link>
              </div>
              {data.stats.pending ? (
                <p className="home-warning">
                  <Clock size={16} aria-hidden />
                  {data.stats.pending} resultados por revisar ·{" "}
                  {data.stats.questions} preguntas pendientes
                </p>
              ) : (
                <p className="home-empty">
                  {data.stats.total
                    ? "Estás al día con las correcciones."
                    : "Las correcciones aparecerán al registrar resultados."}
                </p>
              )}
              <ul className="home-list">
                {data.queue.map((r) => (
                  <li key={r.id}>
                    <div>
                      <strong>
                        {r.students.last_names}, {r.students.first_names}
                      </strong>
                      <small>
                        {r.versions.exams.title} · {r.pending} pendientes
                      </small>
                    </div>
                    <Link
                      href={correction + "?open=" + encodeURIComponent(r.id)}
                      className="button secondary"
                    >
                      Continuar revisión
                    </Link>
                  </li>
                ))}
              </ul>
            </article>
          </section>
        </>
      )}
    </div>
  );
}
