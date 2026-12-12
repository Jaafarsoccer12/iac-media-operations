import assert from "node:assert/strict";
import test from "node:test";

const { extractSopBlocksFromPdf, pdfTextPagesToSopBlocks } = await import("../src/lib/sop-pdf-import.mjs");

function item(text, size, y, fontName = "Helvetica") {
  return { str: text, transform: [size, 0, 0, size, 72, y], width: text.length * size * 0.5, height: size, fontName };
}

function makeSimplePdf() {
  const stream = [
    "BT",
    "/F1 22 Tf",
    "1 0 0 1 72 720 Tm",
    "(Audio SOP) Tj",
    "/F1 18 Tf",
    "1 0 0 1 72 680 Tm",
    "(1 Audio) Tj",
    "/F1 14 Tf",
    "1 0 0 1 72 650 Tm",
    "(1.1 Mixer) Tj",
    "/F1 12 Tf",
    "1 0 0 1 72 620 Tm",
    "(Check the levels.) Tj",
    "1 0 0 1 72 606 Tm",
    "(Then test the signal.) Tj",
    "ET",
  ].join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream\nendobj`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(document));
    document += `${object}\n`;
  }
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  document += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Uint8Array(Buffer.from(document, "binary"));
}

test("PDF text extraction builds a title, numbered outline, and flowing body paragraphs", () => {
  const blocks = pdfTextPagesToSopBlocks([
    { items: [item("Audio SOP", 22, 720), item("1 Audio", 18, 680), item("1.1 Mixer", 14, 650), item("Check the levels.", 12, 620), item("Then test the signal.", 12, 606)] },
  ]);

  assert.deepEqual(blocks.map(({ kind, text }) => [kind, text]), [
    ["title", "Audio SOP"],
    ["heading", "1 Audio"],
    ["subheading", "1.1 Mixer"],
    ["body", "Check the levels. Then test the signal."],
  ]);
});

test("PDF.js parses a real PDF byte stream without uploading it", async () => {
  const blocks = await extractSopBlocksFromPdf(makeSimplePdf());
  assert.ok(blocks.some((block) => block.kind === "title" && block.text === "Audio SOP"));
  assert.ok(blocks.some((block) => block.kind === "subheading" && block.text === "1.1 Mixer"));
  assert.ok(blocks.some((block) => block.kind === "body" && block.text.includes("Check the levels.")));
});
