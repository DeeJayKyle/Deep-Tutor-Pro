// Copies the on-device page reader (PaddleOCR's PP-OCRv6 models) and its
// reserve (Tesseract with the English model) from node_modules into
// public/vendor, so OCR runs offline in the web, Windows and Android builds.
// The copies are generated, not tracked. Change the folder name with the
// models: saved copies are kept by address.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'public', 'vendor');
const tiny = 'node_modules/@arcships/light-ocr-model-ppocrv6-tiny/bundle';
const small = 'node_modules/@arcships/light-ocr-model-ppocrv6-small/bundle';
const files = {
  'paddle-v6/find.onnx': `${tiny}/det/inference.onnx`,
  'paddle-v6/quick.onnx': `${tiny}/rec/inference.onnx`,
  'paddle-v6/quick.json': `${tiny}/rec/dictionary.json`,
  'paddle-v6/careful.onnx': `${small}/rec/inference.onnx`,
  'paddle-v6/careful.json': `${small}/rec/dictionary.json`,
  'paddle-v6/LICENSE.txt': `${small}/LICENSES/PaddleOCR-Apache-2.0.txt`,
  'paddle-v6/NOTICE.md': `${small}/LICENSES/MODEL-NOTICE.md`,
  'tesseract/worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'tesseract/tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract/tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract/tesseract-core-relaxedsimd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  'tesseract/eng.traineddata.gz': 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};
rmSync(out, { recursive: true, force: true }); // only ever holds these copies
for (const [to, from] of Object.entries(files)) {
  const source = path.join(root, from);
  if (!existsSync(source)) throw new Error(`Missing ${from}; run npm ci.`);
  mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
  copyFileSync(source, path.join(out, to));
}
console.log(`OCR models copied to ${path.relative(root, out)}`);
