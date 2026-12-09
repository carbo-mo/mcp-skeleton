import { readFileSync } from "node:fs";
import { ToolError, type HttpMethod } from "@mcp-skeleton/core";

/**
 * The upstream API's OpenAPI (JSON) spec, read from disk when the server starts (API_SPEC_PATH).
 * Specs are often internal: keep them in docs/upstream/, which is git-ignored.
 */
export interface ApiParam { name: string; in: "path" | "query"; required: boolean }
export interface ApiRequest {
  id: string;
  method: HttpMethod;
  path: string;
  summary: string;
  params: ApiParam[];
  /** JSON body schema (a $ref or inline), when the request takes one. */
  body?: unknown;
  /** Must be confirmed by a person: it changes data, or reading it may use records up. */
  needsConfirm: boolean;
}
export interface ApiSpec { requests: ApiRequest[]; schemas: Record<string, any> }

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/**
 * @param confirmGets GET paths (templates, exactly as in the spec) that change state when read, e.g. a
 *   queue that empties as it is read. They need a person's Confirm like any write (API_CONFIRM_GETS).
 */
export function parseSpec(doc: any, confirmGets: ReadonlySet<string> = new Set()): ApiSpec {
  const requests: ApiRequest[] = [];
  for (const [path, ops] of Object.entries<any>(doc.paths ?? {})) {
    for (const m of METHODS) {
      const o = ops[m];
      if (!o) continue;
      const method = m.toUpperCase() as HttpMethod;
      const content: Record<string, any> = deref(doc, o.requestBody)?.content ?? {};
      const json = Object.entries(content).find(([type]) => /^application\/([\w.+-]+\+)?json\b/i.test(type))?.[1];
      // Path-level parameters apply to every operation; the operation's own entry wins on the same name and place.
      const all = new Map<string, any>();
      for (const raw of [...(ops.parameters ?? []), ...(o.parameters ?? [])]) {
        const p = deref(doc, raw);
        if (p?.name) all.set(`${p.in}:${p.name}`, p);
      }
      requests.push({
        id: `${method} ${path}`,
        method,
        path,
        summary: String(o.summary || o.description || "").slice(0, 300),
        params: [...all.values()]
          .filter((p: any) => p.in === "path" || p.in === "query")
          .map((p: any) => ({ name: p.name, in: p.in, required: p.in === "path" || !!p.required })),
        body: json?.schema,
        needsConfirm: method !== "GET" || confirmGets.has(path),
      });
    }
  }
  return { requests, schemas: doc.components?.schemas ?? {} };
}

/** Follow a local "#/components/…" reference (one level is all parameters and request bodies use). */
function deref(doc: any, v: any): any {
  if (typeof v?.$ref !== "string" || !v.$ref.startsWith("#/")) return v;
  return v.$ref.slice(2).split("/").reduce((o: any, k: string) => o?.[k.replace(/~1/g, "/").replace(/~0/g, "~")], doc);
}

export function loadSpec(file: string | URL, confirmGets?: ReadonlySet<string>): ApiSpec | undefined {
  try {
    return parseSpec(JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")), confirmGets);
  } catch {
    return undefined;
  }
}

export function findRequest(spec: ApiSpec, id: string): ApiRequest {
  const r = spec.requests.find((x) => x.id === id);
  if (!r) throw new ToolError("invalid_input", "That request is not in the API spec. Use list_api_requests to find its exact id.");
  return r;
}

/** Body fields as {name: type}, following references a few levels down. */
export function bodyShape(spec: ApiSpec, schema: any, depth = 4): unknown {
  if (!schema) return undefined;
  if (schema.$ref) return bodyShape(spec, spec.schemas[String(schema.$ref).split("/").pop()!], depth);
  const alt = (schema.oneOf ?? schema.anyOf ?? schema.allOf)?.find((s: any) => s.type !== "null");
  if (alt) return bodyShape(spec, alt, depth);
  if (schema.properties) {
    if (depth <= 0) return "object";
    const required = new Set<string>(schema.required ?? []);
    return Object.fromEntries(Object.entries<any>(schema.properties).map(([k, v]) => [required.has(k) ? `${k} (required)` : k, bodyShape(spec, v, depth - 1)]));
  }
  if (schema.items) return [bodyShape(spec, schema.items, depth)];
  const t = [schema.type].flat().filter((x: unknown) => x && x !== "null").join("|") || "any";
  return schema.format ? `${t}:${schema.format}` : t;
}

export interface BuiltRequest { request: ApiRequest; path: string; query: Record<string, string> }

/** Fills the template. A value can never add a path segment, so it cannot turn one request into another. */
export function buildRequest(spec: ApiSpec, id: string, values: { name: string; value: string }[]): BuiltRequest {
  const request = findRequest(spec, id);
  const given = new Map(values.map((v) => [v.name, v.value]));
  for (const name of given.keys()) {
    if (!request.params.some((p) => p.name === name)) throw new ToolError("invalid_input", "One of the parameters does not belong to this request.");
  }
  let path = request.path;
  const query: Record<string, string> = {};
  const literals = new Set(spec.requests.flatMap((r) => r.path.split("/")).filter((s) => s && !s.startsWith("{")).map((s) => s.toLowerCase()));
  for (const p of request.params) {
    const v = given.get(p.name)?.trim();
    if (!v) {
      if (p.required) throw new ToolError("invalid_input", `The parameter ${p.name} is required.`);
      continue;
    }
    if (p.in === "path") {
      if (/[/\\]/.test(v)) throw new ToolError("invalid_input", `The parameter ${p.name} contains "/" or "\\". the API can't take values like that in a path, so the record can't be read this way.`);
      if (/^\.+$/.test(v) || literals.has(v.toLowerCase())) throw new ToolError("invalid_input", `The parameter ${p.name} has a value that is not allowed in a path.`);
      path = path.replace(`{${p.name}}`, () => encodeURIComponent(v));
    } else query[p.name] = v;
  }
  if (/[{}]/.test(path)) throw new ToolError("invalid_input", "A path parameter of this request has no value.");
  return { request, path, query };
}
