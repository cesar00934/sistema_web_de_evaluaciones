"use client";
import { ShieldCheck, GraduationCap, Trash2 } from "lucide-react";
import { ActionMenu } from "./action-menu";
import { TABLE_PAGE_SIZE } from "./common";
import { useTabState } from "./use-tab-state";
import { ReviewCoverage } from "./academic-chart";
import { useCallback, useEffect, useRef, useState } from "react";
import { browserClient } from "@/lib/supabase/client";
import { Heading, Pager, errorText, Empty } from "./common";
import { resultQuery, emptyFilters, type ResultRow } from "@/lib/result-query";
import { DeleteConfirmation } from "./delete-confirmation";
import { useWorkspace } from "./workspace-context";
type Profile = {
  id: string;
  email: string;
  display_name: string;
  role: "teacher" | "admin";
};
export function AdminPanel() {
  const { id: currentUserId } = useWorkspace();
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const roleDialogRef = useRef<HTMLDialogElement>(null);
  const [users, setUsers] = useState<Profile[]>([]),
    [resultOwners, setResultOwners] = useState<Record<string, string>>({}),
    [results, setResults] = useState<ResultRow[]>([]),
    [page, setPage] = useTabState("admin-results-page", 0),
    [userPage, setUserPage] = useTabState("admin-users-page", 0),
    [userCount, setUserCount] = useState(0),
    [count, setCount] = useState(0),
    [pendingCount, setPendingCount] = useState<number | null>(null),
    [owner, setOwner] = useTabState("admin-owner", ""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [userToRemove, setUserToRemove] = useState<Profile | null>(null),
    [userToChange, setUserToChange] = useState<Profile | null>(null),
    [query, setQuery] = useTabState("admin-user-search", "");
  const load = useCallback(async () => {
    const db = browserClient();
    let q = db
      .from("profiles")
      .select("id,email,display_name,role", { count: "exact" })
      .is("removed_at", null)
      .order("email")
      .range(userPage * TABLE_PAGE_SIZE, (userPage + 1) * TABLE_PAGE_SIZE - 1);
    if (query) q = q.ilike("email", `%${query.replaceAll("%", "")}%`);
    let pending = db
      .from("results")
      .select("id", { count: "exact", head: true })
      .gt("pending", 0);
    if (owner) pending = pending.eq("owner_id", owner);
    const [p, r, pendingResults] = await Promise.all([
      q,
      resultQuery(db, { ...emptyFilters, owner }).range(
        page * TABLE_PAGE_SIZE,
        (page + 1) * TABLE_PAGE_SIZE - 1,
      ),
      pending,
    ]);
    if (p.error || r.error) {
      setMessage(p.error?.message ?? r.error?.message ?? "Error");
      return;
    }
    setUsers(p.data);
    setUserCount(p.count ?? 0);
    const rows = r.data as unknown as ResultRow[];
    setResults(rows);
    const ids = [...new Set(rows.map((row) => row.owner_id))];
    if (ids.length) {
      const { data } = await db
        .from("profiles")
        .select("id,email")
        .in("id", ids);
      setResultOwners(
        Object.fromEntries((data ?? []).map((p) => [p.id, p.email])),
      );
    } else setResultOwners({});
    setCount(r.count ?? 0);
    setPendingCount(pendingResults.error ? null : pendingResults.count);
  }, [page, userPage, owner, query]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 200);
    return () => clearTimeout(timer);
  }, [load]);
  const nextRole = userToChange?.role === "admin" ? "teacher" : "admin";
  async function changeRole() {
    if (!userToChange || userToChange.id === currentUserId || busy) return;
    setBusy(true);
    setMessage("");
    roleDialogRef.current?.close();
    try {
      const { error } = await browserClient().rpc("admin_set_role", {
        p_user: userToChange.id,
        p_role: nextRole,
      });
      if (error) throw error;
      setMessage("Rol actualizado.");
      await load();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function removeUser() {
    if (!userToRemove || userToRemove.id === currentUserId || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await browserClient().rpc("admin_remove_user", {
        p_user: userToRemove.id,
      });
      if (error) throw error;
      setMessage("Cuenta retirada. Sus calificaciones siguen en el historial.");
      if (userPage > 0 && users.length === 1) setUserPage(userPage - 1);
      else await load();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const mode = String(f.get("mode"));
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(f.get("email")),
          name: String(f.get("name")),
          mode,
          ...(mode === "create" ? { password: String(f.get("password")) } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setMessage(data.message);
      await load();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Heading
        title="Administración"
        description="Usuarios y resultados de todos los docentes. Los datos conservan su propietario."
      />
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <section className="card">
        <h2>Agregar usuario docente</h2>
        <form onSubmit={create}>
          <div className="form-grid">
            <label>
              Nombre
              <input name="name" required maxLength={120} />
            </label>
            <label>
              Correo
              <input name="email" type="email" required />
            </label>
            <label>
              Forma de acceso
              <select name="mode">
                <option value="create">Crear con contraseña</option>
                <option value="invite">Enviar invitación por correo</option>
              </select>
            </label>
            <label>
              Contraseña inicial (solo para creación directa)
              <input
                name="password"
                type="password"
                minLength={10}
                autoComplete="new-password"
              />
            </label>
          </div>
          <button disabled={busy}>
            {busy ? "Procesando…" : "Agregar docente"}
          </button>
        </form>
      </section>
      <section className="card">
        <div className="section-title">
          <h2>Usuarios</h2>
          <input
            aria-label="Buscar usuarios"
            placeholder="Buscar por correo…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setUserPage(0);
            }}
          />
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Rol</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <strong>{u.display_name || u.email}</strong>
                    <small>
                      {u.email}
                      {u.id === currentUserId && (
                        <span className="admin-own-account">Tu cuenta</span>
                      )}
                    </small>
                  </td>
                  <td>{u.role === "admin" ? "Administrador" : "Docente"}</td>
                  <td>
                    <div className="actions admin-actions">
                      <button
                        className="secondary"
                        onClick={() => {
                          setOwner(u.id);
                          setPage(0);
                        }}
                      >
                        Ver calificaciones
                      </button>
                      {u.id !== currentUserId && (
                        <ActionMenu
                          label={`Acciones para ${u.email}`}
                          align="start"
                          disabled={busy}
                          actions={[
                            {
                              label:
                                u.role === "admin"
                                  ? "Convertir en docente"
                                  : "Hacer administrador",
                              icon:
                                u.role === "admin"
                                  ? GraduationCap
                                  : ShieldCheck,
                              run: () => {
                                setUserToChange(u);
                                roleDialogRef.current?.showModal();
                              },
                            },
                            {
                              label: "Eliminar cuenta",
                              icon: Trash2,
                              destructive: true,
                              run: () => {
                                setUserToRemove(u);
                                deleteDialogRef.current?.showModal();
                              },
                            },
                          ]}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={userPage} count={userCount} setPage={setUserPage} />
      </section>
      <section className="card">
        <div className="section-title">
          <h2>Calificaciones de todos los alumnos</h2>
          {owner && (
            <button
              className="secondary"
              onClick={() => {
                setOwner("");
                setPage(0);
              }}
            >
              Mostrar todos los docentes
            </button>
          )}
        </div>
        {pendingCount !== null && (
          <div className="admin-coverage">
            <h3>
              {owner
                ? "Estado de los resultados del docente seleccionado"
                : "Estado de los resultados de todos los docentes"}
            </h3>
            <ReviewCoverage total={count} pending={pendingCount} />
          </div>
        )}
        {!results.length ? (
          <Empty />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Alumno</th>
                  <th>Grupo</th>
                  <th>Evaluación</th>
                  <th>Nota</th>
                  <th>Estado</th>
                  <th>Cuenta docente</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={`${r.owner_id}-${r.id}`}>
                    <td>
                      {r.students.last_names}, {r.students.first_names}
                    </td>
                    <td>
                      {r.students.grade} · {r.students.section}
                    </td>
                    <td>{r.versions.exams.title}</td>
                    <td>{Number(r.grade).toFixed(2)}</td>
                    <td>{r.pending ? "Pendiente" : "Confirmado"}</td>
                    <td>{resultOwners[r.owner_id] ?? r.owner_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} count={count} setPage={setPage} />
      </section>
      <dialog
        ref={roleDialogRef}
        className="card result-delete-dialog"
        aria-labelledby="change-role-title"
        aria-describedby="change-role-description"
      >
        <h2 id="change-role-title">Confirmar cambio de rol</h2>
        <p>
          <strong>{userToChange?.email}</strong>
        </p>
        <p id="change-role-description">
          {nextRole === "admin"
            ? "La cuenta podrá administrar usuarios y consultar las calificaciones de todos los docentes."
            : "La cuenta perderá el acceso a Administración y conservará su espacio docente."}
        </p>
        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={() => roleDialogRef.current?.close()}
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy || !userToChange}
            onClick={() => void changeRole()}
          >
            {nextRole === "admin"
              ? "Hacer administrador"
              : "Convertir en docente"}
          </button>
        </div>
      </dialog>
      <DeleteConfirmation
        dialogRef={deleteDialogRef}
        title="Eliminar acceso de la cuenta"
        description="La cuenta perderá el acceso a CRAMER EVAL. Sus calificaciones e imágenes se conservarán."
        confirmLabel="Eliminar acceso"
        onConfirm={() => void removeUser()}
      >
        <p>
          <strong>{userToRemove?.email}</strong>
        </p>
      </DeleteConfirmation>
    </>
  );
}
