import { NextRequest, NextResponse } from "next/server";
import { authenticated, serverClient } from "@/lib/supabase/server";
import { sheetLayout, questionScore, type Question } from "@/lib/domain";
import { z } from "zod";
import { evaluationQuestionIds, questionsForEvaluation } from "@/lib/evaluation";
import { institutionalDefaults } from "@/lib/editor-defaults";
import { createHash } from "node:crypto";
export async function POST(request: NextRequest) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== request.nextUrl.origin
    )
      throw Error("Origen no autorizado");
    const start = performance.now();
    const input = z
      .object({
        ownerId: z.string().uuid().optional(),
        examId: z.string().min(1),
        automatic: z.boolean().default(false),
        revision: z.number().int().nonnegative().optional(),
      })
      .parse(await request.json());
    const db = await serverClient();
    const access = authenticated(db);
    // The hint only scopes RLS-protected reads. Verify ownership before using any result.
    const owner = input.ownerId ?? (await access).user.id;
    const columns = "id,exam_id,label,page_count,automatic_revision";
    const activeVersions = () =>
      db
        .from("versions")
        .select(columns)
        .eq("owner_id", owner)
        .eq("exam_id", input.examId)
        .is("archived_at", null);
    function findVersion(revision: number) {
      const previousId = createHash("sha256")
        .update(JSON.stringify([owner, input.examId, revision]))
        .digest("hex")
        .slice(0, 32);
      return activeVersions()
        .or(`automatic_revision.eq.${revision},id.eq.${previousId}`)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
    }
    const examQuery = db
      .from("exams")
      .select(
        "owner_id,id,title,area,level,grade,section,bimester,unit,teacher_id,question_ids,scale_maximum,settings,revision",
      )
      .eq("owner_id", owner)
      .eq("id", input.examId)
      .is("archived_at", null)
      .single();
    const [{ user }, { data: storedExam, error }, candidate] = await Promise.all([
      access,
      examQuery,
      input.automatic && input.revision !== undefined
        ? findVersion(input.revision)
        : null,
    ]);
    if (user.id !== owner) throw Error("Acceso no autorizado");
    const loadedAt = performance.now();
    if (error) throw error;
    const exam = {
      ...storedExam,
      question_ids: evaluationQuestionIds(storedExam),
    };
    const revision = exam.revision;
    function respond(version: { id: string }, created: boolean) {
      return NextResponse.json(
        {
          id: version.id,
          created,
          version: { ...version, exams: { revision } },
        },
        {
          headers: {
            "Server-Timing": `access_and_read;dur=${Math.round(loadedAt - start)}, version;dur=${Math.round(performance.now() - loadedAt)}`,
          },
        },
      );
    }
    if (input.automatic) {
      const { data: existing, error: lookupError } =
        candidate && input.revision === revision
          ? candidate
          : await findVersion(revision);
      if (lookupError) throw lookupError;
      if (existing) return respond(existing, false);
    }
    if (exam.question_ids.length > 250 || !exam.question_ids.length)
      throw Error("Selecciona entre 1 y 250 preguntas");
    const localIds = new Set(
      ((exam.settings.localQuestions ?? []) as Question[]).map(
        (question) => question.id,
      ),
    );
    const missingIds = exam.question_ids.filter((id) => !localIds.has(id));
    const savedTeacher = String(exam.settings.teacherName ?? "");
    const [preferencesResult, teacherResult, bankResult] = await Promise.all([
      exam.settings.institution == null || exam.settings.institutional == null
        ? db
            .from("settings")
            .select("institution,preferences")
            .eq("owner_id", owner)
            .maybeSingle()
        : null,
      !savedTeacher && exam.teacher_id
        ? db
            .from("teachers")
            .select("name")
            .eq("owner_id", owner)
            .eq("id", exam.teacher_id)
            .maybeSingle()
        : null,
      missingIds.length
        ? db
            .from("questions")
            .select("id,payload")
            .eq("owner_id", owner)
            .in("id", missingIds)
        : null,
    ]);
    if (bankResult?.error) throw bankResult.error;
    const preferences = preferencesResult?.data;
    const snapshotSettings = {
      ...exam.settings,
      localQuestions: undefined,
      teacherName: savedTeacher || teacherResult?.data?.name || "",
      institution:
        exam.settings.institution ??
        preferences?.institution ??
        "COLEGIO CRAMER",
      institutional: {
        ...institutionalDefaults,
        ...(exam.settings.institutional ?? preferences?.preferences ?? {}),
      },
    };
    const questions = questionsForEvaluation(exam, bankResult?.data ?? []).map(
      (q) => {
        const settings = exam.settings;
        return {
          ...q,
          score: questionScore(
            settings.scoringMode ?? "manual",
            q.score,
            exam.question_ids.length,
            settings.total ?? 40,
          ),
        };
      },
    );
    if (
      questions.reduce((n: number, q: { score: number }) => n + q.score, 0) <= 0
    )
      throw Error("El puntaje total debe ser positivo");
    const pages = sheetLayout(questions);
    const { data, error: ve } = await db
      .from("versions")
      .insert({
        owner_id: user.id,
        id: crypto.randomUUID(),
        automatic_revision: input.automatic ? exam.revision : null,
        exam_id: exam.id,
        questions,
        items: pages.flatMap((p) => [...p.items, ...p.written]),
        page_count: pages.length,
        scale_maximum: exam.scale_maximum,
        exam_snapshot: {
          ...exam,
          settings: snapshotSettings,
        },
      })
      .select(columns)
      .single();
    if (ve?.code === "23505" && input.automatic) {
      const { data: existing, error: lookupError } = await activeVersions()
        .eq("automatic_revision", exam.revision)
        .single();
      if (lookupError) throw lookupError;
      return respond(existing, false);
    }
    if (ve) throw ve;
    return respond(data!, true);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : typeof error === "object" && error && "message" in error
              ? String(error.message)
              : "No se pudo crear la versión",
      },
      { status: 400 },
    );
  }
}
