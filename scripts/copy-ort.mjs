// Serve ONNX Runtime's WebAssembly from our own origin, so the app never calls a CDN.
import { cpSync, mkdirSync, readdirSync } from "node:fs";

const from = "node_modules/onnxruntime-web/dist";
mkdirSync("public/ort", { recursive: true });
for (const f of readdirSync(from))
  if (/^ort-wasm-simd-threaded(\.asyncify)?\.(mjs|wasm)$/.test(f)) cpSync(`${from}/${f}`, `public/ort/${f}`);
for (const f of ["ort.webgpu.min.mjs", "ort.wasm.min.mjs"]) cpSync(`${from}/${f}`, `public/ort/${f}`);
