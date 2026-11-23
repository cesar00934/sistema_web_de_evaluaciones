import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  env,
  pipeline,
  RawImage,
  type ImageToTextPipeline,
} from "@huggingface/transformers";
import sharp from "sharp";

const modelId = "Xenova/trocr-base-handwritten";
const revision = "e301d1c4c4d4ece88f164518eb7aee07062eaca2";
const defaultModelFetch = env.fetch;
env.fetch = (input, options) => {
  const url = new URL(input);
  const modelPath = `/${modelId}/resolve/${revision}/onnx/`;
  if (
    url.origin !== "https://huggingface.co" ||
    !url.pathname.startsWith(modelPath)
  )
    return defaultModelFetch(input, options);
  url.searchParams.set("download", "true");
  const timeout = AbortSignal.timeout(80_000);
  return defaultModelFetch(url, {
    ...options,
    signal: options?.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout,
  });
};
let reader: Promise<ImageToTextPipeline> | undefined;

function getReader() {
  if (!reader) {
    env.allowLocalModels = false;
    // Auxiliary model files must use the same pinned revision.
    env.remotePathTemplate = `{model}/resolve/${revision}/`;
    reader = pipeline("image-to-text", modelId, {
      revision,
      dtype: "q8",
      device: "cpu",
      cache_dir:
        process.env.HANDWRITING_MODEL_CACHE_DIR ||
        join(tmpdir(), "cramer-ocr-models"),
      session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
    }).catch((error) => {
      reader = undefined;
      throw error;
    });
  }
  return reader;
}

export async function decodeHandwritingLine(file: Blob) {
  const source = sharp(Buffer.from(await file.arrayBuffer()), {
    limitInputPixels: 1_000_000,
  });
  const metadata = await source.metadata();
  if (metadata.format !== "png" || (metadata.pages ?? 1) !== 1)
    throw Error("Recorte de imagen inválido.");
  const { data, info } = await source
    .flatten({ background: "#fff" })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return new RawImage(new Uint8Array(data), info.width, info.height, 3);
}

export async function readHandwritingLines(
  images: RawImage[],
  signal?: AbortSignal,
) {
  const model = await getReader();
  const text: string[] = [];
  for (const image of images) {
    signal?.throwIfAborted();
    const result = await model(image, { max_new_tokens: 96, num_beams: 3 });
    text.push(result[0]?.generated_text?.trim() ?? "");
  }
  return text;
}
