import { lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { extensionOf, isAllowedDoc, type UploadedDoc } from "./doc-types";

/** Where uploaded upstream docs live on the VM (git-ignored). Relative to apps/chat when started via npm. */
export function docsDir(): string {
  // Runtime path: keep Turbopack from tracing the whole project into the build output.
  return resolve(/*turbopackIgnore: true*/ process.env.DOCS_DIR || "../../servers/example/docs/upstream");
}

/**
 * Files the team may download from the app (git-ignored). Kept apart from docsDir() on purpose: uploaded
 * upstream docs (some confidential) are never downloadable; only files placed here deliberately are.
 */
export function sharedDir(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.SHARED_DIR || "data/shared");
}

/**
 * Reduce a client-supplied file name to a safe, flat name: no directories, no control or shell-special
 * characters, no leading dots, bounded length, allowed extension. Returns undefined if nothing safe remains.
 */
export function safeDocName(original: string): string | undefined {
  const base = original.normalize("NFKC").split(/[\\/]/).pop() ?? "";
  const ext = extensionOf(base);
  let stem = base.slice(0, base.length - ext.length);
  stem = stem
    .replace(/[^A-Za-z0-9 ._()-]+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/_+/g, "_")
    .replace(/^[\s._-]+|[\s._-]+$/g, "")
    .slice(0, 100);
  if (!stem || !ext) return undefined;
  const name = `${stem}${ext}`;
  return isAllowedDoc(name) ? name : undefined;
}

export class DocStore {
  constructor(private readonly dir: string) {}

  private ensureDir() {
    mkdirSync(this.dir, { recursive: true, mode: 0o750 });
  }

  /** Resolve a stored file name to a path, refusing anything that isn't a plain name inside the folder. */
  private pathFor(name: string): string | undefined {
    if (safeDocName(name) !== name) return undefined;
    const p = join(this.dir, name);
    return p.startsWith(this.dir + sep) ? p : undefined;
  }

  /** Path of a stored PDF, for the in-app viewer. Plain names inside the folder only. */
  pdfPath(name: string): string | undefined {
    if (extensionOf(name) !== ".pdf") return undefined;
    const p = this.pathFor(name);
    try {
      return p && lstatSync(p).isFile() ? p : undefined;
    } catch {
      return undefined;
    }
  }

  list(): UploadedDoc[] {
    this.ensureDir();
    return readdirSync(this.dir)
      .filter((n) => !n.startsWith(".") && isAllowedDoc(n))
      .map((name) => ({ name, st: lstatSync(join(this.dir, name)) }))
      .filter(({ st }) => st.isFile())
      .map(({ name, st }) => ({ name, size: st.size, uploadedAt: st.mtime.toISOString() }))
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }

  /** Save without ever overwriting: "spec.json" becomes "spec-1.json", "spec-2.json", … if taken. */
  async save(originalName: string, bytes: Uint8Array): Promise<UploadedDoc> {
    const name = safeDocName(originalName);
    if (!name) throw new Error("unsupported file name or type");
    this.ensureDir();
    const ext = extensionOf(name);
    const stem = name.slice(0, name.length - ext.length);
    for (let i = 0; i < 1000; i++) {
      const candidate = i === 0 ? name : `${stem}-${i}${ext}`;
      try {
        await writeFile(join(this.dir, candidate), bytes, { flag: "wx", mode: 0o640 });
        return { name: candidate, size: bytes.byteLength, uploadedAt: new Date().toISOString() };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
    throw new Error("too many files with this name");
  }

  /** Read a stored file by its exact listed name; never follows symlinks or leaves the folder. */
  read(name: string): { bytes: Buffer; size: number } | undefined {
    const p = this.pathFor(name);
    if (!p) return undefined;
    try {
      if (!lstatSync(p).isFile()) return undefined;
      const bytes = readFileSync(p);
      return { bytes, size: bytes.byteLength };
    } catch {
      return undefined;
    }
  }

  remove(name: string): boolean {
    const p = this.pathFor(name);
    if (!p) return false;
    try {
      if (!lstatSync(p).isFile()) return false;
      unlinkSync(p);
      return true;
    } catch {
      return false;
    }
  }
}
