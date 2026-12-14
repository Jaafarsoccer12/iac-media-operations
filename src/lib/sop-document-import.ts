import type { SopContentBlock, SopTextRun } from "@/lib/types";

type ImportTextBlock = Extract<SopContentBlock, { kind: "title" | "heading" | "subheading" | "body" }>;
type ImportSegment = { kind: "text"; runs: SopTextRun[] } | { kind: "image"; dataUrl: string; alt: string };
type Marks = Pick<SopTextRun, "bold" | "italic" | "underline" | "color" | "highlight" | "fontSize">;
type BlockFormatting = Pick<ImportTextBlock, "alignment" | "indent" | "listType" | "listLevel">;

const blockDefaults = { title: 32, heading: 24, subheading: 19, body: 16 } as const;
const maxTextLength = 4000;

function pushRun(runs: SopTextRun[], text: string, marks: Marks) {
  if (!text) return;
  const previous = runs.at(-1);
  if (previous && Boolean(previous.bold) === Boolean(marks.bold) && Boolean(previous.italic) === Boolean(marks.italic) && Boolean(previous.underline) === Boolean(marks.underline) && previous.color === marks.color && previous.highlight === marks.highlight && previous.fontSize === marks.fontSize) previous.text += text;
  else runs.push({ text, ...(marks.bold ? { bold: true } : {}), ...(marks.italic ? { italic: true } : {}), ...(marks.underline ? { underline: true } : {}), ...(marks.color ? { color: marks.color } : {}), ...(marks.highlight ? { highlight: marks.highlight } : {}), ...(marks.fontSize ? { fontSize: marks.fontSize } : {}) });
}

