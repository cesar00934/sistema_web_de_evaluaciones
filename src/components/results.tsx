"use client";
import { FileText, Table2, FileSpreadsheet } from "lucide-react";
import { ActionMenu } from "./action-menu";
import { X } from "lucide-react";
import { ResultsAnalytics, type ResultsSummary } from "./results-analytics";
import { TABLE_PAGE_SIZE } from "./common";
import { useTabState } from "./use-tab-state";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Heading, Empty, Pager, errorText, download } from "./common";
import { browserClient } from "@/lib/supabase/client";
import {
  emptyFilters,
  resultColumns,
  resultQuery,
  type Filters,
  type ResultRow,
    type ResultSort,
} from "@/lib/result-query";
import type { Answer, Item, Version } from "@/lib/domain";
import { AnswerReview } from "./answer-review";
import {
  itemReading,
  readingLabels,
  optionLabel,
  parseWrittenTranscript,
} from "@/lib/review-reading";
import { useWorkspace } from "./workspace-context";
import { DeleteConfirmation } from "./delete-confirmation";
interface ReviewScan {
  id: string;
  page_number: number;
  status: string;
  transcript: string;
  warning: string;
  created_at: string;
  answers: {
    question_id: string;
    selected: number | null;
    status: Answer["status"];
    confidence: number;
  }[];
}
interface Review {
  version: Version;
  scans: ReviewScan[];
  manual: {
    question_id: string;
    score: number;
    rubric: { text?: string; transcription?: string; selected?: string };
  }[];
  result: ResultRow;
}
async function saveTranscript(scanId: string, text: string) {
  const { error } = await browserClient().rpc("update_transcript", {
    p_scan: scanId,
    p_text: text,
  });
  if (error) throw error;
}
type QuestionFilter = "all" | "pending" | "doubtful" | "reviewed";

