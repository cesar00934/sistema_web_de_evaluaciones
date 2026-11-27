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
  const [full, setFull] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const source = full ? path : (thumbnail ?? path);
  const requestKey = JSON.stringify([bucket, source, autoLoad, attempt]);
  const [result, setResult] = useState<{
    key: string;
    url?: string;
    message?: string;
  } | null>(null);
  const current = result?.key === requestKey ? result : null;
  const url = current?.url;
  const message = current?.message;
  const unavailable =
    "Imagen no disponible. Las respuestas y notas se conservan.";
  useEffect(() => {
    if (!autoLoad && !attempt) return;
    const request = new AbortController();
    let objectUrl = "";
    async function load() {
      try {
        const { data, error } = await browserClient()
          .storage.from(bucket)
          .download(
            source,
            {},
            {
              signal: request.signal,
              cache: "no-store",
            },
          );
        if (request.signal.aborted) return;
        if (error || !data) throw error;
        objectUrl = URL.createObjectURL(data);
        setResult({ key: requestKey, url: objectUrl });
      } catch {
        if (!request.signal.aborted)
          setResult({ key: requestKey, message: unavailable });
      }
    }
    void load();
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [autoLoad, attempt, bucket, source, requestKey]);
  return (
    <div>
      {url ? (
        <img
          src={url}
          loading="lazy"
          className="private-image"
          alt="Adjunto académico"
          onError={() => {
            setResult({ key: requestKey, message: unavailable });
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
