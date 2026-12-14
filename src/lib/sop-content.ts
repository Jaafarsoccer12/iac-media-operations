import type { SopContentBlock, SopTableCell, SopTextRun } from "@/lib/types";

const sopKinds = new Set(["title", "heading", "subheading", "body"]);
const alignments = new Set(["left", "center", "right", "justify"]);
const listTypes = new Set(["bullet", "numbered", "checklist"]);
const safeColor = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;

function normalizeRuns(value: unknown): SopTextRun[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const runs = value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const run = entry as Record<string, unknown>;
    if (typeof run.text !== "string") return [];
    return [{
      text: run.text,
      ...(run.bold === true ? { bold: true } : {}),
      ...(run.italic === true ? { italic: true } : {}),
      ...(run.underline === true ? { underline: true } : {}),
      ...(safeColor(run.color) ? { color: safeColor(run.color) } : {}),
      ...(safeColor(run.highlight) ? { highlight: safeColor(run.highlight) } : {}),
      ...(typeof run.fontSize === "number" && Number.isFinite(run.fontSize) ? { fontSize: Math.max(10, Math.min(48, Math.round(run.fontSize))) } : {}),
    }];
  });
  return runs.length ? runs : undefined;
}

function normalizeCell(value: unknown): SopTableCell | null {
  if (!value || typeof value !== "object") return null;
  const cell = value as Record<string, unknown>;
  if (typeof cell.text !== "string") return null;
  const runs = normalizeRuns(cell.runs);
  return { text: cell.text, ...(runs ? { runs } : {}) };
}

export function normalizeSopContentBlock(value: unknown): SopContentBlock | null {
  if (!value || typeof value !== "object") return null;
  const block = value as Record<string, unknown>;
  if (sopKinds.has(String(block.kind)) && typeof block.text === "string") {
    const kind = block.kind as "title" | "heading" | "subheading" | "body";
    const fontSize = typeof block.fontSize === "number" && Number.isFinite(block.fontSize) ? Math.max(10, Math.min(48, Math.round(block.fontSize))) : 16;
    const alignment = alignments.has(String(block.alignment)) ? block.alignment as "left" | "center" | "right" | "justify" : undefined;
    const listType = listTypes.has(String(block.listType)) ? block.listType as "bullet" | "numbered" | "checklist" : undefined;
    const runs = normalizeRuns(block.runs);
    return {
      kind, text: block.text, fontSize,
      ...(runs ? { runs } : {}),
      ...(alignment ? { alignment } : {}),
      ...(typeof block.indent === "number" && Number.isFinite(block.indent) ? { indent: Math.max(0, Math.min(8, Math.round(block.indent))) } : {}),
      ...(listType ? { listType, listLevel: typeof block.listLevel === "number" ? Math.max(0, Math.min(5, Math.round(block.listLevel))) : 0 } : {}),
    };
  }
  if (block.kind === "image" && typeof block.path === "string" && block.path.length <= 500) return { kind: "image", path: block.path, alt: typeof block.alt === "string" ? block.alt.slice(0, 240) : "" };
  if (block.kind === "divider") return { kind: "divider" };
  if (block.kind === "table" && Array.isArray(block.rows)) {
    const rows = block.rows.slice(0, 50).flatMap((value) => {
      if (!value || typeof value !== "object") return [];
      const row = value as Record<string, unknown>;
      if (!Array.isArray(row.cells)) return [];
      const cells = row.cells.slice(0, 12).map(normalizeCell).filter((cell): cell is SopTableCell => cell !== null);
      return cells.length ? [{ cells, ...(row.header === true ? { header: true } : {}) }] : [];
    });
    return rows.length ? { kind: "table", rows } : null;
  }
  return null;
}

export function sopBlockPlainText(block: SopContentBlock): string {
  if ("text" in block) return block.text;
  if (block.kind === "table") return block.rows.map((row) => row.cells.map((cell) => cell.text).join(" | ")).join("\n");
  return "";
}
