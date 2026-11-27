import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { geometry, sheetLayout, type Version } from "../src/lib/domain";
import type { Recognition } from "../src/lib/worker-client";

async function main() {
  await mkdir("artifacts/worker", { recursive: true });
  execFileSync("pdftoppm", [
    "-f",
    "1",
    "-l",
    "1",
    "-singlefile",
    "-r",
    "145",
    "-png",
    "artifacts/pdf/answers.pdf",
    "artifacts/worker/sheet",
  ]);
  await build({
    entryPoints: ["src/workers/scan.worker.ts"],
    bundle: true,
    platform: "browser",
    format: "iife",
    outfile: "artifacts/worker/scan.js",
  });
  const { version, exam } = JSON.parse(
    await readFile("artifacts/pdf/fixture.json", "utf8"),
  ) as { version: Version; exam: { id: string } };
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH ??
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.route("http://localhost/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/scan.js")
        return route.fulfill({
          path: "artifacts/worker/scan.js",
          contentType: "application/javascript",
        });
      if (path === "/sheet.png")
        return route.fulfill({
          path: "artifacts/worker/sheet.png",
          contentType: "image/png",
        });
      return route.fulfill({
        body: "<!doctype html>",
        contentType: "text/html",
      });
    });
    await page.goto("http://localhost/");
    for (const variant of [
      "upright",
      "double",
      "inverted",
      "landscape",
      "missing",
      "wrongPage",
      "wrongVersion",
    ] as const) {
      const result = await page.evaluate(
        async ({ input, variant, g }) => {
          const bitmap = await createImageBitmap(
            await (await fetch("/sheet.png")).blob(),
          );
          const canvas = document.createElement("canvas");
          const landscape = variant === "landscape";
          canvas.width = landscape ? bitmap.height : bitmap.width;
          canvas.height = landscape ? bitmap.width : bitmap.height;
          const c = canvas.getContext("2d")!;
          if (variant === "inverted") {
            c.translate(canvas.width, canvas.height);
            c.rotate(Math.PI);
          }
          if (landscape) {
            c.translate(canvas.width, 0);
            c.rotate(Math.PI / 2);
          }
          c.drawImage(bitmap, 0, 0);
          c.scale(bitmap.width / g.width, bitmap.height / g.height);
          bitmap.close();
          c.beginPath();
          c.arc(g.firstX + g.option, g.firstY, 5, 0, Math.PI * 2);
          c.fill();
          if (variant === "double") {
            c.beginPath();
            c.arc(g.firstX, g.firstY, 5, 0, Math.PI * 2);
            c.fill();
          }
          if (variant === "missing") {
            c.fillStyle = "white";
            c.fillRect(430, 60, 125, 120);
          }
          const blob = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(Error("JPEG"))),
              "image/jpeg",
              0.85,
            ),
          );
          const start = performance.now();
          const worker = new Worker("/scan.js");
          try {
            const response = await new Promise<Recognition>(
              (resolve, reject) => {
                const timer = setTimeout(() => reject(Error("Timeout")), 30000);
                worker.onerror = (e) => {
                  clearTimeout(timer);
                  reject(Error(e.message));
                };
                worker.onmessage = (e) => {
                  clearTimeout(timer);
                  resolve(e.data);
                };
                worker.postMessage({
                  ...input,
                  file: new File([blob], "test.jpg", { type: "image/jpeg" }),
                });
              },
            );
            return { ...response, ms: Math.round(performance.now() - start) };
          } finally {
            worker.terminate();
          }
        },
        {
          input: {
            pages: sheetLayout(version.questions),
            examId: exam.id,
            versionId: variant === "wrongVersion" ? "other" : version.id,
            pageNumber: variant === "wrongPage" ? 2 : 1,
          },
          variant,
          g: geometry,
        },
      );
      if (["missing", "wrongPage", "wrongVersion"].includes(variant)) {
        assert.equal(result.ok, false);
        assert.match(result.error ?? "", /QR/);
      } else {
        assert.equal(
          result.ok,
          true,
          result.error ?? "Falló el reconocimiento",
        );
        assert.equal(result.warning, "");
        assert.equal(
          result.answers[0].selected,
          variant === "double" ? null : 1,
        );
        assert.equal(
          result.answers[0].status,
          variant === "double" ? "multiple" : "answered",
        );
        assert.ok(result.answers.slice(1).every((a) => a.status === "blank"));
      }
      console.log(variant, result.ms, "ms");
    }
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
