import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const workerSource = join(projectRoot, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.min.mjs");
const workerTarget = join(projectRoot, "public", "pdf.worker.min.mjs");

if (!existsSync(workerSource)) throw new Error("pdfjs-dist is missing. Run npm install before building the SOP PDF importer.");
mkdirSync(dirname(workerTarget), { recursive: true });
copyFileSync(workerSource, workerTarget);
