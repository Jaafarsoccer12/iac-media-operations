const maxPages = 100;
const maxBlocks = 200;
const maxBlockLength = 4000;

function textSize(item) {
  const height = Math.abs(item.transform?.[3] ?? item.height ?? 12);
  return Number.isFinite(height) && height > 0 ? height : 12;
}

function pushRun(runs, text, marks = {}) {
  if (!text) return;
  const previous = runs.at(-1);
  if (previous && Boolean(previous.bold) === Boolean(marks.bold) && Boolean(previous.italic) === Boolean(marks.italic)) previous.text += text;
  else runs.push({ text, ...(marks.bold ? { bold: true } : {}), ...(marks.italic ? { italic: true } : {}) });
}

function lineRows(page, pageIndex) {
  const rows = [];
  for (const item of page.items) {
    if (typeof item.str !== "string" || !item.str.trim()) continue;
    const size = textSize(item);
    const baseline = item.transform?.[5] ?? 0;
    const tolerance = Math.max(2, Math.min(5, size * 0.22));
    let row = rows.find((candidate) => Math.abs(candidate.y - baseline) <= tolerance);
    if (!row) {
      row = { y: baseline, items: [], pageIndex };
      rows.push(row);
    }
    row.items.push(item);
  }

  return rows.map((row) => {
    const items = row.items.sort((a, b) => (a.transform?.[4] ?? 0) - (b.transform?.[4] ?? 0));
    const runs = [];
    let text = "";
    let previousEnd = null;
    let fontSize = 0;
    let bold = false;
    for (const item of items) {
      const itemText = item.str;
      const size = textSize(item);
      const x = item.transform?.[4] ?? previousEnd ?? 0;
      const gap = previousEnd === null ? 0 : x - previousEnd;
      const separator = text && !text.endsWith(" ") && !itemText.startsWith(" ") && gap > Math.max(0.5, size * 0.12) ? " " : "";
      const styleName = `${item.fontName ?? ""} ${page.styles?.[item.fontName ?? ""]?.fontFamily ?? ""}`.toLowerCase();
      const marks = { bold: /bold|semibold|demi|black|heavy/.test(styleName), italic: /italic|oblique/.test(styleName) };
      pushRun(runs, separator, {});
      pushRun(runs, itemText, marks);
      text += separator + itemText;
      fontSize = Math.max(fontSize, size);
      bold ||= marks.bold;
      previousEnd = x + Math.max(0, item.width ?? 0);
    }
    return { text: text.trim(), runs, fontSize: fontSize || 12, bold, pageIndex, y: row.y };
  }).filter((line) => line.text);
}

function sectionDepth(text) {
  const match = text.trim().match(/^(\d+(?:\.\d+)*)(?:[.)])?\s+/);
  return match ? match[1].split(".").length : 0;
}

function blockKind(line, lineIndex, baselineSize) {
  const depth = sectionDepth(line.text);
  if (line.pageIndex === 0 && lineIndex === 0 && line.fontSize >= baselineSize * 1.35 && !depth) return "title";
  if (depth >= 2) return "subheading";
  if (depth === 1) return "heading";
  if (line.fontSize >= baselineSize * 1.45) return "heading";
  if ((line.fontSize >= baselineSize * 1.18 || line.bold) && line.text.length <= 110) return "subheading";
  return "body";
}

function fitRuns(runs, maxLength) {
  const result = [];
  let current = [];
  let count = 0;
  for (const run of runs) {
    let remaining = run.text;
    while (remaining) {
      const room = maxLength - count;
      const part = remaining.slice(0, room);
      pushRun(current, part, run);
      count += part.length;
      remaining = remaining.slice(part.length);
      if (count === maxLength) {
        result.push(current);
        current = [];
        count = 0;
      }
    }
  }
  if (current.length) result.push(current);
  return result;
}

export function pdfTextPagesToSopBlocks(pages) {
  const lines = pages.flatMap((page, pageIndex) => {
    const pageLines = lineRows(page, pageIndex);
    return pageLines.sort((a, b) => b.y - a.y);
  });
  if (!lines.length) throw new Error("No selectable text was found. Scanned PDFs without embedded text cannot be imported yet.");

  const sizes = lines.map((line) => line.fontSize).sort((a, b) => a - b);
  const baselineSize = sizes[Math.floor(sizes.length / 2)] || 12;
  const output = [];
  let body = null;
  let previousBodyLine = null;
  const flushBody = () => {
    if (!body) return;
    for (const runs of fitRuns(body.runs, maxBlockLength)) {
      const text = runs.map((run) => run.text).join("").trim();
      if (text) output.push({ kind: "body", text, fontSize: body.fontSize, runs });
    }
    body = null;
    previousBodyLine = null;
  };

  lines.forEach((line, index) => {
    const kind = blockKind(line, index, baselineSize);
    if (kind !== "body") {
      flushBody();
      const fontSize = Math.min(48, Math.max(10, Math.round(line.fontSize * (4 / 3))));
      output.push({ kind, text: line.text.slice(0, maxBlockLength), fontSize, runs: line.runs });
      return;
    }

    const gap = previousBodyLine && previousBodyLine.pageIndex === line.pageIndex ? previousBodyLine.y - line.y : Number.POSITIVE_INFINITY;
    if (body && gap <= Math.max(16, previousBodyLine.fontSize * 1.75)) {
      pushRun(body.runs, " ", {});
      for (const run of line.runs) pushRun(body.runs, run.text, run);
      body.fontSize = Math.max(body.fontSize, Math.min(48, Math.round(line.fontSize * (4 / 3))));
    } else {
      flushBody();
      body = { fontSize: Math.min(48, Math.max(10, Math.round(line.fontSize * (4 / 3)))), runs: line.runs.map((run) => ({ ...run })) };
    }
    previousBodyLine = line;
  });
  flushBody();
  if (output.length > maxBlocks) throw new Error(`This PDF has more than ${maxBlocks} sections. Split it into smaller SOPs before importing.`);
  return output;
}

export async function extractSopBlocksFromPdf(file, workerSrc) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  const data = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true });
  try {
    const pdf = await loadingTask.promise;
    if (pdf.numPages > maxPages) throw new Error(`Choose a PDF with ${maxPages} pages or fewer.`);
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push({ items: content.items.filter((item) => "str" in item), styles: content.styles });
    }
    return pdfTextPagesToSopBlocks(pages);
  } finally {
    await loadingTask.destroy();
  }
}
