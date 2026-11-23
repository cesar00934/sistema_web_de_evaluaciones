"use client";
import { useEffect, useState } from "react";
import { browserClient } from "@/lib/supabase/client";

export function PrivateImage({
  path,
  bucket = "questions",
  thumbnail,
  autoLoad = false,
}: {
  path: string;
  bucket?: string;
  thumbnail?: string | null;
  autoLoad?: boolean;
}) {
  const [url, setUrl] = useState(""),
    [message, setMessage] = useState(""),
    [full, setFull] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!autoLoad && !attempt) return;
    const request = new AbortController();
    let objectUrl = "";
    setUrl("");
    setMessage("");
    async function load() {
      try {
        const { data, error } = await browserClient()
          .storage.from(bucket)
          .download(
            full ? path : (thumbnail ?? path),
            {},
            {
              signal: request.signal,
              cache: "no-store",
            },
          );
        if (request.signal.aborted) return;
        if (error || !data) throw error;
        objectUrl = URL.createObjectURL(data);
        setUrl(objectUrl);
      } catch {
        if (!request.signal.aborted)
          setMessage(
            "Imagen no disponible. Las respuestas y notas se conservan.",
          );
      }
    }
    void load();
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [autoLoad, path, bucket, thumbnail, full, attempt]);
  return (
    <div>
      {url ? (
        <img
          src={url}
          loading="lazy"
          className="private-image"
          alt="Adjunto académico"
          onError={() => {
            setUrl("");
            setMessage(
              "Imagen no disponible. Las respuestas y notas se conservan.",
            );
          }}
        />
      ) : (
        <button
          type="button"
          className="secondary"
          onClick={() => setAttempt((count) => count + 1)}
        >
          {thumbnail && !full ? "Ver miniatura" : "Ver imagen"}
        </button>
      )}
      {thumbnail && url && !full && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setFull(true);
            setAttempt((count) => count + 1);
          }}
        >
          Abrir imagen completa
        </button>
      )}
      {message && <p className="muted">{message}</p>}
    </div>
  );
}
