import QRCode from "qrcode";
import sharp from "sharp";
import { reportSpreadsheet } from "../src/lib/report-spreadsheet";
import { chromium } from "@playwright/test";
import { PGlite } from "@electric-sql/pglite";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { evaluationSchema, validateOwnedAssets } from "../src/lib/evaluation";
import { generatePdf } from "../src/lib/pdf";
import {
  questionSchema,
  sheetLayout,
  type Exam,
  type Question,
  type Version,
} from "../src/lib/domain";
import { builtInAssets } from "../src/lib/editor-defaults";
const owner = "11111111-1111-4111-8111-111111111111";
async function main() {
  await mkdir("artifacts/ui", { recursive: true });
  await mkdir("artifacts/pdf", { recursive: true });
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text default '',raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;
  create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);alter table storage.objects enable row level security;create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;grant usage on schema storage to authenticated,anon;grant select,insert,update,delete on storage.objects to authenticated;`);
  for (const file of [
    "001_academic.sql",
    "002_storage.sql",
    "003_reports.sql",
    "004_legacy.sql",
    "005_selection.sql",
    "006_editor_and_roles.sql",
    "007_delete_result.sql",
    "008_archive_evaluation.sql",
    "009_remove_users_and_catalog.sql",
    "010_remove_versions.sql",
    "011_evaluation_save_order.sql",
    "014_dashboard.sql",
  ])
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  await db.query(
    "insert into auth.users(id,email) values($1,'docente@example.test')",
    [owner],
  );
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    owner,
  ]);
  const bundled = await build({
    entryPoints: ["scripts/fixtures/editor-harness.tsx"],
    bundle: true,
    platform: "browser",
    format: "iife",
    write: false,
    define: {
      "import.meta.url": "window.location.href",
      "process.env.NEXT_PUBLIC_SUPABASE_URL": "window.location.origin",
      "process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY":
        '"local-test-publishable"',
      "process.env.NODE_ENV": '"production"',
    },
  });
  const scanWorker = await build({
    entryPoints: ["src/workers/scan.worker.ts"],
    bundle: true,
    platform: "browser",
    format: "iife",
    write: false,
  });
  const tables = new Set([
    "exams",
    "questions",
    "settings",
    "teachers",
    "courses",
    "catalog_options",
    "design_assets",
    "versions",
    "students",
    "results",
    "scans",
    "manual_grades",
  ]);
  const images = new Map<string, Buffer>();
  let commits = 0;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, "http://localhost"),
        chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const body =
        chunks.length &&
        req.headers["content-type"]?.includes("application/json")
          ? JSON.parse(Buffer.concat(chunks).toString())
          : null;
      const json = (value: unknown, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (url.pathname === "/auth/v1/user") {
        json({
          id: owner,
          aud: "authenticated",
          email: "docente@example.test",
          app_metadata: { provider: "email" },
          user_metadata: {},
          created_at: "2026-11-05T00:00:00Z",
        });
        return;
      }
      if (
        url.pathname === "/src/workers/scan.worker.ts" ||
        url.pathname === "/workers/scan.worker.ts"
      ) {
        res.setHeader("Content-Type", "application/javascript");
        res.end(scanWorker.outputFiles[0].contents);
        return;
      }
      if (url.pathname === "/rest/v1/rpc/commit_scan") {
        commits++;
        const result = await db.query<{ result: unknown }>(
          "select commit_scan($1,$2,$3) as result",
          [
            JSON.stringify(body.p_scan),
            JSON.stringify(body.p_answers),
            body.p_resolution,
          ],
        );
        json(result.rows[0].result);
        return;
      }
      if (url.pathname === "/rest/v1/rpc/academic_dashboard") {
        const summary = await db.query<{ summary: unknown }>(
          "select academic_dashboard($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as summary",
          [body.p_area, body.p_bimester, body.p_grade, body.p_section,
            body.p_student, body.p_version, body.p_pending, body.p_from, body.p_until, body.p_threshold],
        );
        json(summary.rows[0].summary);
        return;
      }
      if (url.pathname === "/rest/v1/rpc/review_answer") {
        const result = await db.query<{ result: unknown }>(
          "select review_answer($1,$2,$3,$4,$5) as result",
          [
            body.p_version,
            body.p_student,
            body.p_question,
            body.p_score,
            JSON.stringify(body.p_rubric),
          ],
        );
        json(result.rows[0].result);
        return;
      }
      const evidence = `${owner}/review.png`;
      if (url.pathname === `/storage/v1/object/scans/${evidence}`) {
        assert.equal(req.method, "GET");
        res.setHeader("Content-Type", "image/png");
        res.end(images.get(evidence));
        return;
      }
      if (
        url.pathname.startsWith("/storage/v1/object/questions/") &&
        req.method === "POST"
      ) {
        const path = decodeURIComponent(
          url.pathname.slice("/storage/v1/object/questions/".length),
        );
        const data = await new Request("http://localhost/upload", {
          method: "POST",
          headers: { "Content-Type": req.headers["content-type"]! },
          body: new Uint8Array(Buffer.concat(chunks)),
        }).formData();
        const file = [...data.values()].find(
          (v) => typeof v !== "string",
        ) as File;
        assert.ok(file);
        assert.equal(file.type, "image/png");
        await db.query(
          "insert into storage.objects(bucket_id,name) values('questions',$1)",
          [path],
        );
        images.set(path, Buffer.from(await file.arrayBuffer()));
        json({ Key: `questions/${path}` });
        return;
      }
      if (url.pathname.startsWith("/storage/v1/object/questions/")) {
        assert.equal(req.method, "GET");
        const path = decodeURIComponent(
          url.pathname.slice("/storage/v1/object/questions/".length),
        );
        res.setHeader("Content-Type", "image/png");
        res.end(images.get(path));
        return;
      }
      if (["/", "/scanner", "/review", "/results"].includes(url.pathname)) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(
          '<html lang="es"><head><link rel="stylesheet" href="/globals.css"></head><body><div id="root"></div><script src="/harness.js"></script></body></html>',
        );
        return;
      }
      if (url.pathname === "/harness.js") {
        res.setHeader("Content-Type", "application/javascript");
        res.end(bundled.outputFiles[0].contents);
        return;
      }
      if (url.pathname === "/globals.css") {
        res.setHeader("Content-Type", "text/css");
        res.end(await readFile("src/app/globals.css"));
        return;
      }
      if (/^\/(institutional|fonts)\/[\w.-]+$/.test(url.pathname)) {
        res.setHeader(
          "Content-Type",
          url.pathname.endsWith(".png")
            ? "image/png"
            : url.pathname.endsWith(".jpg")
              ? "image/jpeg"
              : url.pathname.endsWith(".woff2")
                ? "font/woff2"
                : "font/ttf",
        );
        res.end(await readFile(`public${url.pathname}`));
        return;
      }
      if (url.pathname.startsWith("/rest/v1/")) {
        const table = url.pathname.split("/").pop()!;
        if (!tables.has(table)) {
          json({ error: "Unexpected test request" }, 404);
          return;
        }
        if (req.method === "POST" && table === "catalog_options") {
          await db.query(
            "insert into catalog_options(owner_id,kind,value) values($1,$2,$3) on conflict do nothing",
            [owner, body.kind, body.value],
          );
          res.writeHead(201);
          res.end();
          return;
        }
        assert.equal(req.method, "GET");
        const reviewJoins =
          table === "results"
            ? `, (select row_to_json(s) from students s where s.owner_id=t.owner_id and s.id=t.student_id) as students,
             (select to_jsonb(v) || jsonb_build_object('exams',row_to_json(e)) from versions v join exams e
              on e.owner_id=v.owner_id and e.id=v.exam_id where v.owner_id=t.owner_id and v.id=t.version_id) as versions`
            : table === "scans"
              ? `, (select coalesce(json_agg(a),'[]') from answers a where a.owner_id=t.owner_id and a.scan_id=t.id) as answers,
               (select row_to_json(a) from attachments a where a.owner_id=t.owner_id and a.scan_id=t.id) as attachments`
              : table === "versions"
                ? ", (select row_to_json(e) from exams e where e.owner_id=t.owner_id and e.id=t.exam_id) as exams"
                : "";
        let rows = (
          await db.query<Record<string, unknown>>(
            `select t.* ${reviewJoins} from public.${table} t where t.owner_id=$1`,
            [owner],
          )
        ).rows;
        for (const [k, v] of url.searchParams) {
          if (v.startsWith("eq."))
            rows = rows.filter((r) => String(r[k]) === v.slice(3));
          if (v.startsWith("gt."))
            rows = rows.filter((r) => Number(r[k]) > Number(v.slice(3)));
          if (v.startsWith("ilike."))
            rows = rows.filter((r) =>
              String(r[k])
                .toLowerCase()
                .includes(v.slice(6).replaceAll("%", "").toLowerCase()),
            );
        }
        if (url.searchParams.get("order")?.startsWith("saved_at.desc")) {
          const time = (value: unknown) =>
            value instanceof Date ? value.getTime() : Date.parse(String(value));
          rows.sort(
            (a, b) =>
              time(b.saved_at) - time(a.saved_at) ||
              String(a.id).localeCompare(String(b.id)),
          );
        }
        const count = rows.length,
          offset = Number(url.searchParams.get("offset") ?? 0),
          limit = Number(url.searchParams.get("limit") ?? 25);
        rows = rows.slice(offset, offset + limit);
        res.setHeader(
          "Content-Range",
          `${offset}-${Math.max(offset, offset + rows.length - 1)}/${count}`,
        );
        json(
          req.headers.accept?.includes("application/vnd.pgrst.object+json")
            ? rows[0]
            : rows,
        );
        return;
      }
      if (url.pathname === "/api/evaluations") {
        const parsed = evaluationSchema.parse(body);
        validateOwnedAssets(parsed.settings, owner);
        const result = await db.query<{ revision: number }>(
          "select save_evaluation($1,$2,$3) as revision",
          [JSON.stringify(parsed), parsed.bankIds, parsed.revision],
        );
        json({ id: parsed.id, revision: result.rows[0].revision });
        return;
      }
      if (url.pathname === "/api/pdf/preview") {
        const exam = evaluationSchema.parse(body),
          questions = exam.settings.localQuestions as Question[],
          pages = sheetLayout(questions);
        const version: Version = {
          id: "preview",
          exam_id: exam.id,
          label: "Vista previa",
          questions,
          items: pages.flatMap((p) => [...p.items, ...p.written]),
          page_count: pages.length,
        };
        const bytes = await generatePdf(
          { ...exam, question_ids: questions.map((q) => q.id) },
          version,
          String(exam.settings.institution),
          "original",
          async (asset) =>
            new Uint8Array(
              images.get(asset) ??
                (await readFile(
                  `public${builtInAssets.find((a) => a.id === asset)!.url}`,
                )),
            ),
        );
        await writeFile("artifacts/pdf/editor-preview.pdf", bytes);
        res.setHeader("Content-Type", "application/pdf");
        res.end(bytes);
        return;
      }
      json({ error: "Unexpected test route" }, 404);
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(error) }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number },
    base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  const errors: string[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base);
    assert.equal(
      await page.evaluate(async () => {
        const faces = await document.fonts.load('400 15px Inter');
        return faces.length > 0 && getComputedStyle(document.body).fontFamily.startsWith("Inter");
      }),
      true,
    );
    const excelBytes = await reportSpreadsheet(
      ["nombres", "apellidos", "nivel", "grado", "seccion", "codigo"],
      [["Ana", "P\u00e9rez", "PRIMARIA", 3, "A", "0012"]],
    );
    const excelImport = await page.evaluate(async (bytes) => {
      const file = new File([new Uint8Array(bytes)], "alumnos.xlsx");
      return (
        window as unknown as {
          __parseStudentFile: (file: File) => Promise<{
            students: { code: string; last_names: string }[];
            errors: string[];
          }>;
        }
      ).__parseStudentFile(file);
    }, Array.from(excelBytes));
    assert.deepEqual(excelImport.errors, []);
    assert.equal(excelImport.students[0].code, "0012");
    assert.equal(excelImport.students[0].last_names, "P\u00e9rez");

    await page
      .getByRole("button", { name: "+ Nueva evaluación", exact: true })
      .click();
    const editor = page.locator(".institutional-editor");
    await editor
      .getByLabel("Título de la evaluación")
      .fill("Evaluación de unidad de prueba");
    await editor.getByRole("button",{name:"Diseño del examen",exact:true}).click();
    for(const [label,id] of [["Encabezado de la primera página","builtin:1.jpg"],["Encabezado desde la segunda página","builtin:4.png"]]){
      const picker=editor.locator(".asset-selector").filter({hasText:label});
      await picker.getByRole("button",{name:"Cambiar imagen"}).click();
      await picker.locator("select").selectOption(id);
      await picker.getByRole("button",{name:"Listo"}).click();
    }
    await editor.getByRole("button",{name:"Calificación",exact:true}).click();
    await editor.getByLabel("Escala de la nota").waitFor();
    await editor.getByRole("button",{name:"Preguntas",exact:true}).click();
    await page
      .getByRole("button", { name: "+ Crear pregunta aquí", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Editor de pregunta" });
    await dialog
      .getByLabel("Enunciado", { exact: true })
      .fill("¿Cuánto es dos más dos?");
    await dialog.locator('input[name="topic"]').fill("Sumas guardadas");
    assert.ok(await page.evaluate(() => Object.keys(sessionStorage).some((key) => key.endsWith(":exam-question"))), "El editor debe registrar el borrador en la pestaña.");
    await page.reload();
    await dialog.getByLabel("Enunciado", { exact: true }).waitFor({ timeout: 5000 }).catch(async (error) => {
      throw new Error(`El borrador no reapareció. Errores: ${errors.join(", ")}. Pantalla: ${(await page.locator("body").innerText()).slice(0, 300)}`, { cause: error });
    });
    assert.equal(await dialog.getByLabel("Enunciado", { exact: true }).inputValue(), "¿Cuánto es dos más dos?");
    assert.equal(await dialog.locator('input[name="topic"]').inputValue(), "Sumas guardadas");
    await editor.getByRole("heading",{name:"Evaluación de unidad de prueba"}).waitFor();
    // PNG bytes with no MIME type used to be rejected before an understandable preview.
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "captura-sin-tipo.png",
      mimeType: "",
      buffer: await readFile("public/icon-192.png"),
    });
    await dialog.getByText("Imagen guardada:", { exact: false }).waitFor();
    assert.equal(
      await dialog
        .getByAltText("Vista previa de la imagen seleccionada")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
      192,
    );
    assert.equal(await dialog.getByRole("checkbox").last().isChecked(), false);
    await dialog
      .getByRole("button", { name: "Usar en esta evaluación", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Guardar evaluación", exact: true })
      .click();
    await page
      .getByText("Evaluación guardada.", { exact: false })
      .first()
      .waitFor();
    assert.equal((await db.query("select * from questions")).rows.length, 0);
    const saved = (
      await db.query<{ settings: { localQuestions: Question[] } }>(
        "select settings from exams",
      )
    ).rows[0];
    assert.equal(
      saved.settings.localQuestions[0].prompt,
      "¿Cuánto es dos más dos?",
    );
    assert.ok(
      saved.settings.localQuestions[0].imagePath?.startsWith(owner + "/"),
    );
    assert.equal(images.size, 1);
    assert.equal(
      await editor.locator(".exam-bank").evaluate((bank) => {
        const question = bank.parentElement?.querySelector(".exam-question");
        return question !== null && question !== undefined &&
          Boolean(bank.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING);
      }),
      true,
      "El banco debe quedar antes de las preguntas agregadas.",
    );
    await editor.getByLabel("Guardar también en mi banco").check();
    await editor
      .getByRole("button", { name: "Guardar evaluación", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".editor-toolbar button")
          ?.hasAttribute("disabled"),
    );
    assert.equal((await db.query("select * from questions")).rows.length, 1);
    assert.equal(
      (
        await db.query(
          "select * from catalog_options where kind='topic' and value='Sumas guardadas'",
        )
      ).rows.length,
      1,
    );
    await editor
      .getByRole("button", { name: "+ Crear pregunta aquí", exact: true })
      .click();
    await dialog.getByLabel("Alternativa 1", { exact: true }).fill("");
    await dialog.getByLabel("Tipo de pregunta").selectOption("trueFalse");
    await dialog
      .getByLabel("Enunciado", { exact: true })
      .fill("Indica verdadero o falso.");
    await dialog
      .getByLabel("Enunciado 1", { exact: true })
      .fill("Dos más dos es cinco.");
    assert.equal(
      await dialog
        .getByLabel("Respuesta correcta 1", { exact: true })
        .inputValue(),
      "",
    );
    await dialog
      .getByLabel("Respuesta correcta 1", { exact: true })
      .selectOption("F");
    await dialog
      .getByRole("button", { name: "+ Enunciado", exact: true })
      .click();
    await dialog
      .getByLabel("Enunciado 2", { exact: true })
      .fill("Dos más dos es cuatro.");
    await dialog
      .getByLabel("Respuesta correcta 2", { exact: true })
      .selectOption("V");
    await page.screenshot({
      path: "artifacts/ui/true-false-keys.png",
      fullPage: true,
    });
    await dialog
      .getByRole("button", { name: "Usar en esta evaluación", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Guardar evaluación", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".editor-toolbar button")
          ?.hasAttribute("disabled"),
    );
    const tf = (
      await db.query<{ settings: { localQuestions: Question[] } }>(
        "select settings from exams",
      )
    ).rows[0].settings.localQuestions[1];
    assert.deepEqual(tf.trueFalseAnswers, [false, true]);
    await editor
      .getByRole("button", { name: "+ Crear pregunta aquí", exact: true })
      .click();
    await dialog.getByLabel("Tipo de pregunta").selectOption("matching");
    await dialog
      .getByLabel("Enunciado", { exact: true })
      .fill("Relaciona cada país con su capital.");
    await dialog
      .getByLabel("Cantidad de elementos a relacionar")
      .selectOption("4");
    await dialog
      .getByLabel("Relación correcta 1", { exact: true })
      .selectOption("3");
    await dialog
      .getByLabel("Cantidad de elementos a relacionar")
      .selectOption("3");
    assert.equal(
      await dialog
        .getByLabel("Relación correcta 1", { exact: true })
        .inputValue(),
      "",
    );
    for (const [i, text] of ["Perú", "Francia", "Japón"].entries())
      await dialog
        .getByLabel(`Columna A, elemento ${i + 1}`, { exact: true })
        .fill(text);
    for (const [i, text] of ["Tokio", "Lima", "París"].entries())
      await dialog
        .getByLabel(`Columna B, elemento ${String.fromCharCode(97 + i)}`, {
          exact: true,
        })
        .fill(text);
    for (const [i, key] of [1, 2, 0].entries())
      await dialog
        .getByLabel(`Relación correcta ${i + 1}`, { exact: true })
        .selectOption(String(key));
    await dialog.screenshot({ path: "artifacts/ui/matching-desktop.png" });
    await dialog
      .getByRole("button", { name: "Usar en esta evaluación", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Guardar evaluación", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".editor-toolbar button")
          ?.hasAttribute("disabled"),
    );
    const match = (
      await db.query<{ settings: { localQuestions: Question[] } }>(
        "select settings from exams",
      )
    ).rows[0].settings.localQuestions[2];
    assert.deepEqual(match.leftColumn, ["Perú", "Francia", "Japón"]);
    assert.deepEqual(match.rightColumn, ["Tokio", "Lima", "París"]);
    assert.deepEqual(match.matchingAnswers, [1, 2, 0]);
    await editor
      .getByRole("button", { name: "Vista previa PDF", exact: true })
      .click();
    await editor.locator("iframe").waitFor();
    await editor.getByRole("button",{name:"Datos académicos",exact:true}).click();
    await page.screenshot({
      path: "artifacts/ui/editor-desktop.png",
      fullPage: true,
    });
    await page.reload();
    await page.getByLabel("Título de la evaluación").waitFor();
    assert.equal(
      await page.getByLabel("Título de la evaluación").inputValue(),
      "Evaluación de unidad de prueba",
    );
    await editor.getByRole("button",{name:"Preguntas",exact:true}).click();
    assert.equal(await page.locator(".exam-question").count(), 3);
    assert.ok(
      (await page
        .locator('datalist option[value="Sumas guardadas"]')
        .count()) === 0,
    ); // Topics appear in the question composer.
    await page
      .locator(".exam-question")
      .first()
      .getByRole("button", { name: "Editar", exact: true })
      .click();
    await dialog.getByAltText("Adjunto académico").waitFor();
    assert.equal(
      await page.locator('input[name="topic"]').inputValue(),
      "Sumas guardadas",
    );
    assert.equal(
      await page.locator('datalist option[value="Sumas guardadas"]').count(),
      1,
    );
    await page
      .getByRole("dialog", { name: "Editor de pregunta" })
      .getByRole("button", { name: "Cerrar", exact: true })
      .click();
    await page
      .locator(".exam-question")
      .nth(1)
      .getByRole("button", { name: "Editar", exact: true })
      .click();
    assert.equal(
      await dialog
        .getByLabel("Respuesta correcta 1", { exact: true })
        .inputValue(),
      "F",
    );
    assert.equal(
      await dialog
        .getByLabel("Respuesta correcta 2", { exact: true })
        .inputValue(),
      "V",
    );
    await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .locator(".exam-question")
      .nth(2)
      .getByRole("button", { name: "Editar", exact: true })
      .click();
    for (const [i, key] of [1, 2, 0].entries())
      assert.equal(
        await dialog
          .getByLabel(`Relación correcta ${i + 1}`, { exact: true })
          .inputValue(),
        String(key),
      );
    assert.equal(
      await dialog.evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    await dialog.screenshot({ path: "artifacts/ui/matching-mobile.png" });
    await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
    await page
      .locator(".exam-question")
      .nth(1)
      .getByRole("button", { name: "Editar", exact: true })
      .click();
    const saveBox = await dialog
      .getByRole("button", { name: "Usar en esta evaluación", exact: true })
      .boundingBox();
    assert.ok(
      saveBox && saveBox.y >= 0 && saveBox.y + saveBox.height <= 844,
      "Question action stays in the viewport",
    );
    assert.equal(
      await dialog.evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    await dialog.screenshot({ path: "artifacts/ui/true-false-mobile.png" });
    await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
    assert.equal(
      await page
        .locator("body")
        .evaluate((b) => b.scrollWidth > window.innerWidth),
      false,
    );
    await page.screenshot({
      path: "artifacts/ui/editor-mobile.png",
      fullPage: true,
    });
    const examRow = (await db.query<Exam>("select * from exams limit 1"))
      .rows[0];
    const scanPages = sheetLayout(examRow.settings.localQuestions as Question[]);
    // A QR alone cannot be scanned as an OMR sheet. Use the actual PDF and grid.
    async function answerSheet(versionId: string) {
      const { rows } = await db.query<Version>(
        "select * from versions where id=$1",
        [versionId],
      );
      const input = await generatePdf(
        examRow,
        rows[0],
        "COLEGIO CRAMER",
        "answers",
      );
      return execFileSync(
        "pdftoppm",
        ["-singlefile", "-r", "145", "-png", "-"],
        { input, windowsHide: true },
      );
    }
    await db.query(
      "insert into students(id,code,first_names,last_names,grade,section) values('scanner-student','scanner-code','Ana','Pérez','1','A')",
    );
    await db.query(
      "insert into versions(id,exam_id,label,questions,items,page_count,scale_maximum,automatic_revision) values('scanner-version',$1,'Prueba de escáner',$2,$3,$4,20,(select revision from exams where id=$1 and owner_id=auth.uid()))",
      [
        examRow.id,
        JSON.stringify(examRow.settings.localQuestions),
        JSON.stringify(scanPages.flatMap((p) => [...p.items, ...p.written])),
        scanPages.length,
      ],
    );
    let versionPosts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url() === `${base}/api/versions`) versionPosts++;
    });
    await editor.getByRole("button",{name:"Volver a evaluaciones"}).click();
    await page.getByRole("button", { name: "Ver PDF", exact: true }).first().click();
    await page.getByRole("link", { name: "Descargar examen y OMR", exact: true }).waitFor();
    assert.equal(versionPosts, 0, "Abrir una versión vigente no debe crear otra.");
    let workerStarts = 0;
    let evidenceWrites = 0;
    page.on("worker", () => workerStarts++);
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (
        request.method() !== "GET" &&
        (pathname.startsWith("/storage/v1/object/scans/") ||
          pathname === "/rest/v1/attachments")
      ) evidenceWrites++;
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}/scanner`);
    const upload = page.getByLabel("Cargar imágenes", { exact: true }),
      scanButton = page.getByRole("button", {
        name: "Escanear y guardar",
        exact: true,
      });
    await scanButton.waitFor();
    await upload.setInputFiles({
      name: "hoja-antes-de-elegir-alumno.png",
      mimeType: "image/png",
      buffer: await readFile("public/icon-192.png"),
    });
    await page
      .getByAltText("Vista previa: hoja-antes-de-elegir-alumno.png", {
        exact: true,
      })
      .waitFor();
    assert.equal(workerStarts, 0);
    assert.equal(commits, 0);
    const studentLookup = page.getByLabel("Buscar alumno por nombre o apellido");
    const nameQuery = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === "/rest/v1/students" && url.searchParams
        .getAll("or").includes('(first_names.ilike."%Ana%",last_names.ilike."%Ana%")');
    });
    await studentLookup.fill("Ana");
    await nameQuery;
    await page.getByRole("button", { name: /Pérez, Ana/ }).waitFor();
    await studentLookup.fill("Ana Pér");
    await page.getByRole("button", { name: /Pérez, Ana/ }).click();
    await page
      .getByRole("alert")
      .filter({ hasText: "No se encontró un QR válido" })
      .waitFor();
    assert.equal(await scanButton.isDisabled(), true);
    await page
      .getByRole("button", {
        name: "Quitar hoja-antes-de-elegir-alumno.png",
        exact: true,
      })
      .click();
    assert.equal(await page.locator(".scan-thumbnails article").count(), 0);
    await upload.setInputFiles({
      name: "hoja-preparada.png",
      mimeType: "image/png",
      buffer: await answerSheet("scanner-version"),
    });
    await page
      .getByAltText("Vista previa: hoja-preparada.png", { exact: true })
      .waitFor();
    await scanButton.waitFor({ state: "visible" });
    await page.waitForFunction(
      () =>
        !document.querySelector<HTMLButtonElement>(".scan-submit button")
          ?.disabled,
    );
    assert.equal(await scanButton.isEnabled(), true);
    assert.equal(commits, 0);
    assert.equal(workerStarts, 0);
    await page.screenshot({
      path: "artifacts/ui/scanner-ready.png",
      fullPage: true,
    });
    await scanButton.click();
    await page
      .getByText("Corrección guardada · Sin imagen", { exact: true })
      .waitFor();
    assert.equal(workerStarts, 1);
    assert.equal(commits, 1);
    assert.equal(evidenceWrites, 0);
    assert.equal((await db.query("select id from attachments")).rows.length, 0);
    assert.equal(
      (
        await db.query(
          "select * from results where student_id='scanner-student'",
        )
      ).rows.length,
      1,
    );
    assert.equal(await page.locator(".scan-thumbnails article").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page
        .locator("body")
        .evaluate((b) => b.scrollWidth > window.innerWidth),
      false,
    );
    await page.screenshot({
      path: "artifacts/ui/scanner-mobile.png",
      fullPage: true,
    });
    // Real QR pixels: no manual version selection, two versions in one batch.
    await page.goto(`${base}/scanner`);
    const qrFiles = [];
    for (const [id, label] of [
      ["auto-a", "Version automatica A"],
      ["auto-b", "Version automatica B"],
    ]) {
      await db.query(
        "insert into versions(id,exam_id,label,questions,items,page_count,scale_maximum) values($1,$2,$3,$4,$5,$6,20)",
        [
          id,
          examRow.id,
          label,
          JSON.stringify(examRow.settings.localQuestions),
          JSON.stringify(scanPages.flatMap((p) => [...p.items, ...p.written])),
          scanPages.length,
        ],
      );
      let buffer = await answerSheet(id);
      if (id === "auto-b")
        buffer = await sharp(buffer).rotate(90).png().toBuffer();
      qrFiles.push({ name: `${id}.png`, mimeType: "image/png", buffer });
    }
    await upload.setInputFiles(qrFiles);
    await page
      .getByText("QR: Version automatica A · Página 1", { exact: true })
      .waitFor();
    await page
      .getByText("QR: Version automatica B · Página 1", { exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("combobox", { name: "Versión del examen", exact: true })
        .count(),
      0,
    );
    assert.equal(await scanButton.isDisabled(), true);
    await page.getByLabel("Buscar alumno por nombre o apellido").fill("Pér");
    await page.getByRole("button", { name: /Pérez, Ana/ }).click();
    await page.waitForFunction(
      () =>
        !document.querySelector<HTMLButtonElement>(".scan-submit button")
          ?.disabled,
    );
    await upload.setInputFiles({
      name: "qr-no-autorizado.png",
      mimeType: "image/png",
      buffer: await QRCode.toBuffer(`CE1|otro-examen|auto-a|1`, {
        width: 400,
        margin: 4,
      }),
    });
    await page
      .getByRole("alert")
      .filter({ hasText: "no está disponible en tu cuenta" })
      .waitFor();
    assert.equal(await scanButton.isDisabled(), true);
    await page
      .getByRole("button", { name: "Quitar qr-no-autorizado.png", exact: true })
      .click();
    // A readable QR with an invalid page blocks the batch.
    await upload.setInputFiles({
      name: "pagina-invalida.png",
      mimeType: "image/png",
      buffer: await QRCode.toBuffer(`CE1|${examRow.id}|auto-a|999`, {
        width: 400,
        margin: 4,
      }),
    });
    await page
      .getByRole("alert")
      .filter({ hasText: "El QR indica una página" })
      .waitFor();
    assert.equal(await scanButton.isDisabled(), true);
    await page
      .getByRole("button", { name: "Quitar pagina-invalida.png", exact: true })
      .click();
    await page.screenshot({
      path: "artifacts/ui/scanner-auto-qr.png",
      fullPage: true,
    });
    assert.equal(workerStarts, 1);
    assert.equal(commits, 1);
    await scanButton.click();
    await page.waitForFunction(
      () => document.querySelectorAll(".scan-thumbnails article").length === 0,
    );
    assert.equal(workerStarts, 3);
    assert.equal(commits, 3);
    const autoScans = (
      await db.query<{ version_id: string; page_number: number }>(
        "select version_id,page_number from scans where version_id in ('auto-a','auto-b') order by version_id",
      )
    ).rows;
    assert.deepEqual(
      autoScans.map((r) => [r.version_id, r.page_number]),
      [
        ["auto-a", 1],
        ["auto-b", 1],
      ],
    );
    const reviewQuestions = [
      questionSchema.parse({
        id: "review-vf",
        type: "trueFalse",
        prompt: "Marca verdadero o falso",
        trueFalseStatements: ["El agua cambia de estado"],
        trueFalseAnswers: [true],
        score: 2,
      }),
      questionSchema.parse({
        id: "review-written",
        type: "openResponse",
        prompt: "Explica tu respuesta",
        referenceAnswer: "Cambio de estado por calor",
        score: 2,
      }),
      questionSchema.parse({
        id: "review-match",
        type: "matching",
        prompt: "Relaciona",
        leftColumn: ["Hielo"],
        rightColumn: ["Sólido", "Gas"],
        matchingAnswers: [0],
        score: 1,
      }),
    ];
    const reviewPages = sheetLayout(reviewQuestions);
    await db.query(
      "insert into versions(id,exam_id,label,questions,items,page_count,scale_maximum) values('review-version',$1,'Versión de revisión',$2,$3,2,20)",
      [
        examRow.id,
        JSON.stringify(reviewQuestions),
        JSON.stringify(reviewPages.flatMap((p) => [...p.items, ...p.written])),
      ],
    );
    const transcript = JSON.stringify({
      format: "cramer-written-v1",
      answers: [
        {
          questionId: "review-written",
          label: "2",
          text: "Se derrite",
          engine: "Fixture",
        },
      ],
    });
    for (const layout of reviewPages) {
      await db.query("select commit_scan($1,$2,'reject')", [
        JSON.stringify({
          id: `review-${layout.pageNumber}`,
          version_id: "review-version",
          student_id: "scanner-student",
          page_number: layout.pageNumber,
          image_hash: String(layout.pageNumber).repeat(64),
          transcript: layout.written.length ? transcript : "",
        }),
        JSON.stringify(
          [...layout.items, ...layout.written].map((item) => ({
            questionId: item.questionId,
            selected: item.type === "openResponse" ? null : 1,
            status: item.type === "openResponse" ? "manualReview" : "answered",
            confidence: 1,
          })),
        ),
      ]);
    }
    const markers = [
      [32, 32],
      [550.28, 32],
      [550.28, 796.89],
      [32, 796.89],
    ]
      .map(([x, y]) => `<rect x="${x}" y="${y}" width="13" height="13"/>`)
      .join("");
    const rules = [250, 269, 288, 307]
      .map((y) => `<path d="M65 ${y}H530" stroke="#999" stroke-width="0.5"/>`)
      .join("");
    const evidence = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1414" viewBox="0 0 595.28 841.89"><rect width="100%" height="100%" fill="white"/>${markers}${rules}<path d="M90 261q4-12 8 0t8 0t8 0t8 0" fill="none" stroke="black" stroke-width="2"/></svg>`,
      ),
    )
      .png()
      .toBuffer();
    const evidencePath = `${owner}/review.png`;
    images.set(evidencePath, evidence);
    await db.query(
      "insert into attachments(id,scan_id,path,bytes,mime) values('review-evidence','review-2',$1,$2,'image/png')",
      [evidencePath, evidence.length],
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}/results`);
    const analytics = page.locator(".bi-dashboard");
    for (const name of [
      "Evolución académica",
      "Aprobación",
      "Distribución de calificaciones",
      "Rendimiento por área",
    ]) {
      await analytics.getByRole("heading", { name, exact: true }).waitFor();
    }
    await page.getByRole("table").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await analytics.evaluate((panel) =>
      panel.scrollWidth <= Math.ceil(panel.getBoundingClientRect().width)));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}/review`);
    await page.getByLabel("Buscar alumno", { exact: true }).fill("Ana");
    const filteredResults = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/rest/v1/results" &&
        url.searchParams.get("student_id") === "eq.scanner-student";
    });
    await page.getByRole("list", { name: "Alumnos encontrados" })
      .getByRole("button", { name: /Pérez, Ana/ }).click();
    assert.equal((await filteredResults).ok(), true);
    assert.equal(await page.getByLabel("Buscar alumno", { exact: true }).inputValue(), "Pérez, Ana");
    await page.getByRole("button", { name: "Quitar filtro de alumno" }).waitFor();
    await page.getByRole("button", { name: "Limpiar filtros", exact: true }).click();
    const reviewResult = (await db.query<{ id: string }>(
      "select id from results where version_id = 'review-version'",
    )).rows[0];
    const reviewRow = page.locator(`tr[data-result-id="${reviewResult.id}"]`);
    await page.getByRole("columnheader", { name: "Grado y sección" }).waitFor();
    assert.doesNotMatch(await reviewRow.innerText(), /Versión de revisión/);
    const openReview = () =>
      reviewRow.getByRole("button", { name: "Revisar", exact: true }).click();
    await openReview();
    const writing = page.getByRole("article", {
      name: "Revisar pregunta 2",
      exact: true,
    });
    const vf = page.getByRole("article", {
      name: "Revisar pregunta 1.1",
      exact: true,
    });
    await vf.waitFor();
    assert.deepEqual(
      await vf.locator(".answer-comparison strong").allTextContents(),
      ["Falso", "Verdadero", "0 / 2"],
    );
    const matchReview = page.getByRole("article", {
      name: "Revisar pregunta 3.1",
      exact: true,
    });
    assert.deepEqual(
      await matchReview.locator(".answer-comparison strong").allTextContents(),
      ["B) Gas", "A) Sólido", "0 / 1"],
    );
    await writing.getByRole("button", { name: "Ver detalle" }).click();
    await writing.getByText("Se derrite", { exact: true }).waitFor();
    assert.equal(await page.locator(".correction-panel img").count(), 0);
    await page.getByRole("button", { name: /^Pendientes/ }).click();
    await writing.waitFor();
    assert.equal(await vf.count(), 0);
    await page.getByRole("button", { name: /^Todas/ }).click();
    await vf.getByRole("button", { name: "Corregir", exact: true }).click();
    const select = vf.getByRole("combobox");
    const score = vf.getByRole("spinbutton");
    await select.selectOption("0");
    assert.equal(await score.inputValue(), "2");
    await select.selectOption("blank");
    assert.equal(await score.inputValue(), "0");
    await select.selectOption("0");
    await score.fill("1.5");
    await vf.getByText("Observación", { exact: true }).click();
    await vf
      .getByLabel("Motivo u observación")
      .fill("Marca comprobada en la hoja");
    await vf
      .getByRole("button", { name: "Guardar corrección" })
      .click();
    await vf.getByRole("button", { name: "Ver detalle" }).click();
    await vf.getByText("Puntaje docente 1.5 / 2").waitFor();
    await page.getByText("Nota 6.00 · 1 pendiente", { exact: true }).waitFor();
    assert.equal(
      (
        await db.query<{ selected: number }>(
          "select selected from answers where scan_id='review-1' and question_id='review-vf#0'",
        )
      ).rows[0].selected,
      1,
    );
    await page.screenshot({
      path: "artifacts/ui/review-desktop.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await vf.waitFor();
    await vf.getByRole("button", { name: "Ver detalle" }).click();
    await vf
      .getByText("Marca comprobada en la hoja", { exact: false })
      .waitFor();
    assert.equal(
      await page
        .locator("body")
        .evaluate((b) => b.scrollWidth > window.innerWidth),
      false,
    );
    await page.screenshot({
      path: "artifacts/ui/review-mobile.png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "Siguiente pendiente" }).click();
    await writing
      .getByLabel("Transcripción revisada")
      .fill("Se derrite con el calor");
    await writing.getByRole("button", { name: "Puntaje completo" }).click();
    await writing
      .getByRole("button", { name: "Guardar corrección" })
      .click();
    await page.getByText("Nota 14.00 · Confirmada", { exact: true }).waitFor();
    await page.getByRole("button", { name: /^Revisadas/ }).click();
    await writing.getByRole("button", { name: "Ver detalle" }).click();
    await writing
      .getByText("Se derrite con el calor", { exact: true })
      .filter({ visible: true })
      .waitFor();
    assert.equal(
      (
        await db.query<{ transcript: string }>(
          "select transcript from scans where id='review-2'",
        )
      ).rows[0].transcript,
      transcript,
    );
    await page.goto(`${base}/results`);
    await analytics.locator(".recharts-surface").first().waitFor();
    await analytics.screenshot({ path: "artifacts/ui/resultados-analisis.png" });
    await db.query(
      `insert into exams(id,title)
       select 'saved-page-' || n, 'Evaluación de prueba ' || n
       from generate_series(1, 11) n`,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(base);
    const savedExams = page.locator("section").filter({
      has: page.getByRole("heading", { name: /^Mis evaluaciones/ }),
    });
    await savedExams.getByRole("button", { name: "Siguiente", exact: true }).click();
    await savedExams.getByText("Página 2", { exact: false }).waitFor();
    const firstSavedRow = savedExams.locator("tbody tr").first();
    await firstSavedRow.getByRole("button", { name: "Editar", exact: true }).click();
    await page.getByLabel("Título de la evaluación").fill("Última evaluación guardada");
    const [saveResponse] = await Promise.all([
      page.waitForResponse((response) => response.url() === `${base}/api/evaluations`),
      page.getByRole("button", { name: "Guardar evaluación", exact: true }).click(),
    ]);
    assert.equal(saveResponse.ok(), true, await saveResponse.text());
    await page.getByRole("status").filter({ hasText: "Evaluación guardada." }).waitFor();
    await page.getByRole("button",{name:"Volver a evaluaciones"}).click();
    await firstSavedRow.getByText("Última evaluación guardada", { exact: true }).waitFor();
    await savedExams.getByText("Página 1", { exact: false }).waitFor();
    assert.equal(await savedExams.getByPlaceholder("Buscar evaluación…").inputValue(), "");
    const numericQuestions = [60, 61].map((n) => ({
      id: `numeric-${n}`,
      type: "multipleChoice",
      prompt: `¿Cuánto es ${n} × 3?`,
      options: [n * 3, n * 2, n * 4, n + 3],
      correctOptionIndex: 0,
      score: 1,
    }));
    await db.query(
      "insert into exams(id,title,settings) values('numeric','Matemática recreativa',$1)",
      [JSON.stringify({ localQuestions: numericQuestions })],
    );
    await page.reload();
    const numericRow = savedExams.getByRole("row", { name: /Matemática recreativa/ });
    await numericRow.getByRole("cell", { name: "2", exact: true }).waitFor();
    await numericRow
      .getByRole("button", { name: "Editar", exact: true })
      .click();
    await editor.locator('input[name="level"]').fill("SECUNDARIA");
    await editor.getByRole("button", { name: "Preguntas", exact: true }).click();
    await editor
      .getByRole("button", { name: "Editar", exact: true })
      .first()
      .click();
    assert.equal(
      await dialog.getByLabel("Alternativa 1", { exact: true }).inputValue(),
      "180",
    );
    await dialog.getByLabel("Dificultad").selectOption("hard");
    await dialog
      .getByRole("button", { name: "Usar en esta evaluación", exact: true })
      .click();
    await editor.getByLabel("Guardar también en mi banco").first().check();
    const [numericSave] = await Promise.all([
      page.waitForResponse(
        (response) => response.url() === `${base}/api/evaluations`,
      ),
      editor.getByRole("button", { name: "Guardar evaluación" }).click(),
    ]);
    assert.equal(numericSave.ok(), true, await numericSave.text());
    const bankRows = await db.query(
      "select id, difficulty, payload->'options' as options from questions where id like 'numeric-%'",
    );
    assert.deepEqual(bankRows.rows, [
      {
        id: "numeric-60",
        difficulty: "hard",
        options: ["180", "120", "240", "63"],
      },
    ]);
    const stored = await db.query<{
      level: string;
      settings: { localQuestions: Question[] };
    }>("select level, settings from exams where id='numeric'");
    assert.equal(stored.rows[0].level, "SECUNDARIA");
    assert.equal(stored.rows[0].settings.localQuestions[0].difficulty, "hard");
    assert.deepEqual(
      stored.rows[0].settings.localQuestions.map((q) => q.options),
      numericQuestions.map((q) => q.options.map(String)),
    );
    await editor
      .getByRole("button", { name: "Vista previa PDF", exact: true })
      .click();
    await editor.locator("iframe").waitFor();
    assert.deepEqual(errors, []);
    const checks = [
      "QR real: versión/página automáticas, imagen girada, lote con dos versiones y página inválida bloqueada; ningún guardado antes del botón",
      "Pregunta interna guardada sin banco",
      "Imagen sin MIME: carga, miniatura, almacenamiento privado, recarga y PDF",
      "Claves F/V elegidas explícitamente, guardadas y recuperadas",
      "Relacionar: campos A/B y claves por letra, cambio de cantidad, guardado y recuperación, escritorio/móvil",
      "Banco opcional explícito",
      "Edición de nivel y dificultad con alternativas numéricas y guardado selectivo en el banco",
      "Catálogos y evaluación sobreviven recarga",
      "Encabezados y vista previa PDF real",
      "Editor escritorio/móvil sin errores JS ni desbordamiento",
      "La última evaluación guardada encabeza la primera página aunque se edite desde otra página con una búsqueda activa",
      "Escáner: miniatura antes de asignar alumno, quitar archivo y ningún reconocimiento/guardado hasta pulsar el botón",
      "Escanear y guardar: Worker real y commit_scan SQL real, resultado del alumno y cola vacía tras guardar",
      "Corrección sin imágenes: filtros, navegación, claves VF/relación, transcripción y recálculo SQL tras recargar",
    ];
    await writeFile(
      "artifacts/ui/editor-smoke.json",
      JSON.stringify(
        {
          checks,
          scope:
            "Componentes reales y SQL real mediante PGlite; transporte Auth/REST local de prueba. No valida correo, autenticación ni Storage de un Supabase alojado.",
        },
        null,
        2,
      ),
    );
    console.log(checks.join("\n"));
  } finally {
    await browser.close();
    server.close();
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
