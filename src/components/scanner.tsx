"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Upload, ScanLine } from "lucide-react";
import {
  Heading,
  useRows,
  requireUser,
  errorText,
  searchTerms,
  studentNameColumns,
} from "./common";
import { browserClient } from "@/lib/supabase/client";
import { sheetLayout, type Version, type Answer } from "@/lib/domain";
import { recognize } from "@/lib/worker-client";
import { useWorkspace } from "./workspace-context";
import type { SheetIdentity } from "@/lib/sheet-identity";
interface Job {
  id: string;
  name: string;
  state: string;
  error?: string;
  scan?: Record<string, unknown>;
  answers?: Answer[];
  conflict?: string;
}
interface PendingImage {
  id: string;
  file: File;
  url: string;
  identity?: SheetIdentity | null;
  detectedVersion?: Version;
  detectionError?: string;
}
export function Scanner() {
  const { id: ownerId } = useWorkspace();
  const [sQuery, setSQuery] = useState(""),
    [confirmedStudent, setConfirmedStudent] = useState<{
      id: string;
      first_names: string;
      last_names: string;
      grade: string;
      section: string;
    } | null>(null),
    [jobs, setJobs] = useState<Job[]>([]),
    [pending, setPending] = useState<PendingImage[]>([]),
    [preparing, setPreparing] = useState(false),
    [selectedImage, setSelectedImage] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [cameras, setCameras] = useState<MediaDeviceInfo[]>([]),
    [camera, setCamera] = useState(""),
    [streaming, setStreaming] = useState(false);
  const student = confirmedStudent?.id ?? "";
  const nativeCamera = useRef<HTMLInputElement>(null),
    video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    pendingRef = useRef<PendingImage[]>([]),
    staging = useRef(false),
    mounted = useRef(true),
    active = useRef(false);
  const students = useRows<{
    id: string;
    first_names: string;
    last_names: string;
    grade: string;
    section: string;
  }>(
    "students",
    "id,first_names,last_names,grade,section",
    sQuery.trim(),
    studentNameColumns,
    0,
    "last_names",
  );
  const studentSearch = searchTerms(sQuery.toLocaleLowerCase("es"));
  const suggestions = students.rows.filter((candidate) =>
    studentSearch.every((term) =>
      studentNameColumns.some((column) =>
        candidate[column].normalize("NFC").toLocaleLowerCase("es").includes(term),
      ),
    ),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current = false;
      stream.current?.getTracks().forEach((t) => t.stop());
      pendingRef.current.forEach((p) => URL.revokeObjectURL(p.url));
      pendingRef.current = [];
    };
  }, []);
  useEffect(() => {
    if (!pending.length && !busy && !preparing) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    function confirmNavigation(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (
        !link ||
        link.target ||
        link.download ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const destination = new URL(link.href, location.href);
      if (
        destination.origin !== location.origin ||
        destination.pathname === location.pathname
      )
        return;
      if (
        busy ||
        preparing ||
        !window.confirm("Hay hojas sin guardar. ¿Salir del escáner?")
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (busy || preparing)
          setMessage("Espera a que termine el procesamiento antes de salir.");
      }
    }
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", confirmNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", confirmNavigation, true);
    };
  }, [pending.length, busy, preparing]);
  const update = (id: string, patch: Partial<Job>) =>
    setJobs((j) => j.map((v) => (v.id === id ? { ...v, ...patch } : v)));
  function replacePending(next: PendingImage[]) {
    pendingRef.current = next;
    setPending(next);
  }
  function removePending(id: string) {
    const item = pendingRef.current.find((p) => p.id === id);
    if (item) URL.revokeObjectURL(item.url);
    replacePending(pendingRef.current.filter((p) => p.id !== id));
  }
  async function stage(files: File[]) {
    if (active.current || staging.current || !files.length) return;
    if (pendingRef.current.length + files.length > 50) {
      setMessage(
        "Puedes preparar hasta 50 imágenes. Quita algunas antes de añadir más.",
      );
      return;
    }
    staging.current = true;
    setPreparing(true);
    setMessage("");
    const errors: string[] = [];
    const verifiedVersions = new Map<string, Version>();
    try {
      for (const source of files) {
        let url = "";
        try {
          if (!source.size || source.size > 20 * 1024 * 1024)
            throw Error("Usa imágenes de hasta 20 MB.");
          if (
            source.type &&
            !["image/jpeg", "image/png", "image/webp"].includes(source.type)
          )
            throw Error("Usa JPG, PNG o WebP.");
          // Mobile pickers can revoke the gallery handle before the worker starts.
          const file = new File([await source.arrayBuffer()], source.name, {
            type: source.type,
            lastModified: source.lastModified,
          });
          url = URL.createObjectURL(file);
          const img = new Image();
          img.src = url;
          try {
            await img.decode();
          } catch {
            throw Error(
              "No se pudo abrir la imagen. Selecciona otro archivo JPG, PNG o WebP.",
            );
          }
          if (img.naturalWidth * img.naturalHeight > 32_000_000)
            throw Error("La imagen supera 32 megapíxeles.");
          if (!mounted.current) {
            URL.revokeObjectURL(url);
            return;
          }
          const item: PendingImage = { id: crypto.randomUUID(), file, url };
          try {
            const { identifySheet } = await import("@/lib/sheet-identity");
            item.identity = identifySheet(img);
            if (!item.identity)
              throw Error(
                "No se encontró un QR válido. Vuelve a capturar la hoja con el código completo y nítido.",
              );
            const key = JSON.stringify([
              item.identity.examId,
              item.identity.versionId,
            ]);
            let data = verifiedVersions.get(key);
            if (!data) {
              const result = await browserClient()
                .from("versions")
                .select(
                  "id,exam_id,label,questions,items,page_count,exams!inner(archived_at)",
                )
                .is("exams.archived_at", null)
                .is("archived_at", null)
                .eq("owner_id", ownerId)
                .eq("id", item.identity.versionId)
                .eq("exam_id", item.identity.examId)
                .single();
              if (result.error || !result.data)
                throw Error(
                  "El QR identifica una versión que no está disponible en tu cuenta. Comprueba el examen y vuelve a cargar la hoja.",
                );
              data = result.data as Version;
              verifiedVersions.set(key, data);
            }
            if (item.identity.pageNumber > sheetLayout(data.questions).length)
              throw Error(
                "El QR indica una página que no pertenece a esta versión.",
              );
            item.detectedVersion = data;
          } catch (e) {
            item.detectionError = errorText(e);
          }
          if (!mounted.current) {
            URL.revokeObjectURL(url);
            return;
          }
          replacePending([...pendingRef.current, item]);
          setSelectedImage(item.id);
        } catch (e) {
          if (url) URL.revokeObjectURL(url);
          const message = e instanceof DOMException && e.name === "NotReadableError"
            ? "Vuelve a seleccionar la foto para permitir su lectura."
            : errorText(e);
          errors.push(`${source.name}: ${message}`);
        }
      }
      if (mounted.current) setMessage(errors.join(" · "));
    } finally {
      staging.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const previewImage =
    pending.find((p) => p.id === selectedImage) ?? pending[0];
  const assignmentReady =
    pending.length > 0 &&
    pending.every((p) => !p.detectionError && p.identity && p.detectedVersion);
  useEffect(() => {
    if (!pending.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.length]);
  function stop() {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setStreaming(false);
  }
  async function start(deviceId = camera) {
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw Error(
          "La cámara requiere HTTPS o localhost. Puedes subir imágenes.",
        );
      stop();
      const s = await navigator.mediaDevices.getUserMedia({
        video: deviceId
          ? {
              deviceId: { exact: deviceId },
              width: { ideal: 2560 },
              height: { ideal: 1920 },
            }
          : {
              facingMode: { ideal: "environment" },
              width: { ideal: 2560 },
              height: { ideal: 1920 },
            },
        audio: false,
      });
      stream.current = s;
      setStreaming(true);
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play();
      }
      setCameras(
        (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === "videoinput",
        ),
      );
      setMessage("");
    } catch (e) {
      setMessage(
        `Cámara: ${errorText(e)}. Usa la carga de archivos o reintenta.`,
      );
    }
  }
  async function persist(
    job: Job,
    resolution = "reject",
    session?: Awaited<ReturnType<typeof requireUser>>,
  ) {
    const { db, user } = session ?? (await requireUser());
    if (user.id !== ownerId) throw Error("La cuenta cambió. Recarga la página para continuar.");
    const { data, error } = await db.rpc("commit_scan", {
      p_scan: job.scan,
      p_answers: job.answers,
      p_resolution: resolution,
    });
    if (error) throw error;
    if (data.disposition === "conflict") {
      update(job.id, {
        state: "Conflicto: ya existe esta página del alumno",
        conflict: data.scanId,
      });
      return;
    }
    if (data.disposition === "duplicate") {
      update(job.id, {
        state: "Duplicado: ya estaba registrado",
        error: undefined,
        conflict: undefined,
        answers: undefined,
        scan: undefined,
      });
      return;
    }
    update(job.id, {
      state: "Corrección guardada · Sin imagen",
      error: undefined,
      conflict: undefined,
      answers: undefined,
      scan: undefined,
    });
  }
  async function process() {
    if (!assignmentReady || !student) {
      setMessage(
        "Confirma al alumno y verifica que todas las hojas del lote tengan un QR válido.",
      );
      return;
    }
    if (active.current || staging.current) return;
    const batch = [...pendingRef.current];
    if (!batch.length) {
      setMessage("Carga o captura al menos una imagen antes de escanear.");
      return;
    }
    active.current = true;
    setBusy(true);
    setMessage("");
    const initial = batch.map((p) => ({
      id: crypto.randomUUID(),
      name: p.file.name,
      state: "En cola",
    }));
    setJobs((j) => [...initial, ...j].slice(0, 100));
    stop();
    let session: Awaited<ReturnType<typeof requireUser>> | undefined;
    for (let i = 0; i < batch.length; i++) {
      const file = batch[i].file,
        job = initial[i];
      try {
        if (
          file.size > 20 * 1024 * 1024 ||
          (file.type &&
            !["image/jpeg", "image/png", "image/webp"].includes(file.type))
        )
          throw Error("Usa JPG, PNG o WebP de hasta 20 MB");
        update(job.id, { state: "Reconociendo imagen original…" });
        const {
          detectedVersion: assignedVersion,
          identity,
          detectionError,
        } = batch[i];
        if (!assignedVersion || !identity || detectionError)
          throw Error("La hoja debe tener un QR válido antes de procesarla.");
        const [result, verifiedSession] = await Promise.all([
          recognize(file, assignedVersion, identity.pageNumber),
          session ?? requireUser(),
        ]);
        session = verifiedSession;
        if (!result.ok) throw Error(result.error);
        if (result.page !== identity.pageNumber)
          throw Error("La página reconocida no coincide con el QR.");
        let transcript = "";
        // A whole-page failure has no usable measurements. Keep the image in
        // the queue so the teacher can retry before recording a result.
        if (result.warning) throw Error(result.warning);
        if (result.writtenWarning) throw Error(result.writtenWarning);
        if (result.written?.length) {
          try {
            const { recognizeHandwriting } =
              await import("@/lib/handwriting-client");
            const answers = await recognizeHandwriting(result.written, (text) =>
              update(job.id, { state: text }),
            );
            transcript = JSON.stringify({
              format: "cramer-written-v1",
              answers,
            });
          } catch (error) {
            throw Error(`Transcripción pendiente: ${errorText(error)} Puedes reintentar con la misma hoja.`);
          }
        }

        const scan = {
          id: job.id,
          version_id: assignedVersion.id,
          student_id: student,
          page_number: result.page,
          image_hash: result.hash,
          warning: result.warning,
          transcript,
        };
        const full = {
          ...job,
          scan,
          answers: result.answers,
        };
        update(job.id, {
          ...full,
          state: result.warning || "Guardando respuestas…",
        });
        await persist(full, "reject", session);
        removePending(batch[i].id);
      } catch (e) {
        update(job.id, { state: "Requiere atención", error: errorText(e) });
      }
    }
    active.current = false;
    setBusy(false);
  }
  async function capture() {
    if (!video.current?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.current.videoWidth;
    canvas.height = video.current.videoHeight;
    canvas.getContext("2d")!.drawImage(video.current, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) {
        void stage([
          new File([blob], `captura-${Date.now()}.png`, { type: "image/png" }),
        ]);
        stop();
      }
    }, "image/png");
  }
  return (
    <>
      <Heading
        eyebrow="CAPTURA Y RECONOCIMIENTO"
        title="Una hoja. Todas las respuestas."
        description="Carga las imágenes: el QR detecta la versión y la página. Confirma al alumno y pulsa Escanear y guardar."
      />
      <div className="scanner-grid">
        <section className="card capture">
          <div className="section-title">
            <h2>1. Carga o captura imágenes</h2>
            <ScanLine />
          </div>
          <div className={streaming ? "camera-view live" : "camera-view"}>
            <video ref={video} autoPlay playsInline muted hidden={!streaming} />
            {!streaming && previewImage && (
              <img
                className="scan-preview"
                src={previewImage.url}
                alt={`Vista previa: ${previewImage.file.name}`}
              />
            )}
            {!streaming && !previewImage && (
              <div>
                <Camera size={48} />
                <h3>Carga o captura la hoja</h3>
                <p>
                  Encuadra los cuatro marcadores y el QR.
                  <br />
                  Toca la hoja para enfocar en la cámara del celular y dispara cuando el texto se vea nítido.
                </p>
              </div>
            )}
          </div>
          <div className="actions">
            <button
              disabled={busy || preparing}
              onClick={() => {
                if (streaming) void capture();
                else if (navigator.maxTouchPoints > 0 && nativeCamera.current && "capture" in nativeCamera.current)
                  nativeCamera.current.click();
                else void start();
              }}
            >
              <Camera size={17} />
              {streaming ? "Capturar hoja" : "Abrir cámara"}
            </button>
            <input
              ref={nativeCamera}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              hidden
              disabled={busy || preparing}
              onChange={async (event) => {
                const input = event.currentTarget;
                if (input.files) await stage(Array.from(input.files));
                input.value = "";
              }}
            />
            {streaming && (
              <button className="secondary" onClick={stop}>
                Detener
              </button>
            )}
            <label
              className={`button secondary ${busy || preparing ? "disabled" : ""}`}
            >
              <Upload size={17} />
              Cargar imágenes
              <input
                type="file"
                multiple
                hidden
                accept="image/jpeg,image/png,image/webp"
                disabled={busy || preparing}
                onChange={async (event) => {
                  const input = event.currentTarget;
                  if (input.files) await stage(Array.from(input.files));
                  input.value = "";
                }}
              />
            </label>
          </div>
          {preparing && (
            <p role="status">
              Preparando imágenes y detectando versión por QR…
            </p>
          )}
          {pending.length > 0 && (
            <section className="scan-pending" aria-label="Imágenes preparadas">
              <h3>Imágenes listas para escanear · {pending.length}</h3>
              <div className="scan-thumbnails">
                {pending.map((p) => (
                  <article key={p.id}>
                    <button
                      className="scan-thumbnail"
                      disabled={busy || preparing}
                      onClick={() => {
                        stop();
                        setSelectedImage(p.id);
                      }}
                      aria-label={`Ver ${p.file.name}`}
                    >
                      <img src={p.url} alt={p.file.name} />
                      <span>{p.file.name}</span>
                    </button>
                    <small className={p.detectionError ? "error" : "muted"}>
                      {p.detectionError ??
                        (p.detectedVersion
                          ? `QR: ${p.detectedVersion.label} · Página ${p.identity!.pageNumber}`
                          : "QR no disponible.")}
                    </small>
                    <button
                      className="text-button"
                      disabled={busy || preparing}
                      onClick={() => removePending(p.id)}
                      aria-label={`Quitar ${p.file.name}`}
                    >
                      Quitar
                    </button>
                  </article>
                ))}
              </div>
            </section>
          )}
          {cameras.length > 1 && (
            <label>
              Cámara
              <select
                value={camera}
                onChange={(e) => {
                  setCamera(e.target.value);
                  void start(e.target.value);
                }}
              >
                {cameras.map((c) => (
                  <option value={c.deviceId} key={c.deviceId}>
                    {c.label || "Cámara"}
                  </option>
                ))}
              </select>
            </label>
          )}
          <small className="muted">
            Hasta 50 archivos · 20 MB por imagen · Procesamiento secuencial
          </small>
        </section>
        <div className="scan-workflow">
          <section className="card">
            <h2>2. Confirma al alumno</h2>
            {previewImage?.detectedVersion && (
              <div className="notice" role="status">
                <strong>
                  Versión detectada automáticamente:{" "}
                  {previewImage.detectedVersion.label}
                </strong>
                <br />
                Página {previewImage.identity!.pageNumber} · Examen{" "}
                {previewImage.detectedVersion.exam_id.slice(0, 8)}
              </div>
            )}
            {previewImage?.detectionError && (
              <p role="alert" className="error">
                {previewImage.detectionError}
              </p>
            )}
            <div className="scan-student-search">
              <label>
                Buscar alumno por nombre o apellido
                <input
                  type="search"
                  autoComplete="off"
                  value={sQuery}
                  placeholder="Nombre o apellido…"
                  disabled={busy}
                  onChange={(event) => {
                    setConfirmedStudent(null);
                    setSQuery(event.target.value);
                  }}
                />
              </label>
              {studentSearch.length > 0 &&
                (suggestions.length ? (
                  <ul
                    className="scan-student-suggestions"
                    aria-label="Alumnos encontrados"
                  >
                    {suggestions.map((candidate) => (
                      <li key={candidate.id}>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => {
                            setConfirmedStudent(candidate);
                            setSQuery("");
                          }}
                        >
                          <strong>
                            {candidate.last_names}, {candidate.first_names}
                          </strong>
                          <small>
                            {candidate.grade} · {candidate.section}
                          </small>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <small role="status" className="muted">
                    {students.loading
                      ? "Buscando alumnos…"
                      : "No hay coincidencias."}
                  </small>
                ))}
              {confirmedStudent && (
                <p role="status" className="scan-student-confirmed">
                  <strong>Alumno confirmado</strong> ·{" "}
                  {confirmedStudent.last_names}, {confirmedStudent.first_names}
                </p>
              )}
            </div>
          </section>
          <section className="card scan-submit">
            <h2>3. Escanear y guardar</h2>
            {confirmedStudent && (
              <p>
                <strong>Alumno:</strong> {confirmedStudent.last_names},{" "}
                {confirmedStudent.first_names}
              </p>
            )}
            {pending.length > 0 && (
              <small className="muted">
                Todas las imágenes del lote se asignarán al mismo alumno. Para
                otro alumno, procesa un lote aparte.
              </small>
            )}
            <p className="muted">
              {!pending.length
                ? "Carga hojas OMR con QR y confirma al alumno."
                : !assignmentReady
                  ? "Quita o vuelve a capturar las hojas con errores de QR para continuar."
                  : !student
                    ? "Confirma al alumno para continuar."
                    : "Listo. Al pulsar el botón se reconocerán y guardarán las respuestas para el alumno seleccionado."}
            </p>
            <button
              disabled={busy || preparing || !assignmentReady || !student}
              onClick={() => void process()}
            >
              <ScanLine size={18} />
              {busy ? "Escaneando y guardando…" : "Escanear y guardar"}
            </button>
          </section>
        </div>
      </div>
      {(message || students.error) && (
        <div role="status" className="notice">
          {message || students.error}
        </div>
      )}
      {jobs.length > 0 && (
        <section className="card">
          <h2>Actividad de captura</h2>
          {jobs.map((j) => (
            <div className="scan-job" key={j.id}>
              <strong>{j.name}</strong>
              <p>{j.state}</p>
              {j.error && (
                <p className="error">
                  {j.error}
                </p>
              )}
              <div className="actions">
                {j.conflict && (
                  <>
                    <button
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await persist(j, "replace");
                        } catch (e) {
                          update(j.id, { error: errorText(e) });
                        }
                      }}
                    >
                      Reemplazar página anterior
                    </button>
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await persist(j, "compare");
                        } catch (e) {
                          update(j.id, { error: errorText(e) });
                        }
                      }}
                    >
                      Conservar ambas para comparar
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        update(j.id, {
                          state: "Descartado; se conserva la página anterior",
                          conflict: undefined,
                          answers: undefined,
                          scan: undefined,
                        })
                      }
                    >
                      Descartar nueva
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