function importColor(value: string) {
  const hex = value.trim().match(/^#[0-9a-f]{6}$/i)?.[0];
  if (hex) return hex.toLowerCase();
  const rgb = value.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (!rgb) return undefined;
  return `#${rgb.slice(1, 4).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0")).join("")}`;
}

function readInline(node: Node, marks: Marks, segments: ImportSegment[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    const previous = segments.at(-1);
    if (previous?.kind === "text") pushRun(previous.runs, node.textContent ?? "", marks);
    else {
      const runs: SopTextRun[] = [];
      pushRun(runs, node.textContent ?? "", marks);
      if (runs.length) segments.push({ kind: "text", runs });
    }
    return;
  }
  if (!(node instanceof HTMLElement)) return;
  if (node.tagName === "IMG") {
    const image = node as HTMLImageElement;
    if (/^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(image.src)) segments.push({ kind: "image", dataUrl: image.src, alt: image.alt || "Procedure image" });
    return;
  }
  if (node.tagName === "BR") {
    const previous = segments.at(-1);
    if (previous?.kind === "text") pushRun(previous.runs, "\n", marks);
    else segments.push({ kind: "text", runs: [{ text: "\n" }] });
    return;
  }
  const nextMarks: Marks = {
    bold: marks.bold || ["B", "STRONG"].includes(node.tagName),
    italic: marks.italic || ["I", "EM"].includes(node.tagName),
    underline: marks.underline || node.tagName === "U" || node.style.textDecoration.includes("underline"),
    color: importColor(node.style.color || node.getAttribute("color") || "") ?? marks.color,
    highlight: importColor(node.style.backgroundColor || "") ?? marks.highlight,
    fontSize: Number.isFinite(Number.parseFloat(node.style.fontSize)) ? Math.min(48, Math.max(10, Math.round(Number.parseFloat(node.style.fontSize)))) : marks.fontSize,
  };
  for (const child of Array.from(node.childNodes)) readInline(child, nextMarks, segments);
}

function normalizeSegments(segments: ImportSegment[], kind: ImportTextBlock["kind"], output: SopContentBlock[], formatting: BlockFormatting = {}) {
  const firstText = segments.find((segment): segment is Extract<ImportSegment, { kind: "text" }> => segment.kind === "text");
  const lastText = [...segments].reverse().find((segment): segment is Extract<ImportSegment, { kind: "text" }> => segment.kind === "text");
  if (firstText?.runs[0]) firstText.runs[0].text = firstText.runs[0].text.trimStart();
  if (lastText?.runs.at(-1)) lastText.runs.at(-1)!.text = lastText.runs.at(-1)!.text.trimEnd();
  for (const segment of segments) {
    if (segment.kind === "image") {
      output.push({ kind: "image", dataUrl: segment.dataUrl, alt: segment.alt });
      continue;
    }
    const runs = segment.runs.filter((run) => run.text.length > 0);
    const text = runs.map((run) => run.text).join("");
    if (!text.trim()) continue;
    let remainingRuns = runs;
    while (remainingRuns.length) {
      const take: SopTextRun[] = [];
      let count = 0;
      while (remainingRuns.length && count < maxTextLength) {
        const run = remainingRuns[0];
        const room = maxTextLength - count;
        const part = run.text.slice(0, room);
        take.push({ ...run, text: part });
        count += part.length;
        if (part.length === run.text.length) remainingRuns = remainingRuns.slice(1);
        else remainingRuns = [{ ...run, text: run.text.slice(room) }, ...remainingRuns.slice(1)];
      }
      const chunkText = take.map((run) => run.text).join("");
      if (chunkText.trim()) output.push({ kind, text: chunkText, fontSize: blockDefaults[kind], runs: take, ...formatting });
    }
  }
}

export function sopHtmlToEditableBlocks(html: string): SopContentBlock[] {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const output: SopContentBlock[] = [];

  const addElement = (element: Element, listDepth = 0) => {
    const tag = element.tagName.toUpperCase();
    if (tag === "UL" || tag === "OL") {
      const ordered = tag === "OL";
      for (const item of Array.from(element.children).filter((child) => child.tagName === "LI")) {
        const itemSegments: ImportSegment[] = [];
        for (const child of Array.from(item.childNodes)) if (!(child instanceof HTMLElement && ["UL", "OL"].includes(child.tagName))) readInline(child, {}, itemSegments);
        normalizeSegments(itemSegments, "body", output, { listType: element.getAttribute("data-iac-list-type") === "checklist" ? "checklist" : ordered ? "numbered" : "bullet", listLevel: listDepth });
        for (const nested of Array.from(item.children).filter((child) => ["UL", "OL"].includes(child.tagName))) addElement(nested, listDepth + 1);
      }
      return;
    }
    if (tag === "TABLE") {
      const rows = Array.from(element.querySelectorAll("tr")).map((row) => {
        const header = Array.from(row.children).some((cell) => cell.tagName === "TH");
        const cells = Array.from(row.children).filter((cell) => ["TD", "TH"].includes(cell.tagName)).slice(0, 12).map((cell) => {
          const segments: ImportSegment[] = [];
          for (const child of Array.from(cell.childNodes)) readInline(child, {}, segments);
          const runs = segments.flatMap((segment) => segment.kind === "text" ? segment.runs : []);
          return { text: runs.map((run) => run.text).join(""), ...(runs.length ? { runs } : {}) };
        });
        return cells.length ? { cells, ...(header ? { header: true } : {}) } : null;
      }).filter((row): row is NonNullable<typeof row> => row !== null).slice(0, 50);
      if (rows.length) output.push({ kind: "table", rows });
      return;
    }
    if (tag === "HR") { output.push({ kind: "divider" }); return; }
    if (tag === "DIV" && Array.from(element.children).some((child) => ["P", "H1", "H2", "H3", "UL", "OL", "TABLE", "DIV"].includes(child.tagName))) {
      for (const child of Array.from(element.children)) addElement(child, listDepth);
      return;
    }
    const kind: ImportTextBlock["kind"] = element.classList.contains("doc-title") ? "title" : element.classList.contains("doc-subtitle") ? "subheading" : ["H1", "H2", "H3"].includes(tag) ? (tag === "H1" ? "heading" : "subheading") : "body";
    const segments: ImportSegment[] = [];
    if (tag === "IMG") readInline(element, {}, segments);
    else for (const child of Array.from(element.childNodes)) readInline(child, {}, segments);
    const alignmentValue = (element as HTMLElement).style?.textAlign || element.getAttribute("align") || "left";
    const alignment = ["left", "center", "right", "justify"].includes(alignmentValue) && alignmentValue !== "left" ? alignmentValue as BlockFormatting["alignment"] : undefined;
    const marginLeft = Number.parseFloat((element as HTMLElement).style?.marginLeft ?? "");
    const indent = Number.isFinite(marginLeft) ? Math.max(0, Math.min(8, Math.round(marginLeft / 24))) : undefined;
    normalizeSegments(segments, kind, output, { ...(alignment ? { alignment } : {}), ...(indent ? { indent } : {}) });
  };

  for (const child of Array.from(parsed.body.childNodes)) {
    if (child instanceof HTMLElement) addElement(child);
    else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) normalizeSegments([{ kind: "text", runs: [{ text: child.textContent.trim() }] }], "body", output);
  }
  if (!output.some((block) => ("text" in block && block.text.trim()) || (block.kind === "table" && block.rows.some((row) => row.cells.some((cell) => cell.text.trim()))))) throw new Error("No readable text was found in that Word document.");
  return output;
}
