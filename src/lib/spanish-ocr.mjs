import createCore from "tesseract.js-core/tesseract-core-lstm.wasm.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

let reader;
async function initialize() {
  const [core, language] = await Promise.all([
    createCore(),
    readFile(join(process.cwd(), "resources", "ocr", "spa.traineddata")),
  ]);
  core.FS.writeFile("spa.traineddata", language);
  core.FS.writeFile("/config", "tessedit_pageseg_mode 7");
  const api = new core.TessBaseAPI();
  if (api.Init(null, "spa", 1, "/config") !== 0) throw Error("OCR init");
  return { core, api };
}

// The route serializes access to the engine on each instance.
export async function readSpanishLine(png) {
  reader ??= initialize().catch(error => {
    reader = undefined;
    throw error;
  });
  const { core, api } = await reader;
  core.FS.writeFile("/input", png);
  try {
    if (api.SetImageFile(1, 0) !== 0) throw Error("OCR image");
    const text = api.GetUTF8Text().trim();
    return { text, confidence: api.MeanTextConf() };
  } finally {
    api.Clear();
    
    core.FS.unlink("/input");
  }
}
