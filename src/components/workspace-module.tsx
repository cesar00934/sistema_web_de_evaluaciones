"use client";

import dynamic from "next/dynamic";

const Records = dynamic(() => import("./records").then((m) => m.Records));
const ExamEditor = dynamic(() =>
  import("./exam-editor").then((m) => m.ExamEditor),
);
const Scanner = dynamic(() => import("./scanner").then((m) => m.Scanner));
const Results = dynamic(() => import("./results").then((m) => m.Results));
const AdminPanel = dynamic(() =>
  import("./admin-panel").then((m) => m.AdminPanel),
);
const QuestionBank = dynamic(() =>
  import("./question-bank").then((m) => m.QuestionBank),
);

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
