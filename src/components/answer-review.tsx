import { useState } from "react";
import { useTabState } from "./use-tab-state";
import type { Item, Question } from "@/lib/domain";
import {
  itemReading,
  optionLabel,
  readingLabels,
  type WrittenText,
} from "@/lib/review-reading";

export interface ManualReview {
  score: number;
  rubric: { text?: string; transcription?: string; selected?: string };
}

type Reading = ReturnType<typeof itemReading>;
type SaveReview = (
  event: React.FormEvent<HTMLFormElement>,
  item: Item,
) => Promise<boolean>;

function AnswerEditor({
  draftScope,
  item,
  question,
  reading,
  existing,
  transcript,
  busy,
  onSave,
  onClose,
}: {
  draftScope: string;
  item: Item;
  question?: Question;
  reading: Reading;
  existing?: ManualReview;
  transcript?: WrittenText;
  busy: boolean;
  onSave: SaveReview;
  onClose: () => void;
}) {
  const key = `review:${draftScope}:${item.questionId}`;
  const [score, setScore, clearScore] = useTabState(
    key + ":score",
    String(existing?.score ?? reading.score ?? ""),
  );
  const [selected, setSelected, clearSelected] = useTabState(
    key + ":selected",
    existing?.rubric.selected ?? "",
  );
  const [rubric, setRubric, clearRubric] = useTabState(
    key + ":rubric",
    existing?.rubric.text ?? "",
  );
  const [written, setWritten, clearWritten] = useTabState(
    key + ":written",
    existing?.rubric.transcription ?? transcript?.text ?? "",
  );
  function choose(value: string) {
    setSelected(value);
    if (value !== "")
      setScore(
        value !== "blank" && Number(value) === item.correctOptionIndex
          ? String(item.score)
          : "0",
      );
  }

  return (
    <form
      className="answer-editor"
      onSubmit={async (event) => {
        if (!(await onSave(event, item))) return;
        clearScore();
        clearSelected();
        clearRubric();
        clearWritten();
        onClose();
      }}
    >
      <div className="answer-edit-fields">
        {item.type === "openResponse" ? (
          <label>
            Transcripción revisada
            <textarea
              name="transcription"
              rows={2}
              value={written}
              onChange={(event) => setWritten(event.target.value)}
            />
          </label>
        ) : (
          <label>
            Respuesta comprobada
            <select
              name="selected"
              value={selected}
              onChange={(event) => choose(event.target.value)}
            >
              <option value="">Asignar solo puntaje</option>
              {Array.from({ length: item.optionCount }, (_, index) => (
                <option key={String(index)} value={index}>
                  {optionLabel(item, index, question)}
                </option>
              ))}
              <option value="blank">Sin respuesta</option>
            </select>
          </label>
        )}
        <label>
          Puntaje / {item.score}
          <input
            name="score"
            type="number"
            min={0}
            max={item.score}
            step="any"
            required
            value={score}
            onChange={(event) => setScore(event.target.value)}
          />
        </label>
      </div>
      <details className="answer-observation" open={rubric ? true : undefined}>
        <summary>Observación</summary>
        <label>
          Motivo u observación
          <input
            name="rubric"
            value={rubric}
            onChange={(event) => setRubric(event.target.value)}
          />
        </label>
      </details>
      <div className="answer-editor-actions">
        {reading.answer?.status === "answered" &&
          reading.answer.selected != null && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => choose(String(reading.answer!.selected))}
            >
              Usar detectada
            </button>
          )}
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => setScore(String(item.score))}
        >
          Puntaje completo
        </button>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => setScore("0")}
        >
          Cero
        </button>
        <button type="submit" disabled={busy}>
          {busy ? "Guardando…" : "Guardar corrección"}
        </button>
      </div>
    </form>
  );
}

