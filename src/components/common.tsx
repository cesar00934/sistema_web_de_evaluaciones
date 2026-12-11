"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import { browserClient } from "@/lib/supabase/client";
import { useWorkspace } from "./workspace-context";
export function Heading({
  eyebrow = "GESTIÓN ACADÉMICA",
  title,
  description,
  children,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
export function Empty({
  text = "Todavía no hay registros. Empieza agregando el primero.",
}: {
  text?: string;
}) {
  return (
    <div className="empty">
      <span>◎</span>
      <h3>Todo listo para empezar</h3>
      <p>{text}</p>
    </div>
  );
}
export const TABLE_PAGE_SIZE = 10;

export function Pager({
  page,
  count,
  setPage,
  pageSize = TABLE_PAGE_SIZE,
  disabled = false,
}: {
  page: number;
  count: number;
  setPage: (n: number) => void;
  pageSize?: number;
  disabled?: boolean;
}) {
  return (
    <div className="pager">
      <span>
        {count} registros · Página {page + 1}
      </span>
      <div>
        <button
          type="button"
          className="secondary"
          disabled={disabled || !page}
          onClick={() => setPage(page - 1)}
        >
          Anterior
        </button>
        <button
          type="button"
          className="secondary"
          disabled={disabled || (page + 1) * pageSize >= count}
          onClick={() => setPage(page + 1)}
        >
          Siguiente
        </button>
      </div>
    </div>
  );
}
export const studentNameColumns = ["first_names", "last_names"] as const;

export function searchTerms(filter: string) {
  return filter.normalize("NFC").match(/[\p{L}\p{M}\p{N}’'-]+/gu) ?? [];
}

export function useRows<T>(
  table: string,
  columns: string,
  filter: string,
  searchColumn: string | readonly string[],
  page: number,
  order = "id",
  onlyWhenNull?: string,
  pageSize = TABLE_PAGE_SIZE,
  ascending = true,
  exactFilters?: Record<string, string>,
  enabled = true,
) {
  const { id: ownerId } = useWorkspace();
  const pendingRequest = useRef<AbortController | null>(null);
  const [rows, setRows] = useState<T[]>([]),
    [count, setCount] = useState(0),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!enabled) return;
    pendingRequest.current?.abort();
    const request = new AbortController();
    pendingRequest.current = request;
    setLoading(true);
    let query = browserClient()
      .from(table)
      .select(columns, { count: "exact" })
      .eq("owner_id", ownerId)
      .order(order, { ascending })
      .range(page * pageSize, (page + 1) * pageSize - 1);
    if (order !== "id") query = query.order("id");
    if (onlyWhenNull) query = query.is(onlyWhenNull, null);
    for (const [key, value] of Object.entries(exactFilters ?? {}))
      if (value) query = query.eq(key, value);
    if (typeof searchColumn !== "string") {
      const terms = searchTerms(filter);
      for (const term of new Set(terms)) {
        query = query.or(searchColumn.map(column => `${column}.ilike."%${term}%"`).join(","));
      }
    } else if (filter)
      query = query.ilike(
        searchColumn,
        `%${filter.replaceAll("%", "").replaceAll("_", "")}%`,
      );
    const { data, error, count } = await query.abortSignal(request.signal);
    if (request.signal.aborted) return;
    pendingRequest.current = null;
    if (error) setError(error.message);
    else {
      setRows((data ?? []) as T[]);
      setCount(count ?? 0);
      setError("");
    }
    setLoading(false);
  }, [
    table,
    columns,
    filter,
    searchColumn,
    page,
    order,
    ownerId,
    onlyWhenNull,
    pageSize,
    ascending,
    exactFilters,
    enabled,
  ]);
  useEffect(() => {
    const t = setTimeout(
      () => void load(),
      filter && Array.isArray(searchColumn) ? 120 : filter || Object.values(exactFilters ?? {}).some(Boolean) ? 250 : 0,
    );
    return () => {
      clearTimeout(t);
      pendingRequest.current?.abort();
    };
  }, [exactFilters, filter, load, searchColumn]);
  return { rows, count, error, loading, load };
}
export function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export async function requireUser() {
  const db = browserClient(),
    {
      data: { user },
      error,
    } = await db.auth.getUser();
  if (error || !user) throw Error("La sesión expiró. Vuelve a iniciar sesión.");
  return { db, user };
}
export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : typeof error === "object" && error && "message" in error
      ? String(error.message)
      : "No se pudo completar la operación";
}
