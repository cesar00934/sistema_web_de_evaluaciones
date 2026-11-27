"use client";
import Link from "next/link";
import { preloadModule } from "./workspace-module";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Users,
  BookOpen,
  FileText,
  ScanLine,
  CheckCheck,
  ChartNoAxesCombined,
  LogOut,
  ChevronDown,
  Menu,
  X,
} from "lucide-react";
import { browserClient } from "@/lib/supabase/client";
import { useCatalog } from "./catalog";
import { useWorkspace } from "./workspace-context";
const sessionCheckInterval = 60_000;
const links = [
  ["", "Inicio", LayoutDashboard],
  ["alumnos", "Alumnos", Users],
  ["preguntas", "Banco de preguntas", BookOpen],
  ["examenes", "Evaluaciones", FileText],
  ["escaner", "Escáner", ScanLine],
  ["correccion", "Corrección", CheckCheck],
  ["resultados", "Resultados y análisis", ChartNoAxesCombined],
] as const;
export function Shell({
  email,
  children,
  role = "teacher",
}: {
  email: string;
  children: React.ReactNode;
  role?: "teacher" | "admin";
}) {
  const path = usePathname(),
    [open, setOpen] = useState(false);
  const { error: catalogError } = useCatalog(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const { id } = useWorkspace();
  useEffect(() => {
    const db = browserClient();
    let checking = false;
    let timer: number | undefined;
    const controller = new AbortController();
    let nextCheckAt = Date.now() + sessionCheckInterval;
    async function checkSession() {
      if (
        checking ||
        document.visibilityState !== "visible" ||
        Date.now() < nextCheckAt
      )
        return scheduleCheck();
      checking = true;
      nextCheckAt = Date.now() + sessionCheckInterval;
      try {
        const { data, error, status } = await db
          .rpc("account_is_active")
          .abortSignal(controller.signal);
        if (
          !controller.signal.aborted &&
          (status === 401 || (!error && data === false))
        )
          window.location.replace("/login");
      } finally {
        checking = false;
        scheduleCheck();
      }
    }
    function scheduleCheck() {
      window.clearTimeout(timer);
      if (
        controller.signal.aborted ||
        checking ||
        document.visibilityState !== "visible"
      )
        return;
      timer = window.setTimeout(
        () => void checkSession(),
        Math.max(0, nextCheckAt - Date.now()),
      );
    }
    scheduleCheck();
    document.addEventListener("visibilitychange", scheduleCheck);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", scheduleCheck);
    };
  }, []);
  useEffect(() => {
    const key = `cramer:tab:${id}:scroll:${path}`;
    let position = 0;
    try {
      position = Number(sessionStorage.getItem(key)) || 0;
    } catch {
      return;
    }
    let restoring = position > 0;
    const observer = new ResizeObserver(() => {
      if (!restoring) return;
      if (document.documentElement.scrollHeight - window.innerHeight < position)
        return;
      window.scrollTo({ top: position, behavior: "instant" });
      finish();
    });
    function finish() {
      restoring = false;
      observer.disconnect();
    }
    const timeout = window.setTimeout(finish, 3000);
    if (restoring) observer.observe(document.body);
    function save() {
      if (restoring) return;
      try {
        sessionStorage.setItem(key, String(window.scrollY));
      } catch {
        // Scrolling remains available without browser storage.
      }
    }
    window.addEventListener("scroll", save, { passive: true });
    window.addEventListener("wheel", finish, { passive: true });
    window.addEventListener("touchstart", finish, { passive: true });
    window.addEventListener("keydown", finish);
    return () => {
      finish();
      window.clearTimeout(timeout);
      window.removeEventListener("scroll", save);
      window.removeEventListener("wheel", finish);
      window.removeEventListener("touchstart", finish);
      window.removeEventListener("keydown", finish);
    };
  }, [id, path]);
  return (
    <div className="app">
      <aside
        id="workspace-sidebar"
        className={open ? "sidebar open" : "sidebar"}
      >
        <Link className="brand" href="/sistema">
          <span className="brand-mark" aria-hidden="true">
            C
          </span>
          <span>
            Evaluaciones <b>Cramer</b>
          </span>
        </Link>
        <nav aria-label="Navegación principal">
          {links.map(([slug, label, Icon]) => (
            <Link
              prefetch={false}
              onMouseEnter={() => preloadModule(slug)}
              onFocus={() => preloadModule(slug)}
              key={slug}
              href={`/sistema${slug ? `/${slug}` : ""}`}
              onClick={() => setOpen(false)}
              className={
                path === `/sistema${slug ? `/${slug}` : ""}` ? "active" : ""
              }
            >
              <Icon size={19} />
              {label}
            </Link>
          ))}
          {role === "admin" && (
            <Link
              className={path === "/sistema/administracion" ? "active" : ""}
              onMouseEnter={() => preloadModule("administracion")}
              onFocus={() => preloadModule("administracion")}
              href="/sistema/administracion"
              prefetch={false}
              onClick={() => setOpen(false)}
            >
              <Users size={19} />
              Administración
            </Link>
          )}
        </nav>
        <div className="sidebar-account">
          <button
            type="button"
            className="account-trigger"
            popoverTarget="sidebar-account-menu"
          >
            <span className="avatar" aria-hidden="true">
              {email[0]?.toUpperCase() || "C"}
            </span>
            <span className="account-trigger-email" title={email}>
              {email || "Mi cuenta"}
            </span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <div
            id="sidebar-account-menu"
            popover="auto"
            className="account-popover"
            aria-label="Cuenta"
          >
            <div className="account">
              <span className="avatar" aria-hidden="true">
                {email[0]?.toUpperCase() || "C"}
              </span>
              <span className="account-email" title={email}>
                {email || "Mi cuenta"}
              </span>
            </div>
            <button
              type="button"
              className="sidebar-logout"
              disabled={logoutPending}
              onClick={async () => {
                setLogoutPending(true);
                setLogoutError("");
                try {
                  const { error } = await browserClient().auth.signOut({
                    scope: "local",
                  });
                  if (error) throw error;
                  window.location.replace("/login");
                } catch {
                  setLogoutError(
                    "No se pudo cerrar la sesión. Intenta otra vez.",
                  );
                  setLogoutPending(false);
                }
              }}
            >
              <LogOut size={18} aria-hidden="true" />
              {logoutPending ? "Cerrando sesión…" : "Cerrar sesión"}
            </button>
            {logoutError && (
              <p className="error" role="alert">
                {logoutError}
              </p>
            )}
          </div>
        </div>
      </aside>
      <div className="workspace">
        <div className="mobile-navigation">
          <button
            type="button"
            aria-label={open ? "Cerrar navegación" : "Abrir navegación"}
            aria-expanded={open}
            aria-controls="workspace-sidebar"
            className="icon-button mobile-menu"
            onClick={() => setOpen((visible) => !visible)}
          >
            {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>
        </div>
        <main className="content">
          {catalogError && <p className="notice">{catalogError}</p>}
          {children}
        </main>
      </div>
    </div>
  );
}