export function AnswerReview({
  draftScope,
  item,
  question,
  reading,
  existing,
  transcript,
  editing,
  canEdit,
  busy,
  onEdit,
  onSave,
  onClose,
}: {
  draftScope: string;
  item: Item;
  question?: Question;
  reading: Reading;
  existing?: ManualReview;
  transcript?: WrittenText;
  editing: boolean;
  canEdit: boolean;
  busy: boolean;
  onEdit: () => void;
  onSave: SaveReview;
  onClose: () => void;
}) {
  const [details, setDetails] = useState(false);
  const subIndex = Number(item.questionId.split("#")[1]);
  const detail =
    item.type === "trueFalse"
      ? question?.trueFalseStatements[subIndex]
      : item.type === "matching"
        ? question?.leftColumn[subIndex]
        : undefined;
  const type = {
    multipleChoice: "Alternativas",
    trueFalse: "Verdadero o falso",
    matching: "Relacionar",
    openResponse: "Respuesta abierta",
  }[item.type];
  const state = existing
    ? "Revisada"
    : reading.state === "missing"
      ? "Falta hoja"
      : reading.pending
        ? "Por revisar"
        : reading.answer?.status === "answered" &&
            reading.answer.selected != null &&
            reading.answer.selected === item.correctOptionIndex
          ? "Correcta"
          : "Incorrecta";
  const detected =
    reading.state === "missing"
      ? "—"
      : reading.state === "conflict"
        ? "En conflicto"
        : item.type === "openResponse"
          ? transcript?.text
            ? "Transcrita"
            : "Manuscrita"
          : reading.answer?.status === "answered"
            ? optionLabel(item, reading.answer.selected, question)
            : (readingLabels[reading.state] ?? "Sin lectura");
  const correct =
    item.type === "openResponse"
      ? question?.referenceAnswer || "—"
      : optionLabel(item, item.correctOptionIndex, question);
  const score = existing?.score ?? reading.score;
  const text =
    existing?.rubric.transcription || transcript?.text || transcript?.warning;

  return (
    <article
      className="answer-review"
      id={`corregir-${item.questionId}`}
      aria-label={`Revisar pregunta ${item.label}`}
    >
      <div className="answer-row-head">
        <h4>
          Pregunta {item.label} <small>{type}</small>
        </h4>
        <span className="review-state" data-state={state}>
          {state}
        </span>
      </div>
      <div className="answer-comparison">
        <div>
          <small>Detectada</small>
          <strong title={detected}>{detected}</strong>
        </div>
        <div>
          <small>
            {item.type === "openResponse" ? "Referencia" : "Correcta"}
          </small>
          <strong title={correct}>{correct}</strong>
        </div>
        <div>
          <small>Puntaje{existing ? " docente" : ""}</small>
          <strong>
            {score ?? "—"} / {item.score}
          </strong>
        </div>
      </div>
      <div className="answer-row-actions">
        <button
          type="button"
          className="text-button"
          aria-expanded={details}
          onClick={() => setDetails(!details)}
        >
          {details ? "Ocultar detalle" : "Ver detalle"}
        </button>
        {canEdit && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            aria-expanded={editing}
            onClick={editing ? onClose : onEdit}
          >
            {editing ? "Cerrar edición" : "Corregir"}
          </button>
        )}
      </div>
      {details && (
        <div className="answer-detail">
          {question?.prompt && <p>{question.prompt}</p>}
          {detail && <p>{detail}</p>}
          <p>
            <strong>Detectada:</strong> {detected}
          </p>
          <p>
            <strong>
              {item.type === "openResponse" ? "Referencia:" : "Correcta:"}
            </strong>{" "}
            {correct}
          </p>
          {item.type === "openResponse" && text && (
            <p className="written-text">{text}</p>
          )}
          {transcript?.text && transcript.warning && !existing && <p>{transcript.warning}</p>}
          {existing && (
            <p>
              Puntaje docente {existing.score} / {item.score}
            </p>
          )}
          {existing?.rubric.text && <p>{existing.rubric.text}</p>}
        </div>
      )}
      {editing && canEdit && (
        <AnswerEditor
          draftScope={draftScope}
          item={item}
          question={question}
          reading={reading}
          existing={existing}
          transcript={transcript}
          busy={busy}
          onSave={onSave}
          onClose={onClose}
        />
      )}
    </article>
  );
}
