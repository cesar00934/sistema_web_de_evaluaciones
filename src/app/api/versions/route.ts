import { NextRequest, NextResponse } from "next/server";
import { authenticated } from "@/lib/supabase/server";
import { sheetLayout, questionScore, type Question } from "@/lib/domain";
import { z } from "zod";
import { questionsForEvaluation } from "@/lib/evaluation";
import { institutionalDefaults } from "@/lib/editor-defaults";
import { createHash } from "node:crypto";
export async function POST(request: NextRequest) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== request.nextUrl.origin
    )
      throw Error("Origen no autorizado");
    const { db, user } = await authenticated();
    const input = z
      .object({
        examId: z.string().min(1),
        automatic: z.boolean().default(false),
      })
      .parse(await request.json());
    const { data: exam, error } = await db
      .from("exams")
      .select(
        "owner_id,id,title,area,level,grade,section,bimester,unit,teacher_id,question_ids,scale_maximum,settings,revision",
      )
      .eq("owner_id", user.id)
      .eq("id", input.examId)
      .is("archived_at", null)
      .single();
    if (error) throw error;
    const activeVersions = () =>
      db
        .from("versions")
        .select("id")
        .eq("owner_id", user.id)
        .eq("exam_id", exam.id)
        .is("archived_at", null);
    if (input.automatic) {
      const previousId = createHash("sha256")
        .update(JSON.stringify([user.id, exam.id, exam.revision]))
        .digest("hex")
        .slice(0, 32);
      const { data: existing, error: lookupError } = await activeVersions()
        .or(`automatic_revision.eq.${exam.revision},id.eq.${previousId}`)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (existing) return NextResponse.json(existing);
    }
    if (exam.question_ids.length > 250 || !exam.question_ids.length)
      throw Error("Selecciona entre 1 y 250 preguntas");
    const localIds = new Set(
      ((exam.settings.localQuestions ?? []) as Question[]).map(
        (question) => question.id,
      ),
    );
    const missingIds = (exam.question_ids as string[]).filter(
      (id) => !localIds.has(id),
    );
    const savedTeacher = String(exam.settings.teacherName ?? "");
    const [preferencesResult, teacherResult, bankResult] = await Promise.all([
      exam.settings.institution == null || exam.settings.institutional == null
        ? db
            .from("settings")
            .select("institution,preferences")
            .eq("owner_id", user.id)
            .maybeSingle()
        : null,
      !savedTeacher && exam.teacher_id
        ? db
            .from("teachers")
            .select("name")
            .eq("owner_id", user.id)
            .eq("id", exam.teacher_id)
            .maybeSingle()
        : null,
      missingIds.length
        ? db
            .from("questions")
            .select("id,payload")
            .eq("owner_id", user.id)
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
      .select("id")
      .single();
    if (ve?.code === "23505" && input.automatic) {
      const { data: existing, error: lookupError } = await activeVersions()
        .eq("automatic_revision", exam.revision)
        .single();
      if (lookupError) throw lookupError;
      return NextResponse.json(existing);
    }
    if (ve) throw ve;
    return NextResponse.json(data);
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
