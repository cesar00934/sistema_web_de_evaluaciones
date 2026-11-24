"use client";
import { useEffect, useState } from "react";
import { AcademicChart, ReviewCoverage } from "./academic-chart";
import Link from "next/link";
import {
  ArrowUpRight,
  FileText,
  Users,
  CheckCheck,
  Clock,
  ScanLine,
  BookOpen,
} from "lucide-react";
import { browserClient } from "@/lib/supabase/client";
import { Heading, Empty, errorText } from "./common";
import { useWorkspace } from "./workspace-context";
type Summary = {
  total: number;
  pending: number;
  average: number | null;
  maximum: number | null;
  minimum: number | null;
  passed: number;
  courses: { area: string; count: number; average: number }[];
  topics: { topic: string; percentage: number }[];
};
export function Dashboard() {
  const { id: ownerId } = useWorkspace();
  const [stats, setStats] = useState<Summary | null>(null),
    [students, setStudents] = useState<number | null>(null),
    [exams, setExams] = useState<number | null>(null),
    [recent, setRecent] = useState<
      {
        id: string;
        title: string;
        area: string;
        grade: string;
        bimester: string;
      }[]
    >([]),
    [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const db = browserClient();
        const [summary, students, exams, recent] = await Promise.all([
          db.rpc("academic_summary").abortSignal(signal),
          db
            .from("students")
            .select("id", { count: "exact", head: true })
            .eq("owner_id", ownerId)
            .abortSignal(signal),
          db
            .from("exams")
            .select("id", { count: "exact", head: true })
            .eq("owner_id", ownerId)
            .is("archived_at", null)
            .abortSignal(signal),
          db
            .from("exams")
            .select("id,title,area,grade,bimester")
            .eq("owner_id", ownerId)
            .is("archived_at", null)
            .order("created_at", { ascending: false })
            .limit(5)
            .abortSignal(signal),
        ]);
        if (signal.aborted) return;
        for (const result of [summary, students, exams, recent])
          if (result.error) throw result.error;
        setStats(summary.data);
        setStudents(students.count ?? 0);
        setExams(exams.count ?? 0);
        setRecent(recent.data ?? []);
      } catch (e) {
        if (!signal.aborted) setError(errorText(e));
      }
    }
    void load();
    return () => controller.abort();
  }, [ownerId]);
  return (
    <>
      <Heading
        eyebrow="SEGUIMIENTO ACADÉMICO"
        title="Resumen académico"
        description="Evaluaciones, resultados confirmados y trabajo pendiente."
      >
        <Link className="button" prefetch={false} href="/sistema/examenes">
          + Crear evaluación
        </Link>
      </Heading>
      {error && <div className="notice">{error}</div>}
      <section className="stat-grid">
        {[
          [FileText, "Evaluaciones", exams ?? "—", "Evaluaciones activas"],
          [Users, "Alumnos", students ?? "—", "Alumnos registrados"],
          [
            CheckCheck,
            "Promedio confirmado",
            stats?.average?.toFixed(2) ?? "—",
            "Excluye notas pendientes",
          ],
          [
            Clock,
            "Por revisar",
            stats?.pending ?? "—",
            "Resultados con revisión pendiente",
          ],
        ].map(([Icon, label, value, caption], i) => {
          const Component = Icon as typeof FileText;
          return (
            <article className="stat-card" key={i}>
              <div>
                <span>{String(label)}</span>
                <Component size={20} />
              </div>
              <strong>{String(value)}</strong>
              <small>{String(caption)}</small>
            </article>
          );
        })}
      </section>
      <div className="dashboard-grid analytics-grid">
        <section className="card">
          <div className="section-title">
            <h2>Estado de los resultados</h2>
            <Link
              prefetch={false}
              href="/sistema/resultados"
              className="text-link"
            >
              Ver reportes ↗
            </Link>
          </div>
          {stats ? (
            <ReviewCoverage total={stats.total} pending={stats.pending} />
          ) : (
            <p className="muted">
              {error
                ? "No se pudieron cargar los resultados."
                : "Cargando resultados…"}
            </p>
          )}
        </section>
        <section className="card">
          <h2>Temas con menor logro</h2>
          <p className="muted">Porcentaje del puntaje revisado por tema.</p>
          <AcademicChart
            maximum={100}
            rows={[...(stats?.topics ?? [])]
              .sort((a, b) => a.percentage - b.percentage)
              .slice(0, 5)
              .map((t) => ({
                label: t.topic,
                value: Number(t.percentage),
                detail: Number(t.percentage).toFixed(1) + " %",
              }))}
          />
        </section>
      </div>
      <div className="dashboard-grid">
        <section className="card">
          <div className="section-title">
            <h2>Evaluaciones recientes</h2>
            <Link
              prefetch={false}
              href="/sistema/examenes"
              className="text-link"
            >
              Ver todas ↗
            </Link>
          </div>
          {!recent.length ? (
            <Empty text="Crea tu primera evaluación con preguntas del banco." />
          ) : (
            recent.map((e) => (
              <Link
                className="recent-row"
                key={e.id}
                prefetch={false}
                href="/sistema/examenes"
              >
                <span className="file-icon">
                  <FileText size={21} />
                </span>
                <span>
                  <strong>{e.title}</strong>
                  <small>
                    {e.area} · {e.grade} · {e.bimester}
                  </small>
                </span>
                <ArrowUpRight size={18} />
              </Link>
            ))
          )}
        </section>
        <section className="card">
          <h2>Tu siguiente paso</h2>
          <p className="muted">Accesos rápidos para tu jornada.</p>
          {[
            [
              "/sistema/preguntas",
              "Construir el banco",
              "Organiza preguntas por tema.",
              BookOpen,
            ],
            [
              "/sistema/escaner",
              "Capturar respuestas",
              "Cámara o carga de imágenes.",
              ScanLine,
            ],
            [
              "/sistema/correccion",
              "Revisar y confirmar",
              "Resuelve lecturas pendientes.",
              CheckCheck,
            ],
          ].map(([href, title, desc, Icon]) => {
            const Component = Icon as typeof BookOpen;
            return (
              <Link
                className="quick-link"
                prefetch={false}
                href={String(href)}
                key={String(href)}
              >
                <Component size={22} />
                <span>
                  <strong>{String(title)}</strong>
                  <small>{String(desc)}</small>
                </span>
                <ArrowUpRight size={16} />
              </Link>
            );
          })}
        </section>
      </div>
    </>
  );
}
