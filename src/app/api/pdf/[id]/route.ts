import { NextRequest, NextResponse } from "next/server";
import { authenticated } from "@/lib/supabase/server";
import { generatePdf, type PdfMode } from "@/lib/pdf";
import { pdfAssetLoader } from "@/lib/pdf-assets";
import { pdfResponse } from "@/lib/pdf-response";
import type { Exam } from "@/lib/domain";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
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
    const bytes = await generatePdf(
      exam,
      v,
      String(
        exam.settings.institution ?? settings?.institution ?? "COLEGIO CRAMER",
      ),
      mode,
      pdfAssetLoader(db),
    );
    return pdfResponse(
      bytes,
      mode === "sheet"
        ? "evaluacion-cramer-con-omr.pdf"
        : "evaluacion-cramer.pdf",
    );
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
