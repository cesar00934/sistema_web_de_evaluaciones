"use client";
import { TABLE_PAGE_SIZE } from "./common";
import { PrivateImage } from "./private-image";
import { useTabState } from "./use-tab-state";
import { DeleteConfirmation } from "./delete-confirmation";
import { useRef, useState } from "react";
import {
  Heading,
  Empty,
  Pager,
  useRows,
  requireUser,
  errorText,
} from "./common";
import { questionSchema, type Question } from "@/lib/domain";
import { parseStudentFile, type StudentRow } from "@/lib/imports";
type Row = {
  id: string;
  first_names?: string;
  last_names?: string;
  level?: string;
  grade?: string;
  section?: string;
  active?: boolean;
  code?: string;
  prompt?: string;
  area?: string;
  topic?: string;
  payload?: Question;
  archived?: boolean;
};
const studentNameColumns = ["first_names", "last_names"] as const;
const columns = {
  students: "id,code,first_names,last_names,level,grade,section,active",
  questions: "id,prompt,area,topic,archived,payload",
};
export function Records({ module }: { module: "alumnos" | "preguntas" }) {
  const [previewPage, setPreviewPage] = useState(0);
  const [search, setSearch] = useTabState(module + "-search", ""),
    [page, setPage] = useTabState(module + "-page", 0),
    [editing, setEditing] = useTabState<Row | null>(module + "-editing", null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<{
      students: StudentRow[];
      errors: string[];
    } | null>(null),
    [type, setType] = useState<Question["type"]>("multipleChoice");
  const table = module === "alumnos" ? "students" : "questions";
  const orderColumn = table === "students" ? "last_names" : "prompt";
  const { rows, count, error, loading, load } = useRows<Row>(
    table,
    columns[table],
    search,
    table === "students" ? studentNameColumns : orderColumn,
    page,
    orderColumn,
  );
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [removal, setRemoval] = useState<{ student: Row; summary: { scans: number; results: number; grades: number } } | null>(null);
  async function removeStudent(student: Row, confirm = false) {
    setBusy(true);
    setMessage("");
    try {
      const { db } = await requireUser();
      const { data, error } = await db.rpc("delete_student", {
        p_student: student.id,
        p_confirmed: confirm ? removal!.summary : null,
      });
      if (error) throw error;
      if (!confirm) {
        setRemoval({ student, summary: data });
        deleteDialogRef.current?.showModal();
        return;
      }
      setRemoval(null);
      if (editing?.id === student.id) setEditing(null);
      if (page > 0 && rows.length === 1) setPage(page - 1);
      else await load();
      setMessage("Alumno eliminado.");
    } catch (err) {
      setMessage(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form);
    setBusy(true);
    setMessage("");
    try {
      const { db, user } = await requireUser(),
        id = editing?.id || crypto.randomUUID(),
        str = (k: string) => String(data.get(k) ?? "").trim(),
        lines = (k: string) =>
          str(k)
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean);
      let row: Record<string, unknown> = { id, owner_id: user.id };
      if (table === "students") {
        if (!str("first_names") || !str("last_names"))
          throw Error("Completa nombres y apellidos");
        const raw =
          `${str("first_names")}|${str("last_names")}|${str("level")}|${str("grade")}|${str("section")}`.toLowerCase();
        const code =
          editing?.code ||
          Array.from(
            new Uint8Array(
              await crypto.subtle.digest(
                "SHA-256",
                new TextEncoder().encode(raw),
              ),
            ),
          )
            .map((n) => n.toString(16).padStart(2, "0"))
            .join("");
        row = {
          ...row,
          code,
          ...Object.fromEntries(
            ["first_names", "last_names", "level", "grade", "section"].map(
              (k) => [k, str(k)],
            ),
          ),
          active: data.get("active") === "on",
        };
      } else {
        let imagePath = editing?.payload?.imagePath ?? null;
        const image = data.get("image") as File;
        if (image?.size) {
          if (
            image.size > 8 * 1024 * 1024 ||
            !["image/jpeg", "image/png", "image/webp"].includes(image.type)
          )
            throw Error("Imagen JPG/PNG/WebP, máximo 8 MB");
          const bitmap = await createImageBitmap(image);
          if (bitmap.width * bitmap.height > 32_000_000)
            throw Error("Imagen demasiado grande");
          bitmap.close();
          const extension =
              image.type === "image/png"
                ? "png"
                : image.type === "image/webp"
                  ? "webp"
                  : "jpg",
            path = `${user.id}/${crypto.randomUUID()}.${extension}`;
          const { error } = await db.storage
            .from("questions")
            .upload(path, image, { contentType: image.type, upsert: false });
          if (error) throw error;
          imagePath = path;
        }
        const q = questionSchema.parse({
          id,
          type,
          prompt: str("prompt"),
          subtitle: str("subtitle"),
          area: str("area"),
          subarea: str("subarea"),
          topic: str("topic"),
          competency: str("competency"),
          difficulty: str("difficulty"),
          score: Number(str("score")),
          options: type === "multipleChoice" ? lines("options") : [],
          correctOptionIndex:
            type === "multipleChoice" ? Number(str("correct")) - 1 : null,
          trueFalseStatements: type === "trueFalse" ? lines("statements") : [],
          trueFalseAnswers:
            type === "trueFalse"
              ? lines("keys").map((v) => v.toUpperCase() === "V")
              : [],
          leftColumn: type === "matching" ? lines("left") : [],
          rightColumn: type === "matching" ? lines("right") : [],
          matchingAnswers:
            type === "matching" ? lines("keys").map((v) => Number(v) - 1) : [],
          referenceAnswer: str("reference"),
          imagePath,
          archived: data.get("archived") === "on",
        });
        if (
          type === "trueFalse" &&
          lines("keys").some((v) => !["V", "F"].includes(v.toUpperCase()))
        )
          throw Error("Claves deben ser V o F");
        row = {
          ...row,
          prompt: q.prompt,
          area: q.area,
          topic: q.topic,
          difficulty: q.difficulty,
          archived: q.archived,
          payload: q,
        };
      }
      const { error } = await db
        .from(table)
        .upsert(row, { onConflict: "owner_id,id" });
      if (error) throw error;
      setEditing(null);
      setMessage("Registro guardado.");
      await load();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function importStudents() {
    if (!preview) return;
    setBusy(true);
    try {
      const { db, user } = await requireUser();
      let inserted = 0;
      for (let i = 0; i < preview.students.length; i += 100) {
        const batch = preview.students
          .slice(i, i + 100)
          .map((s) => ({ ...s, owner_id: user.id }));
        const { data, error } = await db
          .from("students")
          .upsert(batch, {
            onConflict: "owner_id,code",
            ignoreDuplicates: true,
          })
          .select("id");
        if (error) throw error;
        inserted += data.length;
      }
      setMessage(
        `${inserted} alumnos nuevos; ${preview.students.length - inserted} existentes conservados.`,
      );
      setPreview(null);
      await load();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const title = table === "students" ? "Alumnos" : "Banco de preguntas",
    q = editing?.payload;
  return (
    <>
      <Heading
        title={title}
        description={
          table === "students"
            ? "Tu comunidad educativa, organizada y siempre a mano."
            : "Construye un banco que crece con cada evaluación."
        }
      >
        <button
          onClick={() => {
            setEditing({ id: "" });
            setType("multipleChoice");
          }}
        >
          + {table === "students" ? "Nuevo alumno" : "Nueva pregunta"}
        </button>
      </Heading>
      {table === "students" && (
        <div className="import-bar">
          <div>
            <strong>Importar lista de alumnos</strong>
            <p className="muted">
              CSV o XLSX · Con vista previa · Los existentes se conservan
            </p>
          </div>
          <a
            href="/alumnos_plantilla.csv"
            download
            className="button secondary"
          >
            Plantilla CSV
          </a>
          <label className="button secondary">
            Seleccionar archivo
            <input
              type="file"
              accept=".csv,.xlsx"
              hidden
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file)
                  try {
                    setPreviewPage(0);
                    setPreview(await parseStudentFile(file));
                  } catch (error) {
                    setMessage(errorText(error));
                  }
                e.target.value = "";
              }}
            />
          </label>
        </div>
      )}
      {(message || error) && (
        <div role="status" className="notice">
          {message || error}
        </div>
      )}
      {preview && (
        <section className="card">
          <h2>Vista previa de importación</h2>
          <p>
            {preview.students.length} filas válidas. Se ignorarán alumnos cuyo
            código ya exista.
          </p>
          {preview.errors.map((v, i) => (
            <p key={i} className="error">
              {v}
            </p>
          ))}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Alumno</th>
                  <th>Grado / sección</th>
                </tr>
              </thead>
              <tbody>
                {preview.students
                  .slice(
                    previewPage * TABLE_PAGE_SIZE,
                    (previewPage + 1) * TABLE_PAGE_SIZE,
                  )
                  .map((s) => (
                    <tr key={s.code}>
                      <td>
                        {s.last_names}, {s.first_names}
                      </td>
                      <td>
                        {s.grade} {s.section}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <Pager
            page={previewPage}
            count={preview.students.length}
            setPage={setPreviewPage}
          />
          <button
            disabled={busy || !preview.students.length}
            onClick={importStudents}
          >
            Importar filas válidas
          </button>{" "}
          <button className="secondary" onClick={() => setPreview(null)}>
            Cancelar
          </button>
        </section>
      )}
      {editing && (
        <section className="card editor">
          <div className="section-title">
            <h2>
              {table === "students"
                ? editing.id
                  ? "Editar alumno"
                  : "Nuevo alumno"
                : editing.id
                  ? "Editar registro"
                  : "Nuevo registro"}
            </h2>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cerrar
            </button>
          </div>
          <form
            key={`${table}-${editing.id}`}
            onSubmit={save}
            onChange={(event) => {
              if (table !== "students") return;
              const fields = new FormData(event.currentTarget);
              setEditing({
                ...editing,
                first_names: String(fields.get("first_names") ?? ""),
                last_names: String(fields.get("last_names") ?? ""),
                level: String(fields.get("level") ?? ""),
                grade: String(fields.get("grade") ?? ""),
                section: String(fields.get("section") ?? ""),
                active: fields.has("active"),
              });
            }}
          >
            {table === "students" ? (
              <div className="student-fields">
                {[
                  ["first_names", "Nombres"],
                  ["last_names", "Apellidos"],
                  ["level", "Nivel"],
                  ["grade", "Grado"],
                  ["section", "Sección"],
                ].map(([name, label]) => (
                  <label key={name}>
                    {label}
                    <input
                      name={name}
                      defaultValue={String(editing[name as keyof Row] ?? "")}
                      required
                    />
                  </label>
                ))}
              </div>
            ) : (
              <>
                <div className="form-grid">
                  <label>
                    Tipo
                    <select
                      value={type}
                      onChange={(e) =>
                        setType(e.target.value as Question["type"])
                      }
                    >
                      <option value="multipleChoice">Opción múltiple</option>
                      <option value="trueFalse">Verdadero / falso</option>
                      <option value="matching">Relacionar</option>
                      <option value="openResponse">Respuesta abierta</option>
                    </select>
                  </label>
                  <label>
                    Puntaje
                    <input
                      type="number"
                      name="score"
                      min="0"
                      step="any"
                      max="10000"
                      required
                      defaultValue={q?.score ?? 1}
                    />
                  </label>
                </div>
                <label>
                  Enunciado
                  <textarea
                    name="prompt"
                    required
                    rows={3}
                    defaultValue={q?.prompt}
                  />
                </label>
                <label>
                  Subtítulo
                  <input name="subtitle" defaultValue={q?.subtitle} />
                </label>
                {type === "multipleChoice" && (
                  <div className="form-grid">
                    <label>
                      Alternativas (una por línea, máximo 8)
                      <textarea
                        name="options"
                        rows={5}
                        defaultValue={q?.options.join("\n")}
                        required
                      />
                    </label>
                    <label>
                      Número de alternativa correcta
                      <input
                        name="correct"
                        type="number"
                        min={1}
                        max={8}
                        required
                        defaultValue={(q?.correctOptionIndex ?? 0) + 1}
                      />
                    </label>
                  </div>
                )}
                {type === "trueFalse" && (
                  <div className="form-grid">
                    <label>
                      Enunciados (uno por línea)
                      <textarea
                        name="statements"
                        rows={5}
                        required
                        defaultValue={q?.trueFalseStatements.join("\n")}
                      />
                    </label>
                    <label>
                      Claves (V o F, una por línea)
                      <textarea
                        name="keys"
                        rows={5}
                        required
                        defaultValue={q?.trueFalseAnswers
                          .map((v) => (v ? "V" : "F"))
                          .join("\n")}
                      />
                    </label>
                  </div>
                )}
                {type === "matching" && (
                  <div className="form-grid">
                    <label>
                      Columna izquierda
                      <textarea
                        name="left"
                        required
                        rows={5}
                        defaultValue={q?.leftColumn.join("\n")}
                      />
                    </label>
                    <label>
                      Columna derecha (máximo 8)
                      <textarea
                        name="right"
                        required
                        rows={5}
                        defaultValue={q?.rightColumn.join("\n")}
                      />
                    </label>
                    <label>
                      Claves: número de la derecha por cada fila izquierda
                      <textarea
                        name="keys"
                        required
                        rows={5}
                        defaultValue={q?.matchingAnswers
                          .map((v) => v + 1)
                          .join("\n")}
                      />
                    </label>
                  </div>
                )}
                {type === "openResponse" && (
                  <label>
                    Respuesta de referencia / rúbrica
                    <textarea
                      name="reference"
                      rows={3}
                      defaultValue={q?.referenceAnswer}
                    />
                  </label>
                )}
                <div className="form-grid">
                  {[
                    ["area", "Área / curso"],
                    ["subarea", "Subárea"],
                    ["topic", "Tema"],
                    ["competency", "Competencia"],
                  ].map(([name, label]) => (
                    <label key={name}>
                      {label}
                      <input
                        name={name}
                        defaultValue={String(q?.[name as keyof Question] ?? "")}
                      />
                    </label>
                  ))}
                  <label>
                    Dificultad
                    <select
                      name="difficulty"
                      defaultValue={q?.difficulty ?? "medium"}
                    >
                      <option value="easy">Fácil</option>
                      <option value="medium">Media</option>
                      <option value="hard">Difícil</option>
                    </select>
                  </label>
                  <label>
                    Imagen (JPG, PNG, WebP; 8 MB)
                    <input
                      name="image"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                    />
                    {q?.imagePath && (
                      <small>
                        Imagen conservada. Elegir otra crea un archivo nuevo.
                      </small>
                    )}
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      name="archived"
                      defaultChecked={q?.archived}
                    />
                    Archivar pregunta
                  </label>
                </div>
                {q?.imagePath && (
                  <PrivateImage key={q.imagePath} path={q.imagePath} />
                )}
              </>
            )}
            {table === "students" ? (
              <div className="student-editor-actions">
                <label className="check">
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={editing.active ?? true}
                    disabled={busy}
                  />
                  Alumno activo
                </label>
                <button disabled={busy}>
                  {busy ? "Guardando…" : "Guardar alumno"}
                </button>
              </div>
            ) : (
              <button disabled={busy}>
                {busy ? "Guardando…" : "Guardar registro"}
              </button>
            )}
          </form>
        </section>
      )}
      <section className="card">
        <div className="section-title">
          <h2>
            {count} {table === "students" ? "alumnos" : "preguntas"}
          </h2>
          <input
            aria-label="Buscar registros"
            className="search"
            placeholder={
              table === "students" ? "Buscar por nombre o apellido…" : "Buscar…"
            }
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </div>
        {loading ? (
          <p>Cargando…</p>
        ) : !rows.length ? (
          <Empty />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{table === "students" ? "Alumno" : "Pregunta"}</th>
                  <th>
                    {table === "students" ? "Grado / sección" : "Área / tema"}
                  </th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>
                        {table === "students"
                          ? `${r.last_names}, ${r.first_names}`
                          : r.prompt}
                      </strong>
                      <small>
                        {table === "students" ? r.level : r.payload?.type}
                      </small>
                    </td>
                    <td>
                      {table === "students"
                        ? `${r.grade} · ${r.section}`
                        : `${r.area} · ${r.topic}`}
                    </td>
                    <td>
                      <span className="badge">
                        {table === "students"
                          ? r.active
                            ? "Activo"
                            : "Inactivo"
                          : r.archived
                            ? "Archivada"
                            : "Disponible"}
                      </span>
                    </td>
                    <td>
                      <div className="record-row-actions">
                        <button
                          className={table === "students" ? "secondary" : "text-button"}
                          onClick={() => {
                            setEditing(r);
                            setType(r.payload?.type ?? "multipleChoice");
                          }}
                        >
                          Editar
                        </button>
                        {table === "students" && (
                          <button className="danger" disabled={busy} onClick={() => void removeStudent(r)}>Eliminar</button>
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
      {table === "students" && <DeleteConfirmation
        dialogRef={deleteDialogRef}
        title="¿Eliminar alumno?"
        description={removal && (removal.summary.scans || removal.summary.results || removal.summary.grades)
          ? `Este alumno tiene ${removal.summary.scans} hojas escaneadas, ${removal.summary.results} resultados y ${removal.summary.grades} calificaciones manuales. Se eliminarán junto con su registro.`
          : "Este alumno no tiene hojas escaneadas, resultados ni calificaciones manuales. Se eliminará su registro."}
        onConfirm={() => removal && void removeStudent(removal.student, true)}
      ><strong>{removal?.student.last_names}, {removal?.student.first_names}</strong></DeleteConfirmation>}
    </>
  );
}
