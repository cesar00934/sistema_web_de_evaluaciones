"use client";

import dynamic from "next/dynamic";

const modules = {
  alumnos: () => import("./records").then((m) => m.Records),
  examenes: () => import("./exam-editor").then((m) => m.ExamEditor),
  escaner: () => import("./scanner").then((m) => m.Scanner),
  resultados: () => import("./results").then((m) => m.Results),
  administracion: () => import("./admin-panel").then((m) => m.AdminPanel),
  preguntas: () => import("./question-bank").then((m) => m.QuestionBank),
};
export function preloadModule(slug: string) {
  const key = slug === "correccion" ? "resultados" : slug;
  if (Object.hasOwn(modules, key))
    void modules[key as keyof typeof modules]().catch(() => {});
}
const Records = dynamic(modules.alumnos);
const ExamEditor = dynamic(modules.examenes);
const Scanner = dynamic(modules.escaner);
const Results = dynamic(modules.resultados);
const AdminPanel = dynamic(modules.administracion);
const QuestionBank = dynamic(modules.preguntas);

export function WorkspaceModule({
  module,
  target,
}: {
  module: string;
  target?: string;
}) {
  switch (module) {
    case "administracion":
      return <AdminPanel />;
    case "preguntas":
      return <QuestionBank />;
    case "alumnos":
      return <Records module={module} />;
    case "examenes":
      return <ExamEditor key={target} target={target} />;
    case "escaner":
      return <Scanner />;
    case "resultados":
    case "correccion":
      return (
        <Results
          key={module + ":" + target}
          mode={module}
          target={module === "correccion" ? target : undefined}
        />
      );
    default:
      return null;
  }
}
