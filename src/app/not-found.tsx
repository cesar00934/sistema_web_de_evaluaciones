import Link from "next/link";

export default function NotFound() {
  return (
    <main className="not-found-page" aria-labelledby="not-found-title">
      <section className="not-found-card">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            C
          </span>
          <span>Evaluaciones Cramer</span>
        </div>
        <p className="not-found-code">404</p>
        <h1 id="not-found-title">Página no encontrada</h1>
        <p className="not-found-description">
          Revisa la dirección o vuelve al panel para continuar.
        </p>
        <Link className="button not-found-link" href="/sistema">
          Volver al panel
        </Link>
      </section>
    </main>
  );
}
