import { test } from "node:test";
import assert from "node:assert/strict";
import { questionSchema } from "../src/lib/domain";
import {
  questionsForEvaluation,
  validateOwnedAssets,
  evaluationSchema,
} from "../src/lib/evaluation";
test("Local exam questions override bank without altering the source", () => {
  const bank = questionSchema.parse({
    id: "q",
    prompt: "Original",
    type: "multipleChoice",
    options: ["A", "B"],
    correctOptionIndex: 0,
  });
  const local = {
    ...bank,
    prompt: "Cambio solo para el examen",
    correctOptionIndex: 1,
  };
  const questions = questionsForEvaluation(
    { question_ids: ["q"], settings: { localQuestions: [local] } },
    [{ id: "q", payload: bank }],
  );
  assert.equal(questions[0].prompt, local.prompt);
  assert.equal(bank.prompt, "Original");
  assert.equal(questions[0].correctOptionIndex, 1);
});
test("Assets belong to the current user or to the explicit built-in collection", () => {
  validateOwnedAssets(
    {
      headerFirst: "builtin:1.jpg",
      localQuestions: [{ imagePath: "owner-a/file.png" }],
    },
    "owner-a",
  );
  assert.throws(() =>
    validateOwnedAssets(
      { institutional: { headerFollowing: "owner-b/header.png" } },
      "owner-a",
    ),
  );
  assert.throws(() =>
    validateOwnedAssets({ headerFirst: "builtin:../../private" }, "owner-a"),
  );
});
test("Bank save is explicit and evaluation payload validates question keys", () => {
  const q = questionSchema.parse({
    id: "q",
    prompt: "Pregunta",
    type: "multipleChoice",
    options: ["A", "B"],
    correctOptionIndex: 0,
  });
  const e = {
    id: "e",
    title: "Examen",
    area: "MATEMÁTICA",
    level: "PRIMARIA",
    grade: "2",
    section: "A",
    bimester: "II",
    unit: "2",
    scale_maximum: 20,
    settings: {
      localQuestions: [q],
      scoringMode: "manual",
      total: 40,
      columns: 2,
    },
  };
  assert.deepEqual(evaluationSchema.parse(e).bankIds, []);
  assert.equal(
    evaluationSchema.parse({ ...e, bankIds: ["q"] }).bankIds.length,
    1,
  );
  assert.throws(() => evaluationSchema.parse({ ...e, bankIds: ["other"] }));
  assert.throws(() =>
    evaluationSchema.parse({
      ...e,
      settings: { ...e.settings, localQuestions: [q, q] },
    }),
  );
});
test("Numeric alternatives are saved as text for selected and local-only questions", () => {
  const q = {
    id: "q",
    type: "multipleChoice",
    prompt: "¿Cuánto es 60 × 3?",
    options: [0, 180, -1.5, "001"],
    correctOptionIndex: 1,
    createdAt: "2026-11-01",
  };
  const exam = {
    id: "e",
    title: "Examen",
    area: "MATEMÁTICA",
    level: "PRIMARIA",
    grade: "2",
    section: "A",
    bimester: "II",
    unit: "2",
    scale_maximum: 20,
    bankIds: ["q"],
    settings: {
      localQuestions: [q, { ...q, id: "local" }],
      scoringMode: "manual",
      total: 40,
      columns: 2,
      institutional: { headerFirst: "builtin:1.jpg" },
    },
  };
  const saved = evaluationSchema.parse(exam);
  assert.deepEqual(saved.bankIds, ["q"]);
  assert.deepEqual(saved.settings.institutional, exam.settings.institutional);
  for (const question of saved.settings.localQuestions) {
    assert.deepEqual(question.options, ["0", "180", "-1.5", "001"]);
    assert.equal(question.correctOptionIndex, 1);
    assert.equal(question.createdAt, q.createdAt);
  }
  const legacy = questionsForEvaluation(
    { question_ids: [], settings: exam.settings },
    [],
  );
  assert.deepEqual(legacy.map((item) => item.id), ["q", "local"]);
  assert.deepEqual(legacy[0].options, saved.settings.localQuestions[0].options);
  const explicit = questionsForEvaluation(
    { question_ids: ["local"], settings: exam.settings },
    [],
  );
  assert.deepEqual(explicit.map((item) => item.id), ["local"]);
  assert.deepEqual(q.options, [0, 180, -1.5, "001"]);
  assert.throws(() =>
    evaluationSchema.parse({
      ...exam,
      settings: {
        ...exam.settings,
        localQuestions: [{ ...q, correctOptionIndex: 4 }],
      },
    }),
  );
  for (const invalid of [null, true, {}, [], Infinity, ""]) {
    assert.throws(() =>
      questionSchema.parse({ ...q, options: [invalid, 180] }),
    );
  }
});
