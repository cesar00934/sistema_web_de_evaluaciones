import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { WorkspaceModule } from "@/components/workspace-module";
import { authenticated } from "@/lib/supabase/server";
import Loading from "../loading";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ module: string }>;
  searchParams: Promise<{ open?: string | string[] }>;
}) {
  const { module } = await params;
  if (module === "reportes") redirect("/sistema/resultados");
  if (module === "docentes" || module === "configuracion")
    redirect("/sistema/examenes");
  if (module === "administracion") {
    const { db } = await authenticated();
    const { data } = await db.rpc("is_admin");
    if (!data) notFound();
  }
  if (
    ![
      "administracion",
      "preguntas",
      "alumnos",
      "examenes",
      "escaner",
      "resultados",
      "correccion",
    ].includes(module)
  )
    notFound();
  const { open } = await searchParams;
  return (
    <Suspense fallback={<Loading />}>
      <WorkspaceModule
        module={module}
        target={
          typeof open === "string" && open.length <= 200 ? open : undefined
        }
      />
    </Suspense>
  );
}
