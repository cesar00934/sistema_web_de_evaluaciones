"use client";
import { useTabState } from "./use-tab-state";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Heading, Empty, Pager, useRows, errorText } from "./common";
import { CatalogInput, AssetSelect, useCatalog } from "./catalog";
import { QuestionComposer, blankQuestion } from "./question-composer";
import { useWorkspace } from "./workspace-context";
import { DeleteConfirmation } from "./delete-confirmation";
import {
  defaultExamSettings,
  institutionalDefaults,
} from "@/lib/editor-defaults";
import {
  questionSchema,
  type Exam,
  type Version,
  type Question,
} from "@/lib/domain";
import { browserClient } from "@/lib/supabase/client";
import { evaluationQuestionIds } from "@/lib/evaluation";
const pageSize = 10;
const tabs = [
  "Datos académicos",
  "Diseño del examen",
  "Calificación",
  "Preguntas",
  "Vista previa",
] as const;
type EditorTab = (typeof tabs)[number];
type VersionListEntry = Pick<
  Version,
  "id" | "exam_id" | "label" | "page_count"
> & {
  automatic_revision: number | null;
  exams: { revision: number };
};
export function ExamEditor({ target }: { target?: string }) {
  const { id: ownerId } = useWorkspace(),
    catalog = useCatalog();
  const [search, setSearch] = useTabState("exam-search", ""),
    [page, setPage] = useTabState("exam-page", 0),
    [editing, setEditing] = useTabState<Exam | null>("exam", null),
    [dirty, setDirty] = useTabState("exam-dirty", false),
    [savedAt, setSavedAt] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [question, setQuestion] = useTabState<Question | null>(
      "exam-question",
      null,
    ),
    [bankIds, setBankIds] = useTabState<string[]>("exam-bank", []),
    [query, setQuery] = useState(""),
    [bankPage, setBankPage] = useState(0),
    [active, setActive] = useState<Exam | null>(null),
    [examToArchive, setExamToArchive] = useState<Exam | null>(null),
    [versions, setVersions] = useState<VersionListEntry[]>([]),
    [loadingDocuments, setLoadingDocuments] = useState(false),
    [versionPage, setVersionPage] = useState(0),
    [versionCount, setVersionCount] = useState(0),
    [versionToRemove, setVersionToRemove] = useState<VersionListEntry | null>(
      null,
    ),
    [preview, setPreview] = useState("");
  const [tab, setTab] = useTabState<EditorTab>("exam-tab", "Datos académicos");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState("saved_at");
  const defaults = useRef<Record<string, unknown>>(defaultExamSettings());
  const archiveDialogRef = useRef<HTMLDialogElement>(null);
  const versionDialogRef = useRef<HTMLDialogElement>(null);
  const preloadRef = useRef<{
    key: string;
    result: ReturnType<typeof fetchVersions>;
  } | null>(null);
  const documentPanelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (active) documentPanelRef.current?.scrollIntoView({ block: "start" });
  }, [active]);
  const { rows, count, error, loading, load } = useRows<
    Exam & { saved_at: string }
  >(
    "exams",
    "owner_id,id,title,area,level,grade,section,bimester,unit,teacher_id,scale_maximum,question_ids,settings,revision,saved_at",
    search,
    "title",
    page,
    sort,
    "archived_at",
    pageSize,
    sort === "title",
    filters,
  );
  const [bankOpen, setBankOpen] = useState(false);
  const bank = useRows<{ id: string; prompt: string; payload: Question }>(
    "questions",
    "id,prompt,payload",
    query,
    "prompt",
    bankPage,
    "prompt",
    undefined,
    pageSize,
    true,
    undefined,
    Boolean(editing && tab === "Preguntas" && bankOpen),
  );
  useEffect(() => {
    void browserClient()
      .from("settings")
      .select("institution,preferences")
      .eq("owner_id", ownerId)
      .maybeSingle()
      .then(({ data }) => {
        if (data)
          defaults.current = {
            ...defaultExamSettings(),
            institution: data.institution,
            institutional: { ...institutionalDefaults, ...data.preferences },
          };
      });
  }, [ownerId]);
  useEffect(() => {
    if (!editing || !dirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [editing, dirty]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const questions = (editing?.settings.localQuestions ?? []) as Question[];
  const design = {
    ...institutionalDefaults,
    ...((editing?.settings.institutional as Record<string, unknown>) ?? {}),
  };
  function change(key: keyof Exam, value: unknown) {
    setEditing((e) => (e ? { ...e, [key]: value } : e));
    setPreview("");
    setDirty(true);
  }
  function setting(key: string, value: unknown) {
    setEditing((e) =>
      e ? { ...e, settings: { ...e.settings, [key]: value } } : e,
    );
    setPreview("");
    setDirty(true);
  }
  function decoration(key: string, value: unknown) {
    setting("institutional", { ...design, [key]: value });
  }
  function updateQuestions(next: Question[]) {
    setEditing((e) =>
      e
        ? {
            ...e,
            question_ids: next.map((q) => q.id),
            settings: { ...e.settings, localQuestions: next },
          }
        : e,
    );
    setPreview("");
    setDirty(true);
  }
  function start() {
    if (
      (dirty || question) &&
      !window.confirm(
        "Hay cambios sin guardar. ¿Descartar el borrador y crear otra evaluación?",
      )
    )
      return;
    setTab("Datos académicos");
    setPreview("");
    setActive(null);
    setQuestion(null);
    setEditing({
      id: crypto.randomUUID(),
      owner_id: ownerId,
      revision: 0,
      title: "",
      area: "MATEMÁTICA",
      level: "PRIMARIA",
      grade: "1",
      section: "",
      bimester: "BIMESTRE I",
      unit: "UNIDAD 1",
      scale_maximum: 20,
      question_ids: [],
      settings: structuredClone(defaults.current),
    });
    setDirty(false);
    setSavedAt("");
    setBankIds([]);
  }
  async function edit(exam: Exam) {
    if (
      busy ||
      ((dirty || question) &&
        !window.confirm("Hay cambios sin guardar. ¿Abrir otra evaluación?"))
    )
      return;
    setBusy(true);
    try {
      let local = exam.settings.localQuestions as Question[] | undefined;
      if (!local) {
        const { data, error } = await browserClient()
          .from("questions")
          .select("id,payload")
          .eq("owner_id", ownerId)
          .in("id", exam.question_ids);
        if (error) throw error;
        local = exam.question_ids.map((id) => {
          const q = data.find((q) => q.id === id);
          if (!q)
            throw Error("No se encontró una pregunta del examen anterior.");
          return questionSchema.parse(q.payload);
        });
      }
      setTab("Datos académicos");
      setPreview("");
      setActive(null);
      setEditing({
        ...exam,
        settings: {
          ...defaults.current,
          ...exam.settings,
          institutional: {
            ...institutionalDefaults,
            ...((defaults.current.institutional as object) ?? {}),
            ...((exam.settings.institutional as object) ?? {}),
          },
          localQuestions: local,
        },
      });
      setBankIds([]);
      setQuestion(null);
      setDirty(false);
      setSavedAt("Guardado en la base de datos");
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const openInitial = useEffectEvent((exam?: Exam) =>
    exam ? void edit(exam) : start(),
  );
  const initialAction = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!target || initialAction.current === target) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      if (target === "nuevo") {
        initialAction.current = target;
        openInitial();
        return;
      }
      const { data, error } = await browserClient()
        .from("exams")
        .select("*")
        .eq("owner_id", ownerId)
        .eq("id", target)
        .is("archived_at", null)
        .abortSignal(controller.signal)
        .single();
      if (controller.signal.aborted) return;
      initialAction.current = target;
      if (error) setMessage("No se pudo abrir la evaluación solicitada.");
      else openInitial(data);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [target, ownerId]);
  function payload() {
    if (!editing) throw Error("Abre una evaluación");
    return {
      ...editing,
      scale_maximum: Number(editing.scale_maximum),
      settings: {
        ...editing.settings,
        localQuestions: questions,
        scoringMode: editing.settings.scoringMode ?? "manual",
        total: Number(editing.settings.total ?? 40),
        columns: Number(editing.settings.columns ?? 2),
      },
      revision: editing.revision ?? 0,
      bankIds,
    };
  }
  async function save() {
    setBusy(true);
    try {
      const data = payload();
      if (!data.title.trim()) throw Error("Escribe el título para guardar");
      const encoded = JSON.stringify(data);
      if (new TextEncoder().encode(encoded).length > 3_500_000)
        throw Error("La evaluación es demasiado grande. Divide sus preguntas.");
      const response = await fetch("/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: encoded,
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setEditing((e) => (e ? { ...e, revision: result.revision } : e));
      setDirty(false);
      setSavedAt(`Guardado ${new Date().toLocaleTimeString("es-PE")}`);
      setMessage(
        `Evaluación guardada. ${bankIds.length} preguntas marcadas para el banco.`,
      );
      const onFirstUnfilteredPage = page === 0 && search === "";
      setPage(0);
      setSearch("");
      await Promise.all([
        onFirstUnfilteredPage ? load() : undefined,
        bank.load(),
        catalog.reload(),
      ]);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function showDocuments(exam: Exam) {
    if (busy) return;
    if (editing?.id === exam.id && dirty) {
      setMessage(
        "Guarda los cambios de la evaluación antes de abrir la hoja OMR y el PDF.",
      );
      return;
    }
    setBusy(true);
    setMessage("");
    setLoadingDocuments(true);
    setVersions([]);
    setVersionCount(0);
    setVersionPage(0);
    setActive(exam);
    try {
      const pending = preloadRef.current;
      preloadRef.current = null;
      const first = await (pending?.key === versionKey(exam)
        ? pending.result
        : fetchVersions(exam.id, 0));
      const existing = first.list;
      setVersions(existing);
      setVersionCount(first.count);
      if (
        !existing.some(
          (version) => version.automatic_revision === version.exams?.revision,
        )
      ) {
        const result = await requestVersion({
          examId: exam.id,
          automatic: true,
          revision: exam.revision,
        });
        if (result.created) {
          setVersions([result.version, ...existing].slice(0, pageSize));
          setVersionCount(first.count + 1);
        } else if (!existing.some((v) => v.id === result.version.id)) {
          await loadVersions(exam.id, 0);
        }
      }
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setLoadingDocuments(false);
      setBusy(false);
    }
  }
  function versionKey(exam: Exam) {
    return JSON.stringify([ownerId, exam.id, exam.revision]);
  }
  function preloadVersions(exam: Exam) {
    const key = versionKey(exam);
    if (preloadRef.current?.key === key) return;
    const result = fetchVersions(exam.id, 0);
    preloadRef.current = { key, result };
    const expire = () => {
      if (preloadRef.current?.result === result) preloadRef.current = null;
    };
    window.setTimeout(expire, 5000);
    void result.catch(expire);
  }
  async function fetchVersions(examId: string, nextPage: number) {
    const { data, error, count } = await browserClient()
      .from("versions")
      .select(
        "id,exam_id,label,page_count,automatic_revision,exams!inner(revision)",
        { count: "exact" },
      )
      .eq("owner_id", ownerId)
      .eq("exam_id", examId)
      .is("archived_at", null)
      .is("exams.archived_at", null)
      .order("created_at", { ascending: false })
      .order("id")
      .range(nextPage * pageSize, (nextPage + 1) * pageSize - 1);
    if (error) throw error;
    const list = data as unknown as VersionListEntry[];
    return { list, count: count ?? 0 };
  }
  async function loadVersions(examId: string, nextPage: number) {
    const { list, count } = await fetchVersions(examId, nextPage);
    setVersions(list);
    setVersionPage(nextPage);
    setVersionCount(count);
  }
  async function changeVersionPage(nextPage: number) {
    if (!active || busy) return;
    setBusy(true);
    try {
      await loadVersions(active.id, nextPage);
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function requestVersion(input: {
    examId: string;
    automatic?: boolean;
    revision?: number;
  }) {
    const response = await fetch("/api/versions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, ownerId }),
    });
    if (!response.ok) throw Error((await response.json()).error);
    return (await response.json()) as {
      version: VersionListEntry;
      created: boolean;
    };
  }
  async function archiveExam() {
    const exam = examToArchive;
    if (!exam || exam.owner_id !== ownerId || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await browserClient().rpc("archive_evaluation", {
        p_exam: exam.id,
        p_revision: exam.revision ?? 0,
      });
      if (error) throw error;
      if (active?.id === exam.id) setActive(null);
      if (editing?.id === exam.id) {
        setQuestion(null);
        setEditing(null);
        setDirty(false);
      }
      setMessage(
        "Evaluación retirada del escáner. Sus resultados siguen disponibles.",
      );
      if (page > 0 && rows.length === 1) setPage(page - 1);
      else await load();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function generate() {
    if (!active || busy) return;
    setBusy(true);
    try {
      await requestVersion({ examId: active.id });
      await loadVersions(active.id, 0);
      setMessage(
        "Versión creada con preguntas, claves y formato institucional fijados.",
      );
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function removeVersion() {
    if (!versionToRemove || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await browserClient().rpc("remove_version", {
        p_version: versionToRemove.id,
      });
      if (error) throw error;
      setVersions((current) =>
        current.filter((v) => v.id !== versionToRemove.id),
      );
      setVersionCount((count) => Math.max(0, count - 1));
      await loadVersions(
        versionToRemove.exam_id,
        versionPage > 0 && versions.length === 1
          ? versionPage - 1
          : versionPage,
      );
      setMessage(
        data === "archived"
          ? "Versión retirada. Sus resultados e imágenes se conservaron."
          : "Versión eliminada.",
      );
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function previewPdf() {
    setBusy(true);
    try {
      const response = await fetch("/api/pdf/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload()),
      });
      if (!response.ok) throw Error((await response.json()).error);
      setPreview(URL.createObjectURL(await response.blob()));
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {!editing && (
        <Heading
          title="Evaluaciones"
          description="Crea preguntas aquí, guarda tus opciones y conserva el formato institucional."
        >
          <button disabled={busy} onClick={start}>
            + Nueva evaluación
          </button>
        </Heading>
      )}
      {(message || error || bank.error) && (
        <p className="notice" role="status">
          {message || error || bank.error}
        </p>
      )}
      {question && (
        <QuestionComposer
          key={question.id}
          initial={question}
          initialBank={bankIds.includes(question.id)}
          onClose={() => setQuestion(null)}
          onSave={(q, copy) => {
            updateQuestions(
              questions.some((p) => p.id === q.id)
                ? questions.map((p) => (p.id === q.id ? q : p))
                : [...questions, q],
            );
            setBankIds((ids) =>
              copy
                ? [...new Set([...ids, q.id])]
                : ids.filter((id) => id !== q.id),
            );
          }}
        />
      )}
      {editing && (
        <section className="card editor institutional-editor evaluation-studio">
          <div className="editor-toolbar">
            <div>
              <h2>{editing.title || "Nueva evaluación"}</h2>
              <span className={`badge ${dirty ? "warning" : ""}`}>
                {busy
                  ? "Guardando / procesando…"
                  : dirty
                    ? "Cambios sin guardar"
                    : savedAt || "Borrador nuevo"}
              </span>
            </div>
            <div className="actions">
              <button type="button" disabled={busy} onClick={save}>
                Guardar evaluación
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy || !questions.length}
                onClick={() => {
                  setTab("Vista previa");
                  void previewPdf();
                }}
              >
                Vista previa PDF
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => {
                  if (
                    (!dirty && !question) ||
                    window.confirm(
                      "Hay cambios sin guardar. ¿Cerrar el editor?",
                    )
                  ) {
                    setQuestion(null);
                    setEditing(null);
                    setDirty(false);
                  }
                }}
              >
                Volver a evaluaciones
              </button>
            </div>
          </div>
          <nav className="evaluation-tabs" aria-label="Secciones del editor">
            {tabs.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={tab === name}
                onClick={() => setTab(name)}
              >
                {name}
              </button>
            ))}
          </nav>
          <div className="evaluation-layout">
            <div className="evaluation-pane">
              {tab === "Datos académicos" && (
                <fieldset disabled={busy}>
                  <legend>Datos académicos</legend>{" "}
                  <label>
                    Título de la evaluación
                    <input
                      value={editing.title}
                      onChange={(e) => change("title", e.target.value)}
                      placeholder="Nombre para identificar la evaluación"
                      required
                      maxLength={200}
                    />
                  </label>
                  <CatalogInput
                    kind="institution"
                    name="institution"
                    label="Institución"
                    value={String(
                      editing.settings.institution ?? "COLEGIO CRAMER",
                    )}
                    onChange={(v) => setting("institution", v)}
                  />
                  <div className="form-grid">
                    {[
                      ["level", "Nivel"],
                      ["grade", "Grado"],
                      ["section", "Sección"],
                      ["area", "Área"],
                      ["bimester", "Bimestre"],
                      ["unit", "Unidad"],
                    ].map(([key, label]) => (
                      <CatalogInput
                        key={key}
                        kind={key}
                        name={key}
                        label={label}
                        value={String(editing[key as keyof Exam] ?? "")}
                        onChange={(v) => change(key as keyof Exam, v)}
                      />
                    ))}
                    <CatalogInput
                      kind="subarea"
                      name="subarea"
                      label="Subárea"
                      value={String(editing.settings.subarea ?? "")}
                      onChange={(v) => setting("subarea", v)}
                    />
                    <CatalogInput
                      kind="teacher"
                      name="teacherName"
                      label="Docente"
                      value={String(editing.settings.teacherName ?? "")}
                      onChange={(v) => setting("teacherName", v)}
                    />
                    <label>
                      Fecha
                      <input
                        type="date"
                        value={String(editing.settings.date ?? "")}
                        onChange={(e) => setting("date", e.target.value)}
                      />
                    </label>
                  </div>{" "}
                  <label>
                    INDICACIONES (opcional)
                    <textarea
                      rows={3}
                      value={String(editing.settings.instructions ?? "")}
                      onChange={(e) => setting("instructions", e.target.value)}
                    />
                  </label>
                </fieldset>
              )}
              {tab === "Diseño del examen" && (
                <fieldset disabled={busy}>
                  <legend>Diseño del examen</legend>
                  <h3>Recursos gráficos institucionales</h3>{" "}
                  <div className="form-grid">
                    <AssetSelect
                      kind="headerFirst"
                      label="Encabezado de la primera página"
                      value={String(design.headerFirst ?? "")}
                      onChange={(v) => decoration("headerFirst", v)}
                    />
                    <AssetSelect
                      kind="headerFollowing"
                      label="Encabezado desde la segunda página"
                      value={String(design.headerFollowing ?? "")}
                      onChange={(v) => decoration("headerFollowing", v)}
                    />
                  </div>
                  <div className="form-grid">
                    <AssetSelect
                      kind="centralImage"
                      label="Imagen central de fondo"
                      value={String(design.centralImage ?? "")}
                      onChange={(v) => decoration("centralImage", v)}
                    />
                    <AssetSelect
                      kind="watermark"
                      label="Marca de agua al pie"
                      value={String(design.watermark ?? "")}
                      onChange={(v) => decoration("watermark", v)}
                    />
                  </div>
                  <h3>Distribución y formato</h3>
                  <div className="form-grid">
                    {" "}
                    <label>
                      Distribución de preguntas
                      <select
                        value={Number(editing.settings.columns ?? 2)}
                        onChange={(e) =>
                          setting("columns", Number(e.target.value))
                        }
                      >
                        <option value={2}>Dos columnas (como la app)</option>
                        <option value={1}>Una columna</option>
                      </select>
                    </label>
                    <label>
                      Tipo de marco
                      <select
                        value={String(design.frame)}
                        onChange={(e) => decoration("frame", e.target.value)}
                      >
                        <option value="curved">Curvo</option>
                        <option value="straight">Lineal</option>
                        <option value="dotted">Punteado</option>
                        <option value="none">Sin marco</option>
                      </select>
                    </label>
                  </div>
                  <details>
                    <summary>
                      Datos del alumno y pie de página editables
                    </summary>
                    <div className="form-grid">
                      <label>
                        Etiqueta del alumno
                        <input
                          value={String(design.studentLabel)}
                          onChange={(e) =>
                            decoration("studentLabel", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Nombre del alumno (vacío para dejar línea)
                        <input
                          value={String(editing.settings.studentName ?? "")}
                          onChange={(e) =>
                            setting("studentName", e.target.value)
                          }
                        />
                      </label>
                      {[
                        ["email", "Correo"],
                        ["phone", "Teléfono"],
                        ["facebook", "Facebook o página web"],
                        ["footerPageLabel", "Numeración: {pagina} y {total}"],
                      ].map(([key, label]) => (
                        <label key={key}>
                          {label}
                          <input
                            maxLength={200}
                            value={String(
                              design[key as keyof typeof design] ?? "",
                            )}
                            onChange={(e) => decoration(key, e.target.value)}
                          />
                        </label>
                      ))}
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={design.showFooter !== false}
                          onChange={(e) =>
                            decoration("showFooter", e.target.checked)
                          }
                        />
                        Mostrar pie de página institucional
                      </label>
                    </div>
                  </details>
                </fieldset>
              )}
              {tab === "Calificación" && (
                <fieldset disabled={busy}>
                  <legend>Calificación</legend>{" "}
                  <div className="form-grid">
                    <label>
                      Modo de puntaje
                      <select
                        value={String(editing.settings.scoringMode ?? "manual")}
                        onChange={(e) => setting("scoringMode", e.target.value)}
                      >
                        <option value="manual">Puntaje por pregunta</option>
                        <option value="automatic20">
                          Distribuir 20 puntos
                        </option>
                        <option value="customTotal">
                          Distribuir total personalizado
                        </option>
                      </select>
                    </label>
                    <label>
                      Total personalizado
                      <input
                        type="number"
                        min={1}
                        step="any"
                        value={Number(editing.settings.total ?? 40)}
                        onChange={(e) =>
                          setting("total", Number(e.target.value))
                        }
                      />
                    </label>
                    <label>
                      Escala de la nota
                      <input
                        type="number"
                        min={1}
                        step="any"
                        value={editing.scale_maximum}
                        onChange={(e) =>
                          change("scale_maximum", Number(e.target.value))
                        }
                      />
                    </label>
                  </div>
                </fieldset>
              )}{" "}
              {tab === "Preguntas" && (
                <fieldset disabled={busy}>
                  <div className="section-title">
                    <h2>
                      Preguntas de esta evaluación · {questions.length} / 250
                    </h2>
                    <button
                      disabled={busy || questions.length >= 250}
                      onClick={() =>
                        setQuestion({
                          ...blankQuestion(),
                          prompt: "",
                          area: editing.area,
                          subarea: String(editing.settings.subarea ?? ""),
                        })
                      }
                    >
                      + Crear pregunta aquí
                    </button>
                  </div>
                  <details
                    className="card exam-bank"
                    open={bankOpen}
                    onToggle={(e) => setBankOpen(e.currentTarget.open)}
                  >
                    <summary>Agregar preguntas de mi banco</summary>
                    <input
                      placeholder="Buscar en el banco…"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setBankPage(0);
                      }}
                    />
                    {bank.rows
                      .filter((r) => !r.payload.archived)
                      .map((r) => (
                        <div className="version-row" key={r.id}>
                          <span>
                            {r.prompt}
                            <small>
                              {r.payload.area} · {r.payload.topic}
                            </small>
                          </span>
                          <button
                            className="secondary"
                            disabled={
                              questions.some((q) => q.id === r.id) ||
                              questions.length >= 250
                            }
                            onClick={() =>
                              updateQuestions([
                                ...questions,
                                structuredClone(r.payload),
                              ])
                            }
                          >
                            {questions.some((q) => q.id === r.id)
                              ? "Agregada"
                              : "Agregar"}
                          </button>
                        </div>
                      ))}
                    <Pager
                      page={bankPage}
                      count={bank.count}
                      setPage={setBankPage}
                      pageSize={pageSize}
                    />
                  </details>
                  <p className="muted">
                    Las preguntas se guardan con la evaluación. Marca «Guardar
                    también en el banco» solo para las que quieras reutilizar
                    allí.
                  </p>
                  {questions.map((q, i) => (
                    <article className="exam-question" key={q.id}>
                      <div>
                        <strong>
                          {i + 1}. {q.prompt}
                        </strong>
                        <small>
                          {q.area} · {q.topic} · {q.score} puntos
                        </small>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={bankIds.includes(q.id)}
                            onChange={(e) => {
                              setBankIds((ids) =>
                                e.target.checked
                                  ? [...ids, q.id]
                                  : ids.filter((id) => id !== q.id),
                              );
                              setPreview("");
                              setDirty(true);
                            }}
                          />
                          Guardar también en mi banco
                        </label>
                      </div>
                      <div className="actions">
                        <button
                          className="secondary"
                          onClick={() => setQuestion(q)}
                        >
                          Editar
                        </button>
                        <button
                          className="text-button"
                          disabled={!i}
                          onClick={() => {
                            const a = [...questions];
                            [a[i - 1], a[i]] = [a[i], a[i - 1]];
                            updateQuestions(a);
                          }}
                        >
                          ↑
                        </button>
                        <button
                          className="text-button"
                          disabled={i === questions.length - 1}
                          onClick={() => {
                            const a = [...questions];
                            [a[i + 1], a[i]] = [a[i], a[i + 1]];
                            updateQuestions(a);
                          }}
                        >
                          ↓
                        </button>
                        <button
                          className="text-button"
                          onClick={() => {
                            if (
                              !window.confirm(
                                "¿Quitar esta pregunta de la evaluación?",
                              )
                            )
                              return;
                            updateQuestions(
                              questions.filter((p) => p.id !== q.id),
                            );
                            setBankIds((ids) =>
                              ids.filter((id) => id !== q.id),
                            );
                          }}
                        >
                          Quitar
                        </button>
                      </div>
                    </article>
                  ))}
                </fieldset>
              )}
              {tab === "Vista previa" && (
                <section className="evaluation-preview">
                  <h3>Vista previa del documento</h3>
                  <div className="actions">
                    <button
                      disabled={busy || !questions.length}
                      onClick={previewPdf}
                    >
                      {preview
                        ? "Actualizar vista previa"
                        : "Generar vista previa"}
                    </button>
                    {preview && (
                      <a
                        className="button secondary"
                        href={preview}
                        download="evaluacion-cramer.pdf"
                      >
                        Descargar PDF
                      </a>
                    )}
                  </div>
                  {preview ? (
                    <iframe
                      title="Evaluación institucional"
                      src={preview + "#view=FitH"}
                    />
                  ) : (
                    <p className="muted">
                      {questions.length
                        ? "Genera el PDF con los datos actuales del editor."
                        : "Agrega una pregunta para generar el PDF."}
                    </p>
                  )}
                </section>
              )}
            </div>
            <aside className="evaluation-summary">
              <details>
                <summary>Resumen de la evaluación</summary>
                <dl>
                  {[
                    [
                      "Institución",
                      editing.settings.institution ?? "COLEGIO CRAMER",
                    ],
                    ["Nivel", editing.level],
                    [
                      "Grado y sección",
                      [editing.grade, editing.section]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    ["Área", editing.area],
                    ["Bimestre", editing.bimester],
                    ["Preguntas", questions.length],
                    [
                      "Puntaje total",
                      editing.settings.scoringMode === "automatic20"
                        ? 20
                        : editing.settings.scoringMode === "customTotal"
                          ? (editing.settings.total ?? 40)
                          : questions.reduce((sum, q) => sum + q.score, 0),
                    ],
                    ["Escala", editing.scale_maximum],
                    ["Columnas", editing.settings.columns ?? 2],
                  ].map(([label, value]) => (
                    <div key={String(label)}>
                      <dt>{String(label)}</dt>
                      <dd>{String(value || (value === 0 ? 0 : "—"))}</dd>
                    </div>
                  ))}
                </dl>
                {!editing.title.trim() && (
                  <p className="muted">Falta el título de la evaluación.</p>
                )}
              </details>
            </aside>
          </div>
        </section>
      )}
      {!editing && active && (
        <section className="card" ref={documentPanelRef}>
          <div className="section-title">
            <h2>Hoja OMR y PDF · {active.title}</h2>
            <button className="text-button" onClick={() => setActive(null)}>
              Cerrar
            </button>
          </div>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void generate()}
          >
            Crear una versión adicional
          </button>
          {loadingDocuments && !versions.length && (
            <p role="status">Preparando la hoja OMR y los PDF…</p>
          )}
          {!loadingDocuments && !versions.length && (
            <p>No hay versiones disponibles.</p>
          )}
          {versions.map((v) => (
            <div className="version-row" key={v.id}>
              <strong>{v.label}</strong>
              <div className="actions">
                <a className="button" href={`/api/pdf/${v.id}?mode=sheet`}>
                  Descargar examen y OMR
                </a>
                <a
                  className="button secondary"
                  target="_blank"
                  href={`/api/pdf/${v.id}`}
                >
                  Examen PDF
                </a>
                <a
                  className="button secondary"
                  target="_blank"
                  href={`/api/pdf/${v.id}?mode=answers`}
                >
                  Hoja OMR
                </a>
                <a
                  className="button secondary"
                  target="_blank"
                  href={`/api/pdf/${v.id}?mode=keys`}
                >
                  Claves PDF
                </a>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    setVersionToRemove(v);
                    versionDialogRef.current?.showModal();
                  }}
                >
                  Eliminar versión
                </button>
              </div>
            </div>
          ))}
          <Pager
            page={versionPage}
            count={versionCount}
            setPage={(nextPage) => void changeVersionPage(nextPage)}
            pageSize={pageSize}
            disabled={busy}
          />
        </section>
      )}
      {!editing && (
        <section className="card">
          <div className="section-title">
            <h2>Mis evaluaciones · {count}</h2>
            <input
              className="search"
              placeholder="Buscar evaluación…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </div>
          <details className="evaluation-filters">
            <summary>Filtros y orden</summary>
            <div className="form-grid">
              {[
                ["level", "Nivel"],
                ["grade", "Grado"],
                ["section", "Sección"],
                ["area", "Área"],
                ["bimester", "Bimestre"],
              ].map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    value={filters[key] ?? ""}
                    list={"exam-filter-" + key}
                    onChange={(e) => {
                      setFilters({ ...filters, [key]: e.target.value });
                      setPage(0);
                    }}
                  />
                  <datalist id={"exam-filter-" + key}>
                    {catalog.options[key]?.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </label>
              ))}
              <label>
                Ordenar por
                <select
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="saved_at">Guardado más reciente</option>
                  <option value="title">Título A–Z</option>
                </select>
              </label>
            </div>
          </details>
          {loading ? (
            <p>Cargando…</p>
          ) : !rows.length ? (
            <Empty />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Evaluación</th>
                    <th>Área</th>
                    <th>Grupo</th>
                    <th>Último guardado</th>
                    <th>Periodo</th>
                    <th>Preguntas</th>
                    <th scope="col" className="evaluation-actions">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.title}</strong>
                      </td>
                      <td>{r.area || "—"}</td>
                      <td>
                        {[r.level, r.grade, r.section]
                          .filter(Boolean)
                          .join(" · ")}{" "}
                      </td>
                      <td>
                        {new Date(r.saved_at).toLocaleDateString("es-PE", {
                          timeZone: "America/Lima",
                        })}
                      </td>
                      <td>{r.bimester}</td>
                      <td>{evaluationQuestionIds(r).length}</td>
                      <td className="evaluation-actions">
                        <div className="actions">
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => edit(r)}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onPointerEnter={() => preloadVersions(r)}
                            onFocus={() => preloadVersions(r)}
                            onClick={() => showDocuments(r)}
                          >
                            Ver PDF
                          </button>
                          <button
                            type="button"
                            className="danger"
                            disabled={busy}
                            onClick={() => {
                              setExamToArchive(r);
                              archiveDialogRef.current?.showModal();
                            }}
                          >
                            Eliminar
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager
            page={page}
            count={count}
            setPage={setPage}
            pageSize={pageSize}
          />
        </section>
      )}
      <DeleteConfirmation
        dialogRef={archiveDialogRef}
        title="Eliminar evaluación de la lista"
        description="La evaluación dejará de estar disponible para nuevos escaneos. Sus resultados e imágenes seguirán disponibles en Resultados."
        onConfirm={() => void archiveExam()}
        confirmLabel="Eliminar de la lista"
      >
        {examToArchive && (
          <p>
            <strong>{examToArchive.title}</strong>
          </p>
        )}
      </DeleteConfirmation>
      <DeleteConfirmation
        dialogRef={versionDialogRef}
        title="Eliminar versión"
        description="La hoja dejará de aceptar escaneos. Si hay resultados o capturas, se conservarán en el historial. Si la versión está vacía, se borrará definitivamente."
        confirmLabel="Eliminar versión"
        onConfirm={() => void removeVersion()}
      >
        <p>
          <strong>
            {active?.title} · {versionToRemove?.label}
          </strong>
        </p>
      </DeleteConfirmation>
    </>
  );
}
