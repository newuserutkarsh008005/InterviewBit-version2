/*
 * Resume text. A PDF is read here and discarded: only the extracted text is ever kept, and only for the length of one voice interview.
 * Nothing in this file logs the text.
 */
import { extractText, getDocumentProxy } from "unpdf";

export class ResumeError extends Error {
  constructor(readonly code: "NOT_A_PDF" | "PDF_TOO_LARGE" | "PDF_UNREADABLE" | "PDF_NO_TEXT", message: string) { super(message); }
}

const MAX_PAGES = 10;

/** Plain, single-spaced text with control characters removed, cut to `limit` characters. */
export function cleanText(text: string, limit: number): string {
  return text
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, limit);
}

export async function resumeTextFromPdf(bytes: Buffer, limit: number, maxBytes: number): Promise<{ text: string; pages: number; truncated: boolean }> {
  if (bytes.length > maxBytes) throw new ResumeError("PDF_TOO_LARGE", `The PDF is larger than ${Math.round(maxBytes / 1048576)} MB`);
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new ResumeError("NOT_A_PDF", "The file is not a PDF");
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    if (pdf.numPages > MAX_PAGES) throw new ResumeError("PDF_TOO_LARGE", `A resume can have at most ${MAX_PAGES} pages`);
    const { text } = await extractText(pdf, { mergePages: true });
    const cleaned = cleanText(Array.isArray(text) ? text.join("\n") : text, limit + 1);
    if (!cleaned) throw new ResumeError("PDF_NO_TEXT", "No text could be read from this PDF. It may be a scan; paste the text instead.");
    return { text: cleaned.slice(0, limit), pages: pdf.numPages, truncated: cleaned.length > limit };
  } catch (error) {
    if (error instanceof ResumeError) throw error;
    throw new ResumeError("PDF_UNREADABLE", "This PDF could not be read");
  }
}
