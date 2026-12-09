import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DocStore, safeDocName } from "../src/lib/docs";

describe("safeDocName", () => {
  it("keeps ordinary names", () => {
    expect(safeDocName("Example API v2 (final).pdf")).toBe("Example API v2 (final).pdf");
    expect(safeDocName("openapi.YAML")).toBe("openapi.yaml");
  });

  it("strips directories and traversal", () => {
    expect(safeDocName("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(safeDocName("C:\\Users\\me\\spec.json")).toBe("spec.json");
    expect(safeDocName("....json")).toBeUndefined();
  });

  it("neutralises odd characters and leading dots", () => {
    expect(safeDocName(".hidden.md")).toBe("hidden.md");
    expect(safeDocName("spec;rm -rf $HOME`.json")).toBe("spec_rm -rf _HOME.json");
    expect(safeDocName("x".repeat(300) + ".pdf")).toHaveLength(104);
  });

  it("rejects disallowed or missing extensions", () => {
    expect(safeDocName("run.sh")).toBeUndefined();
    expect(safeDocName("page.svg")).toBeUndefined();
    expect(safeDocName("README")).toBeUndefined();
  });
});

describe("DocStore", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "docs-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("saves without overwriting and lists newest first", async () => {
    const store = new DocStore(dir);
    const a = await store.save("spec.json", new TextEncoder().encode("one"));
    const b = await store.save("spec.json", new TextEncoder().encode("two"));
    expect([a.name, b.name]).toEqual(["spec.json", "spec-1.json"]);
    expect(readFileSync(join(dir, "spec.json"), "utf8")).toBe("one");
    expect(store.list().map((d) => d.name).sort()).toEqual(["spec-1.json", "spec.json"]);
  });

  it("refuses unsafe names on save and delete", async () => {
    const store = new DocStore(dir);
    await expect(store.save("evil.sh", new Uint8Array([1]))).rejects.toThrow();
    expect(store.remove("../outside.txt")).toBe(false);
    expect(store.remove("missing.pdf")).toBe(false);
  });

  it("reads only plain files inside the folder", async () => {
    const store = new DocStore(dir);
    await store.save("example.json", new TextEncoder().encode('{"a":1}'));
    expect(store.read("example.json")?.bytes.toString("utf8")).toBe('{"a":1}');
    expect(store.read("../example.json")).toBeUndefined();
    expect(store.read("missing.json")).toBeUndefined();
    const outside = join(mkdtempSync(join(tmpdir(), "outside-")), "secret.txt");
    writeFileSync(outside, "secret");
    symlinkSync(outside, join(dir, "link.txt"));
    expect(store.read("link.txt")).toBeUndefined();
  });

  it("does not list or delete through symlinks", async () => {
    const outside = join(mkdtempSync(join(tmpdir(), "outside-")), "secret.txt");
    writeFileSync(outside, "secret");
    symlinkSync(outside, join(dir, "link.txt"));
    const store = new DocStore(dir);
    expect(store.list()).toEqual([]);
    expect(store.remove("link.txt")).toBe(false);
    expect(readFileSync(outside, "utf8")).toBe("secret");
  });
});
