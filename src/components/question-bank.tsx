"use client";
import { useTabState } from "./use-tab-state";
import { useRef, useState } from "react";
import {
  Heading,
  Empty,
  Pager,
  useRows,
  requireUser,
  errorText,
} from "./common";
import { QuestionComposer, blankQuestion } from "./question-composer";
import { useCatalog } from "./catalog";
import { DeleteConfirmation } from "./delete-confirmation";
import { type Question } from "@/lib/domain";
const pageSize = 10;
const questionTypeLabels: Record<Question["type"], string> = {
  multipleChoice: "Opción múltiple",
  openResponse: "Respuesta abierta",
  trueFalse: "Verdadero o falso",
  matching: "Relacionar columnas",
};
export function QuestionBank() {
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useTabState("bank-search", ""),
    [page, setPage] = useTabState("bank-page", 0),
    [editing, setEditing] = useTabState<Question | null>("bank-question", null),
    [questionToDelete, setQuestionToDelete] = useState<Question | null>(null),
    [deleting, setDeleting] = useState(false),
    [message, setMessage] = useState("");
  const { reload, save } = useCatalog(editing !== null);
  const { rows, count, error, loading, load } = useRows<{
    id: string;
    prompt: string;
    payload: Question;
  }>(
    "questions",
    "id,prompt,payload",
    search,
    "prompt",
    page,
    "prompt",
    undefined,
    pageSize,
  );
  async function persist(q: Question) {
    const { db, user } = await requireUser();
    const { error } = await db.from("questions").upsert({
      owner_id: user.id,
      id: q.id,
      prompt: q.prompt,
      area: q.area,
      topic: q.topic,
      difficulty: q.difficulty,
      archived: q.archived,
      payload: q,
    });
    if (error) throw error;
    for (const kind of ["area", "subarea", "topic", "competency"] as const)
      await save(kind, q[kind]);
    await reload();
    await load();
    setMessage("Pregunta guardada en el banco.");
  }
  async function deleteQuestion() {
    if (!questionToDelete || deleting) return;
    setDeleting(true);
    setMessage("");
    try {
      const { db } = await requireUser();
      const { error } = await db.rpc("delete_bank_question", {
        p_question: questionToDelete.id,
      });
      if (error) throw error;
      setMessage("Pregunta eliminada del banco.");
      if (page > 0 && rows.length === 1) setPage(page - 1);
      else await load();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setDeleting(false);
    }
  }
  return (
    <>
      <Heading
        title="Banco de preguntas"
        description="Preguntas, imágenes y catálogos guardados en tu cuenta."
      >
        <button onClick={() => setEditing(blankQuestion())}>
          + Nueva pregunta
        </button>
      </Heading>
      {(message || error) && (
        <p role="status" className="notice">
          {message || error}
        </p>
      )}
      {editing && (
        <QuestionComposer
          key={editing.id}
          initial={editing}
          bankOnly
          onClose={() => setEditing(null)}
          onSave={persist}
        />
      )}
      <section className="card">
        <div className="section-title">
          <h2>{count} preguntas</h2>
          <input
            aria-label="Buscar preguntas"
            placeholder="Buscar enunciado…"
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
                  <th>Pregunta</th>
                  <th>Área / tema</th>
                  <th>Puntaje</th>
                  <th>Estado</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.prompt}</strong>
                      <small>{questionTypeLabels[r.payload.type]}</small>
                    </td>
                    <td>
                      {r.payload.area} · {r.payload.topic}
                    </td>
                    <td>{r.payload.score}</td>
                    <td>{r.payload.archived ? "Archivada" : "Disponible"}</td>
                    <td>
                      <button
                        className="secondary"
                        disabled={deleting}
                        onClick={() => setEditing(r.payload)}
                      >
                        Editar
                      </button>
                      <button
                        className="text-button"
                        disabled={deleting}
                        onClick={async () => {
                          try {
                            await persist({
                              ...r.payload,
                              archived: !r.payload.archived,
                            });
                          } catch (e) {
                            setMessage(errorText(e));
                          }
                        }}
                      >
                        {r.payload.archived ? "Restaurar" : "Archivar"}
                      </button>
                      <button
                        type="button"
                        className="danger"
                        disabled={deleting}
                        onClick={() => {
                          setQuestionToDelete(r.payload);
                          deleteDialogRef.current?.showModal();
                        }}
                      >
                        Eliminar
                      </button>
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
      <DeleteConfirmation
        dialogRef={deleteDialogRef}
        title="Eliminar pregunta del banco"
        description="La pregunta se quitará del banco. Las copias guardadas en evaluaciones y versiones se conservarán."
        onConfirm={() => void deleteQuestion()}
      >
        <p>
          <strong>{questionToDelete?.prompt}</strong>
        </p>
      </DeleteConfirmation>
    </>
  );
}
