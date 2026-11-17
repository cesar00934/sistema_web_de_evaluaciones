"use client";
import { useId, useState, type ReactNode, type RefObject } from "react";

export function DeleteConfirmation({
  dialogRef,
  title,
  description,
  children,
  onConfirm,
  confirmLabel = "Eliminar definitivamente",
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  title: string;
  description: string;
  children: ReactNode;
  onConfirm: () => void;
  confirmLabel?: string;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const [confirmation, setConfirmation] = useState("");
  const confirmed = confirmation === "ELIMINAR";

  function close() {
    setConfirmation("");
    dialogRef.current?.close();
  }

  return (
    <dialog
      ref={dialogRef}
      className="card result-delete-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClose={() => setConfirmation("")}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
      <p id={descriptionId}>{description}</p>
      <label>
        <span>
          Escribe <strong>ELIMINAR</strong> para confirmar
        </span>
        <input
          type="text"
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      </label>
      <div className="actions">
        <button type="button" className="secondary" onClick={close}>
          Cancelar
        </button>
        <button
          type="button"
          className="danger"
          disabled={!confirmed}
          onClick={() => {
            if (!confirmed) return;
            close();
            onConfirm();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
