import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: { position: "bottom-right" },
  turbopack: { root: process.cwd() },
  outputFileTracingRoot: process.cwd(),
  outputFileTracingIncludes: {
    "/api/pdf/*": ["./public/fonts/**/*", "./public/institutional/**/*"],
    "/api/reports": ["./public/fonts/**/*"],
    "/api/handwriting": [
      "./resources/ocr/spa.traineddata",
      "./node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js",
      "./node_modules/onnxruntime-node/package.json",
      "./node_modules/onnxruntime-node/dist/**/*.js",
      `./node_modules/onnxruntime-node/bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node`,
      `./node_modules/onnxruntime-node/bin/napi-v6/${process.platform}/${process.arch}/{libonnxruntime.so*,libonnxruntime*.dylib,onnxruntime.dll}`,
    ],
  },
  serverExternalPackages: ["tesseract.js-core", "@pdf-lib/fontkit", "@huggingface/transformers"],
  async headers() {
    return [
      {
        source: "/institutional/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=()" },
        ],
      },
    ];
  },
};
export default config;
