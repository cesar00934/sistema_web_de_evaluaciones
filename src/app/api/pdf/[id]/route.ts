import { NextRequest, NextResponse } from "next/server";
import { authenticated } from "@/lib/supabase/server";
import { generatePdf, type PdfMode } from "@/lib/pdf";
import { pdfAssetLoader } from "@/lib/pdf-assets";
import { pdfResponse } from "@/lib/pdf-response";
import { createHash } from "node:crypto";
import { cachedPdf } from "@/lib/pdf-cache";
import { builtInAssets } from "@/lib/editor-defaults";
import type { Exam, Question } from "@/lib/domain";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const start = performance.now();
    const { db, user } = await authenticated(),
      { id } = await params,
      owner = request.nextUrl.searchParams.get("owner") || user.id,
      mode = (request.nextUrl.searchParams.get("mode") ??
        "original") as PdfMode;
    if (!["original", "sheet", "answers", "keys"].includes(mode))
      throw Error("Formato inválido");
    const { data: v, error } = await db
      .from("versions")
      .select(
        "owner_id,id,exam_id,label,questions,items,page_count,exam_snapshot",
      )
      .eq("owner_id", owner)
      .eq("id", id)
      .single();
    if (error) throw error;
    let exam: Exam;
    if (v.exam_snapshot) exam = v.exam_snapshot as Exam;
    else {
      const { data, error } = await db
        .from("exams")
        .select(
          "owner_id,id,title,area,level,grade,section,bimester,unit,scale_maximum,question_ids,settings,teacher_id",
        )
        .eq("owner_id", owner)
        .eq("id", v.exam_id)
        .single();
      if (error) throw error;
      exam = data;
    }
    const [settingsResult, teacherResult] = await Promise.all([
      exam.settings.institutional == null || exam.settings.institution == null
        ? db
            .from("settings")
            .select("institution,preferences")
            .eq("owner_id", owner)
            .maybeSingle()
        : null,
      exam.teacher_id &&
      (exam.settings.teacherName == null ||
        (!v.exam_snapshot && !exam.settings.teacherName))
        ? db
            .from("teachers")
            .select("name")
            .eq("owner_id", owner)
            .eq("id", exam.teacher_id)
            .maybeSingle()
        : null,
    ]);
    const settings = settingsResult?.data;
    if (teacherResult)
      exam.settings = {
        ...exam.settings,
        teacherName: teacherResult.data?.name ?? "",
      };
    exam.settings = {
      ...exam.settings,
      institutional: exam.settings.institutional ?? settings?.preferences ?? {},
    };
    const institution = String(
      exam.settings.institution ?? settings?.institution ?? "COLEGIO CRAMER",
    );
    const render = () =>
      generatePdf(exam, v, institution, mode, pdfAssetLoader(db));
    const decoration = exam.settings.institutional as Record<string, unknown>;
    const assets = [
      decoration.headerFirst || decoration.logoLeft,
      decoration.headerFollowing || decoration.logoRight,
      decoration.centralImage,
      decoration.watermark,
      ...v.questions.map((question: Question) => question.imagePath),
    ];
    // Private images must be read with the current user's storage permissions.
    const reusable =
      mode === "answers" ||
      assets.every(
        (asset) => !asset || builtInAssets.some((b) => b.id === asset),
      );
    const renderStart = performance.now();
    const bytes = reusable
      ? await cachedPdf(
          createHash("sha256")
            .update(
              JSON.stringify([
                user.id,
                owner,
                mode,
                institution,
                exam,
                v.id,
                v.questions,
              ]),
            )
            .digest("hex"),
          render,
        )
      : await render();
    const response = pdfResponse(
      bytes,
      mode === "sheet"
        ? "evaluacion-cramer-con-omr.pdf"
        : "evaluacion-cramer.pdf",
    );
    response.headers.set(
      "Server-Timing",
      `access_and_data;dur=${Math.round(renderStart - start)}, pdf;dur=${Math.round(performance.now() - renderStart)}`,
    );
    return response;
  } catch (e) {
    return NextResponse.json(
      {
        error:
          typeof e === "object" && e && "message" in e
            ? String(e.message)
            : "Error de PDF",
      },
      { status: 400 },
    );
  }
}