export function Results({ mode, target }: { mode: string; target?: string }) {
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const { id: ownerId } = useWorkspace();
  type ReviewLocation = Pick<
    ResultRow,
    "id" | "owner_id" | "student_id" | "version_id"
  >;
  const [location, setLocation] = useTabState<ReviewLocation | null>(
    mode + "-review",
    null,
  );
  const openedReview = useRef<string | null>(null);
  const [transcriptDrafts, setTranscriptDrafts] = useTabState<
    Record<string, string>
  >(mode + "-transcripts", {});
  const [questionFilter, setQuestionFilter] = useState<QuestionFilter>("all");
  const [editingQuestion, setEditingQuestion] = useState<string | null>(null);
  const [capturePage, setCapturePage] = useState<number | null>(null);
  const reviewPanelRef = useRef<HTMLElement>(null);
  const [storedFilters, setFilters] = useTabState<Filters>(mode + "-filters", {
      ...emptyFilters,
      owner: ownerId,
    }),
    [page, setPage] = useTabState(mode + "-page", 0),
    [rows, setRows] = useState<ResultRow[]>([]),
    [count, setCount] = useState(0),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [threshold, setThreshold] = useTabState(mode + "-approval-threshold", 55),
    [summary, setSummary] = useState<ResultsSummary | null>(null),
    [review, setReview] = useState<Review | null>(null),
    [resultToDelete, setResultToDelete] = useState<ResultRow | null>(null);

  const filters = useMemo(
    () => ({ ...emptyFilters, ...storedFilters, owner: ownerId }),
    [ownerId, storedFilters],
  );
  const invalidDates = Boolean(
    filters.from && filters.until && filters.from > filters.until,
  );
  const resultsRequestRef = useRef(0);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [sortOrder, setSortOrder] = useState<ResultSort>(
    "recent",
  );
  const [loadingResults, setLoadingResults] = useState(true);
  const [examSearch, setExamSearch] = useTabState(mode + "-exam-search", "");
  const [versionLabel, setVersionLabel] = useTabState(
    mode + "-version-label",
    "",
  );
  const [versionOptions, setVersionOptions] = useState<
    { id: string; label: string; exams: { title: string } }[]
  >([]);
  const [versionStatus, setVersionStatus] = useState("");
  useEffect(() => {
    const title = examSearch.trim();
    if (!title) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      setVersionStatus("Buscando…");
      const escaped = title.replace(/[\\%_]/g, "\\$&");
      const { data, error } = await browserClient()
        .from("versions")
        .select("id,label,exams!inner(title)")
        .eq("owner_id", ownerId)
        .ilike("exams.title", `%${escaped}%`)
        .order("created_at", { ascending: false })
        .limit(12)
        .abortSignal(request.signal);
      if (request.signal.aborted) return;
      const options = (data ?? []) as unknown as typeof versionOptions;
      setVersionOptions(options);
      setVersionStatus(
        error
          ? "No se pudo buscar evaluaciones."
          : options.length
            ? ""
            : "No hay versiones con ese título.",
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [examSearch, ownerId]);
  const [studentSearch, setStudentSearch] = useState("");
  const [studentLabel, setStudentLabel] = useTabState(
    mode + "-student-label",
    "",
  );
  const [studentOptions, setStudentOptions] = useState<
    {
      id: string;
      first_names: string;
      last_names: string;
      grade: string;
      section: string;
    }[]
  >([]);
  const [studentStatus, setStudentStatus] = useState("");
  useEffect(() => {
    const terms = studentSearch.trim().split(/\s+/).filter(Boolean);
    if (!terms.length) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      let query = browserClient()
        .from("students")
        .select("id,first_names,last_names,grade,section")
        .eq("owner_id", ownerId);
      for (const term of terms) {
        // Quote each pattern for PostgREST and escape SQL wildcard characters.
        const literal = term.replace(
          /[\\%_]/g,
          (character) => "\\" + character,
        );
        const pattern = JSON.stringify("%" + literal + "%");
        query = query.or(
          "first_names.ilike." + pattern + ",last_names.ilike." + pattern,
        );
      }
      const { data, error } = await query
        .order("last_names")
        .order("id")
        .limit(12)
        .abortSignal(request.signal);
      if (request.signal.aborted) return;
      setStudentOptions(data ?? []);
      setStudentStatus(
        error
          ? "No se pudo buscar alumnos."
          : data?.length
            ? ""
            : "No hay alumnos con ese nombre.",
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [ownerId, studentSearch]);

  const [summaryRevision, setSummaryRevision] = useState(0);
  useEffect(() => {
    if (invalidDates || mode === "correccion") return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSummary(null);
      const db = browserClient();

      const { data: summary, error: se } = await db
        .rpc("academic_dashboard", {
          p_threshold: threshold,
          p_area: filters.area,
          p_bimester: filters.bimester,
          p_grade: filters.grade,
          p_section: filters.section,
          p_student: filters.student,
          p_version: filters.version,
          p_pending: filters.pending,
          p_from: filters.from ? `${filters.from}T00:00:00-05:00` : null,
          p_until: filters.until
            ? new Date(
                Date.parse(`${filters.until}T00:00:00-05:00`) + 86400000,
              ).toISOString()
            : null,
        })
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (se) {
        setMessage(
          "No se pudo actualizar el análisis académico. Los resultados individuales están disponibles. " +
            errorText(se),
        );
        return;
      }
      setSummary(summary);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, invalidDates, mode, threshold, summaryRevision]);
  const load = useCallback(async () => {
    if (invalidDates) return;
    setLoadingResults(true);
    const request = ++resultsRequestRef.current;
    try {
      const db = browserClient();
      const { data, error, count } = await resultQuery(
        db,
        filters,
        true,
        sortOrder,
      ).range(page * TABLE_PAGE_SIZE, (page + 1) * TABLE_PAGE_SIZE - 1);
      if (request !== resultsRequestRef.current) return;
      if (error) throw error;
      setRows(data as unknown as ResultRow[]);
      setCount(count ?? 0);
    } catch (e) {
      if (request === resultsRequestRef.current) {
        setRows([]);
        setCount(0);
        setMessage(errorText(e));
      }
    } finally {
      if (request === resultsRequestRef.current) setLoadingResults(false);
    }
  }, [filters, page, invalidDates, sortOrder]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(timer);
      resultsRequestRef.current++;
    };
  }, [load]);
  const open = useCallback(
    async (result: ReviewLocation) => {
      openedReview.current = result.id;
      try {
        const db = browserClient(),
          [v, s, m, current] = await Promise.all([
            db
              .from("versions")
              .select("id,exam_id,label,questions,items,page_count")
              .eq("id", result.version_id)
              .eq("owner_id", result.owner_id)
              .single(),
            db
              .from("scans")
              .select(
                "id,page_number,status,transcript,warning,created_at,answers(question_id,selected,status,confidence)",
              )
              .eq("version_id", result.version_id)
              .eq("owner_id", result.owner_id)
              .eq("student_id", result.student_id)
              .order("page_number")
              .order("created_at")
              .order("id"),
            db
              .from("manual_grades")
              .select("question_id,score,rubric")
              .eq("version_id", result.version_id)
              .eq("owner_id", result.owner_id)
              .eq("student_id", result.student_id),
            db
              .from("results")
              .select(resultColumns)
              .eq("id", result.id)
              .eq("owner_id", result.owner_id)
              .single(),
          ]);
        for (const r of [v, s, m, current]) if (r.error) throw r.error;
        setLocation({
          id: result.id,
          owner_id: result.owner_id,
          student_id: result.student_id,
          version_id: result.version_id,
        });
        setReview({
          version: v.data!,
          scans: s.data ?? [],
          manual: m.data!,
          result: current.data as unknown as ResultRow,
        });
      } catch (e) {
        setMessage(errorText(e));
      }
    },
    [setLocation],
  );
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    void browserClient()
      .from("results")
      .select("id,owner_id,student_id,version_id")
      .eq("owner_id", ownerId)
      .eq("id", target)
      .abortSignal(controller.signal)
      .single()
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) setMessage("No se pudo abrir el resultado solicitado.");
        else void open(data);
      });
    return () => controller.abort();
  }, [target, ownerId, open]);
  useEffect(() => {
    if (
      !target &&
      location &&
      location.owner_id === ownerId &&
      openedReview.current !== location.id
    )
      void open(location);
  }, [location, ownerId, open, target]);
  async function manual(e: React.FormEvent<HTMLFormElement>, item: Item) {
    e.preventDefault();
    if (!review || busy) return false;
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const score = Number(f.get("score"));
      const rubric = {
        text: String(f.get("rubric") ?? ""),
        transcription: String(f.get("transcription") ?? ""),
        selected: String(f.get("selected") ?? ""),
      };
      const { data: updated, error } = await browserClient().rpc("review_answer", {
        p_version: review.version.id,
        p_student: review.result.student_id,
        p_question: item.questionId,
        p_score: score,
        p_rubric: rubric,
      });
      if (error) throw error;
      setReview((current) => {
        if (!current || current.result.id !== updated.id || current.result.owner_id !== updated.owner_id) return current;
        return {
          ...current,
          result: { ...current.result, ...updated },
          manual: [
            ...current.manual.filter((m) => m.question_id !== item.questionId),
            { question_id: item.questionId, score, rubric },
          ],
          scans: current.scans.map((scan) => scan.status === "replaced" ? scan : {
            ...scan,
            status: updated.pending === 0 ? "processed" : "ambiguous",
          }),
        };
      });
      setMessage("Corrección guardada.");
      setSummaryRevision((v) => v + 1);
      void load();
      return true;
    } catch (e) {
      setMessage(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function removeResult() {
    const result = resultToDelete;
    if (busy || !result || result.owner_id !== ownerId) return;

    setBusy(true);
    setMessage("");
    try {
      const db = browserClient();
      const args = {
        p_result: result.id,
        p_updated_at: result.updated_at,
      };
      const { data: paths, error } = await db.rpc("delete_result", args);
      if (error) throw error;

      if (paths.length > 0) {
        for (let offset = 0; offset < paths.length; offset += 100) {
          const { error: storageError } = await db.storage
            .from("scans")
            .remove(paths.slice(offset, offset + 100));
          if (storageError) throw storageError;
        }
        const { data: remaining, error: deleteError } = await db.rpc(
          "delete_result",
          args,
        );
        if (deleteError) throw deleteError;
        if (remaining.length > 0)
          throw Error("Aún quedan imágenes por eliminar. Vuelve a intentarlo.");
      }

      if (
        review?.result.id === result.id &&
        review.result.owner_id === ownerId
      ) {
        setReview(null);
        setLocation(null);
      }
      setMessage("Resultado e imágenes eliminados.");
      setSummaryRevision((v) => v + 1);
      if (page > 0 && rows.length === 1) setPage(page - 1);
      else await load();
    } catch (e) {
      setMessage(`No se completó la eliminación. ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  }
  async function exportReport(format: string) {
    setBusy(true);
    try {
      const params = new URLSearchParams({
        ...Object.fromEntries(
          Object.entries(filters).map(([k, v]) => [k, String(v)]),
        ),
        format,
        threshold: String(threshold),
      });
      const response = await fetch(`/api/reports?${params}`);
      if (!response.ok) throw Error((await response.json()).error);
      download(
        await response.blob(),
        format === "pdf"
          ? "registro-calificaciones.pdf"
          : `resultados.${format}`,
      );
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const filter = (key: keyof Filters, value: string | boolean) => {
    if (key === "version") setVersionLabel("");
    if (key === "student") setStudentLabel("");
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(0);
  };
  const resultId = review?.result.id;
  useEffect(() => {
    if (resultId) reviewPanelRef.current?.scrollIntoView({ block: "start" });
  }, [resultId]);

  const activePages = new Set(
    review?.scans
      .filter((scan) => scan.status !== "replaced")
      .map((scan) => scan.page_number),
  );
  const pages = Array.from(
    { length: review?.version.page_count ?? 0 },
    (_, index) => index + 1,
  );
  const missingPages = pages.filter((number) => !activePages.has(number));
  const pageInView = capturePage ?? review?.scans[0]?.page_number ?? pages[0];
  const manualById = new Map(
    review?.manual.map((entry) => [entry.question_id, entry]),
  );
  const questionById = new Map(
    review?.version.questions.map((question) => [question.id, question]),
  );
  const questions = [...(review?.version.items ?? [])]
    .sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true }))
    .map((item) => {
      const reading = itemReading(item, review?.scans ?? []);
      const existing = manualById.get(item.questionId);
      const capture = review?.scans.find(
        (scan) => scan.page_number === item.page && scan.status !== "replaced",
      );
      return {
        item,
        reading,
        existing,
        capture,
        question: questionById.get(item.questionId.split("#")[0]),
        pending: reading.pending && !existing,
        doubtful:
          !existing &&
          ["ambiguous", "multiple", "conflict"].includes(reading.state),
        canEdit:
          (reading.state !== "missing" && reading.state !== "conflict") ||
          Boolean(existing),
      };
    });
  const pendingQuestions = questions.filter((row) => row.pending);
  const actionable = pendingQuestions.filter((row) => row.canEdit);
  const visibleQuestions = questions.filter(
    (row) =>
      questionFilter === "all" ||
      (questionFilter === "pending" && row.pending) ||
      (questionFilter === "doubtful" && row.doubtful) ||
      (questionFilter === "reviewed" && row.existing),
  );
  const visibleMissing = visibleQuestions.filter(
    (row) => row.reading.state === "missing" && !row.existing,
  );
  const visibleReady = visibleQuestions.filter(
    (row) => row.reading.state !== "missing" || row.existing,
  );
  const activeQuestionIndex = actionable.findIndex(
    ({ item }) => item.questionId === editingQuestion,
  );
  function jumpToPending(direction: number) {
    const index =
      activeQuestionIndex === -1 ? 0 : activeQuestionIndex + direction;
    const target = actionable[index];
    if (!target) return;
    setQuestionFilter("pending");
    setEditingQuestion(target.item.questionId);
    requestAnimationFrame(() => {
      const row = document.getElementById("corregir-" + target.item.questionId);
      row?.scrollIntoView({ block: "nearest" });
      row
        ?.querySelector<HTMLElement>("input, select, textarea")
        ?.focus({ preventScroll: true });
    });
  }
  function renderAnswer(row: (typeof questions)[number]) {
    const { item, capture } = row;
    const transcript =
      capture && row.reading.state !== "conflict"
        ? parseWrittenTranscript(capture.transcript).find(
            (entry) => entry.questionId === item.questionId,
          )
        : undefined;
    return (
      <AnswerReview
        key={review!.result.id + ":" + item.questionId}
        draftScope={review!.result.id}
        item={item}
        question={row.question}
        reading={row.reading}
        existing={row.existing}
        transcript={transcript}
        editing={editingQuestion === item.questionId}
        canEdit={row.canEdit}
        busy={busy}
        onEdit={() => setEditingQuestion(item.questionId)}
        onSave={manual}
        onClose={() => setEditingQuestion(null)}
      />
    );
  }
  const focusedReview = Boolean(review && mode === "correccion");
  const selectedResult = filters.student
    ? rows.find((row) => row.student_id === filters.student)
    : undefined;
  const selectedStudentName =
    studentLabel ||
    (selectedResult
      ? `${selectedResult.students.last_names}, ${selectedResult.students.first_names}`
      : "");
  return (
    <>
      {!focusedReview && (
        <Heading
          title={
            mode === "correccion"
              ? "Revisión y corrección"
              : "Resultados y análisis"
          }
          description={
            mode === "correccion"
              ? "Confirma respuestas y asigna puntajes con criterio docente."
              : "Notas guardadas y evidencia para acompañar el aprendizaje."
          }
        >
          {mode !== "correccion" && (
            <ActionMenu
              label="Exportar resultados"
              caption="Exportar"
              disabled={busy || invalidDates}
              actions={["xlsx", "pdf", "csv"].map((f) => ({
                label: "Exportar " + (f === "xlsx" ? "Excel" : f.toUpperCase()),
                icon:
                  f === "pdf"
                    ? FileText
                    : f === "xlsx"
                      ? FileSpreadsheet
                      : Table2,
                run: () => void exportReport(f),
              }))}
            />
          )}
        </Heading>
      )}
      {message && !focusedReview && (
        <div role="status" className="notice">
          {message}
        </div>
      )}
      {!focusedReview && (
        <section className="card filters" aria-label="Filtrar resultados">
          <div className="result-filter-grid">
            <div className="result-lookup">
              <label>
                Buscar evaluación
                <input
                  type="search"
                  placeholder="Escribe el título de la evaluación"
                  maxLength={200}
                  value={examSearch}
                  onChange={(event) => {
                    setExamSearch(event.target.value);
                    setVersionOptions([]);
                    setVersionStatus("");
                  }}
                />
              </label>
              {examSearch.trim() &&
                (versionOptions.length ? (
                  <ul
                    className="result-version-options"
                    aria-label="Versiones encontradas"
                  >
                    {versionOptions.map((version) => (
                      <li key={version.id}>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            filter("version", version.id);
                            setVersionLabel(
                              `${version.exams.title} · ${version.label}`,
                            );
                            setExamSearch("");
                          }}
                        >
                          <strong>{version.exams.title}</strong>
                          <span>{version.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted" role="status">
                    {versionStatus || "Buscando…"}
                  </p>
                ))}

              {filters.version && (
                <button
                  type="button"
                  className="text-button result-selection"
                  onClick={() => filter("version", "")}
                >
                  {versionLabel || "Versión seleccionada"} · Quitar
                </button>
              )}
            </div>
            <div className="result-lookup">
              <div className="result-student-field">
                <label>
                  Buscar alumno
                  <input
                    type="text"
                    placeholder={
                      filters.student
                        ? "Filtro por alumno activo"
                        : "Nombre o apellido"
                    }
                    maxLength={120}
                    value={
                      filters.student ? selectedStudentName : studentSearch
                    }
                    onFocus={(event) => {
                      if (filters.student) event.target.select();
                    }}
                    onChange={(event) => {
                      if (filters.student) filter("student", "");
                      setStudentSearch(event.target.value);
                      setStudentOptions([]);
                      setStudentStatus("");
                    }}
                  />
                </label>
                {filters.student && (
                  <button
                    type="button"
                    className="icon-button result-student-clear"
                    aria-label="Quitar filtro de alumno"
                    onClick={() => filter("student", "")}
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                )}
              </div>
              {studentSearch.trim() &&
                (studentOptions.length ? (
                  <ul
                    className="result-version-options"
                    aria-label="Alumnos encontrados"
                  >
                    {studentOptions.map((candidate) => (
                      <li key={candidate.id}>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            filter("student", candidate.id);
                            setStudentLabel(
                              candidate.last_names +
                                ", " +
                                candidate.first_names,
                            );
                            setStudentSearch("");
                          }}
                        >
                          <strong>
                            {candidate.last_names}, {candidate.first_names}
                          </strong>
                          <span>
                            {candidate.grade} · {candidate.section}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <small className="muted" role="status">
                    {studentStatus || "Buscando…"}
                  </small>
                ))}
            </div>
            <label>
              Escaneado desde
              <input
                type="date"
                value={filters.from}
                max={filters.until || undefined}
                onChange={(event) => filter("from", event.target.value)}
              />
            </label>
            <label>
              Escaneado hasta
              <input
                type="date"
                value={filters.until}
                min={filters.from || undefined}
                onChange={(event) => filter("until", event.target.value)}
              />
            </label>
          </div>
          {invalidDates && (
            <p className="error" role="alert">
              La fecha final debe ser igual o posterior a la inicial.
            </p>
          )}
          <div className="result-filter-actions">
            {mode !== "correccion" && (
              <button
                type="button"
                className="secondary"
                aria-expanded={showMoreFilters}
                aria-controls="result-extra-filters"
                onClick={() => setShowMoreFilters((open) => !open)}
              >
                Más filtros
              </button>
            )}
            {mode !== "correccion" && (
              <label className="result-pending-filter">
                <input
                  type="checkbox"
                  checked={filters.pending}
                  onChange={(e) => filter("pending", e.target.checked)}
                />
                Solo pendientes
              </label>
            )}
            {(filters.area ||
              filters.grade ||
              filters.section ||
              filters.bimester ||
              filters.pending ||
              filters.version ||
              filters.student ||
              filters.from ||
              filters.until ||
              examSearch ||
              studentSearch) && (
              <button
                type="button"
                className="text-button result-clear"
                onClick={() => {
                  setFilters({ ...emptyFilters, owner: ownerId });
                  setPage(0);
                  setExamSearch("");
                  setVersionLabel("");
                  setStudentSearch("");
                  setStudentLabel("");
                  setStudentOptions([]);
                  setVersionOptions([]);
                }}
              >
                Limpiar filtros
              </button>
            )}
          </div>
          {mode !== "correccion" && (
            <div hidden={!showMoreFilters} id="result-extra-filters">
              <div className="result-filter-grid">
                {(
                  [
                    ["area", "Área"],
                    ["grade", "Grado"],
                    ["section", "Sección"],
                    ["bimester", "Bimestre"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      maxLength={200}
                      value={filters[key]}
                      onChange={(e) => filter(key, e.target.value)}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
      {mode !== "correccion" && summary && (
        <ResultsAnalytics
          summary={summary}
          threshold={threshold}
          onThreshold={(v) => {
            setSummary(null);
            setThreshold(v);
          }}
        />
      )}
      {review && (
        <section className="card review correction-panel" ref={reviewPanelRef}>
          <header className="correction-header">
            <div>
              <h2>
                {review.result.students.last_names},{" "}
                {review.result.students.first_names}
              </h2>
              <p>
                {review.result.versions.exams.title} · {review.version.label}
              </p>
            </div>
            <p className="correction-grade">
              <strong>Nota {Number(review.result.grade).toFixed(2)}</strong> ·{" "}
              {review.result.pending
                ? `${review.result.pending} ${review.result.pending === 1 ? "pendiente" : "pendientes"}`
                : "Confirmada"}
            </p>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                setReview(null);
                setLocation(null);
                setEditingQuestion(null);
                setCapturePage(null);
                setQuestionFilter("all");
                setMessage("");
              }}
            >
              Cerrar revisión
            </button>
          </header>
          {focusedReview && message && (
            <p className="notice correction-feedback" role="status">
              {message}
            </p>
          )}
          {missingPages.length > 0 && (
            <p className="notice correction-feedback" role="status">
              <strong>
                {missingPages.length === 1
                  ? "Falta la página"
                  : "Faltan las páginas"}{" "}
                {missingPages.join(", ")}.
              </strong>{" "}
              Sus preguntas quedan pendientes.
            </p>
          )}
          <div className="correction-layout">
            {review.scans.length > 0 && (
              <details className="correction-captures">
                <summary>
                  Lecturas por página · {activePages.size} de {pages.length}{" "}
                  procesadas
                </summary>
                <label className="correction-page-select">
                  Página
                  <select
                    value={pageInView}
                    onChange={(event) =>
                      setCapturePage(Number(event.target.value))
                    }
                  >
                    {pages.map((pageNumber) => (
                      <option key={pageNumber} value={pageNumber}>
                        {pageNumber}
                        {activePages.has(pageNumber)
                          ? " · Procesada"
                          : " · Falta"}
                      </option>
                    ))}
                  </select>
                </label>
                {review.scans
                  .filter((scan) => scan.page_number === pageInView)
                  .map((scan) => (
                    <details key={scan.id} className="correction-reading">
                      <summary>
                        {readingLabels[scan.status] ?? "Lectura disponible"} ·{" "}
                        {new Date(scan.created_at).toLocaleString("es-PE")}
                      </summary>
                      {scan.warning && <p className="muted">{scan.warning}</p>}
                      {scan.answers.map((answer) => {
                        const item = review.version.items.find(
                          (entry) => entry.questionId === answer.question_id,
                        );
                        return (
                          <div className="metric-row" key={answer.question_id}>
                            <span>
                              Pregunta {item?.label ?? answer.question_id}
                            </span>
                            <span>
                              {answer.selected == null
                                ? "Sin selección"
                                : optionLabel(item, answer.selected)}{" "}
                              · {readingLabels[answer.status]}
                            </span>
                          </div>
                        );
                      })}
                      {parseWrittenTranscript(scan.transcript).length === 0 && (
                        <form
                          onSubmit={async (event) => {
                            event.preventDefault();
                            if (busy) return;
                            const value = String(
                              new FormData(event.currentTarget).get(
                                "transcript",
                              ) ?? "",
                            );
                            setBusy(true);
                            try {
                              await saveTranscript(scan.id, value);
                              setTranscriptDrafts((drafts) => {
                                const next = { ...drafts };
                                delete next[scan.id];
                                return next;
                              });
                              await open(review.result);
                              setMessage("Transcripción guardada.");
                            } catch (error) {
                              setMessage(errorText(error));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          <label>
                            Transcripción de la página
                            <textarea
                              name="transcript"
                              rows={2}
                              value={
                                transcriptDrafts[scan.id] ?? scan.transcript
                              }
                              onChange={(event) =>
                                setTranscriptDrafts((drafts) => ({
                                  ...drafts,
                                  [scan.id]: event.target.value,
                                }))
                              }
                            />
                          </label>
                          <button
                            type="submit"
                            className="secondary"
                            disabled={busy}
                          >
                            Guardar transcripción
                          </button>
                        </form>
                      )}
                      {(scan.status === "replaced" ||
                        review.scans.filter(
                          (entry) =>
                            entry.page_number === scan.page_number &&
                            entry.status !== "replaced",
                        ).length > 1) && (
                        <button
                          className="secondary"
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const { error } = await browserClient().rpc(
                                "resolve_scan",
                                { p_scan: scan.id },
                              );
                              if (error) throw error;
                              await open(review.result);
                              setSummaryRevision((v) => v + 1);
                              await load();
                              setMessage("Lectura seleccionada.");
                            } catch (error) {
                              setMessage(errorText(error));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          Usar esta lectura
                        </button>
                      )}
                    </details>
                  ))}
              </details>
            )}
            <div className="correction-questions">
              <div className="correction-question-tools">
                <div
                  className="correction-filters"
                  role="group"
                  aria-label="Filtrar preguntas"
                >
                  {(
                    [
                      ["all", "Todas", questions.length],
                      ["pending", "Pendientes", pendingQuestions.length],
                      [
                        "doubtful",
                        "Dudosas",
                        questions.filter((row) => row.doubtful).length,
                      ],
                      ["reviewed", "Revisadas", manualById.size],
                    ] as const
                  ).map(([value, label, count]) => (
                    <button
                      type="button"
                      key={value}
                      className="secondary"
                      aria-pressed={questionFilter === value}
                      onClick={() => setQuestionFilter(value)}
                    >
                      {label} <span>{count}</span>
                    </button>
                  ))}
                </div>
                {!!actionable.length && (
                  <div
                    className="correction-navigation"
                    role="group"
                    aria-label="Navegar pendientes"
                  >
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy || activeQuestionIndex <= 0}
                      onClick={() => jumpToPending(-1)}
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={
                        busy || activeQuestionIndex === actionable.length - 1
                      }
                      onClick={() => jumpToPending(1)}
                    >
                      Siguiente pendiente
                    </button>
                  </div>
                )}
              </div>
              {visibleReady.map(renderAnswer)}
              {missingPages.map((pageNumber) => {
                const group = visibleMissing.filter(
                  (row) => row.item.page === pageNumber,
                );
                return group.length ? (
                  <details key={pageNumber} className="correction-missing">
                    <summary>
                      Página {pageNumber} · {group.length}{" "}
                      {group.length === 1
                        ? "pregunta pendiente"
                        : "preguntas pendientes"}
                    </summary>
                    {group.map(renderAnswer)}
                  </details>
                ) : null;
              })}
              {!visibleQuestions.length && (
                <p className="muted">No hay preguntas con este filtro.</p>
              )}
            </div>
          </div>
        </section>
      )}
      {!focusedReview && (
        <section id="detalle-resultados" className="card">
          <div className="section-title">
            <h2>
              {filters.student
                ? "Historial del alumno"
                : "Resultados individuales"}{" "}
              · {count}
            </h2>
            <label className="result-sort">
              <span>Ordenar por</span>
              <select
                value={sortOrder}
                onChange={(e) => {
                  setSortOrder(e.target.value as typeof sortOrder);
                  setPage(0);
                }}
              >
                <option value="recent">Actualización más reciente</option>
                <option value="scan">Escaneo más reciente</option>
                <option value="oldest">Actualización más antigua</option>
                <option value="grade">Nota registrada más alta</option>
              </select>
            </label>
            <button
              className="text-button"
              onClick={() => {
                setSummaryRevision((v) => v + 1);
                void load();
              }}
            >
              Actualizar
            </button>
          </div>
          {loadingResults ? (
            <p role="status">Actualizando resultados…</p>
          ) : !rows.length ? (
            <Empty text="No hay resultados para los filtros seleccionados." />
          ) : (
            <div className="table-wrap">
              <table className="result-detail-table">
                <thead>
                  <tr>
                    <th>Alumno</th>
                    {mode === "correccion" && <th>Grado y sección</th>}
                    <th>Evaluación</th>
                    <th>Puntaje</th>
                    <th>Nota</th>
                    <th>Estado</th>
                    <th>Actualizado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} data-result-id={r.id}>
                      <td>
                        <strong>
                          {r.students.last_names}, {r.students.first_names}
                        </strong>
                        {mode !== "correccion" && (
                          <small>
                            {r.students.grade} · {r.students.section}
                          </small>
                        )}
                      </td>
                      {mode === "correccion" && (
                        <td>
                          {[r.students.grade, r.students.section]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                      )}
                      <td>
                        {r.versions.exams.title}
                        {mode !== "correccion" && (
                          <small>
                            {r.versions.label} · {r.versions.exams.area}
                          </small>
                        )}
                      </td>
                      <td>
                        {(
                          Number(r.automatic_score) + Number(r.manual_score)
                        ).toFixed(2)}{" "}
                        / {Number(r.maximum_score).toFixed(2)}
                      </td>
                      <td>
                        {Number(r.grade).toFixed(2)} /{" "}
                        {r.versions.scale_maximum}
                      </td>
                      <td>
                        {r.pending
                          ? `${r.pending} ${r.pending === 1 ? "pendiente" : "pendientes"}`
                          : "Confirmado"}
                      </td>
                      <td>
                        {new Date(r.updated_at).toLocaleDateString("es-PE", {
                          timeZone: "America/Lima",
                        })}
                      </td>
                      <td>
                        <div className="result-row-actions">
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={async () => {
                              setQuestionFilter("all");
                              setEditingQuestion(null);
                              setCapturePage(null);
                              setMessage("");
                              setBusy(true);
                              try {
                                await open(r);
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            Revisar
                          </button>
                          {r.owner_id === ownerId && (
                            <>
                              <button
                                className="text-button"
                                onClick={() => {
                                  filter("student", r.student_id);
                                  setStudentLabel(
                                    r.students.last_names +
                                      ", " +
                                      r.students.first_names,
                                  );
                                }}
                              >
                                Ver perfil académico
                              </button>
                              <button
                                type="button"
                                className="danger"
                                disabled={busy}
                                onClick={() => {
                                  setResultToDelete(r);
                                  deleteDialogRef.current?.showModal();
                                }}
                              >
                                Eliminar
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager page={page} count={count} setPage={setPage} />
        </section>
      )}
      <DeleteConfirmation
        dialogRef={deleteDialogRef}
        title="Eliminar resultado"
        description="Se borrarán definitivamente la nota, las respuestas, las revisiones y las imágenes de este resultado."
        onConfirm={() => void removeResult()}
      >
        {resultToDelete && (
          <p>
            <strong>
              {resultToDelete.students.last_names},{" "}
              {resultToDelete.students.first_names}
            </strong>
            <br />
            Evaluación «{resultToDelete.versions.exams.title}» · Versión{" "}
            {resultToDelete.versions.label}
          </p>
        )}
      </DeleteConfirmation>
    </>
  );
}
