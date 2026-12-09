/** Chat attachments: shared by the composer and the server. No Node imports here. */

import { extensionOf } from "./doc-types";

export type AttachmentKind = "pdf" | "image" | "docx" | "xlsx" | "csv" | "text" | "email";

/** What the browser and the stored chat history know about an attachment. */
export interface AttachmentInfo {
  id: string;
  name: string;
  size: number;
  kind: AttachmentKind;
  /** PDF pages, spreadsheet sheets or document sections that have text. */
  sections?: number;
  /** False when the file has no text we could read (a scan): the model sees the file itself. */
  hasText: boolean;
}

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** Images and scanned PDFs are re-sent to the model on every turn, so they stay smaller. */
export const MAX_VISUAL_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

const KINDS: Record<string, AttachmentKind> = {
  ".pdf": "pdf",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".docx": "docx",
  ".xlsx": "xlsx",
  ".csv": "csv",
  ".txt": "text",
  ".eml": "email",
  ".msg": "email",
};

export const ATTACHMENT_ACCEPT = Object.keys(KINDS).join(",");

export function attachmentKind(name: string): AttachmentKind | undefined {
  return KINDS[extensionOf(name)];
}

export const KIND_LABEL: Record<AttachmentKind, string> = {
  pdf: "PDF",
  image: "Image",
  docx: "Word",
  xlsx: "Excel",
  csv: "CSV",
  text: "Text",
  email: "Email",
};
