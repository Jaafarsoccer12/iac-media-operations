import type { SopContentBlock } from "./types";

export type SopPdfTextItem = {
  str: string;
  transform?: number[];
  width?: number;
  height?: number;
  fontName?: string;
};

export type SopPdfPageText = {
  items: SopPdfTextItem[];
  styles?: Record<string, { fontFamily?: string }>;
};

export function pdfTextPagesToSopBlocks(pages: SopPdfPageText[]): SopContentBlock[];
export function extractSopBlocksFromPdf(file: File | Uint8Array, workerSrc?: string): Promise<SopContentBlock[]>;
