/** Shared by the upload UI and the server. No Node imports here. */

export const MAX_DOC_BYTES = 25 * 1024 * 1024;

export const ALLOWED_DOC_EXTENSIONS = [
  ".json", ".yaml", ".yml", ".xml", ".wsdl", ".xsd",
  ".pdf", ".doc", ".docx", ".rtf", ".md", ".txt", ".html", ".htm",
  ".xls", ".xlsx", ".csv", ".ppt", ".pptx", ".zip", ".eml", ".msg",
] as const;

export interface UploadedDoc {
  name: string;
  size: number;
  uploadedAt: string;
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

export function isAllowedDoc(name: string): boolean {
  return (ALLOWED_DOC_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
