/**
 * Convert one property name to camelCase with the same rules as .NET's JsonNamingPolicy.CamelCase
 * (and Newtonsoft's CamelCasePropertyNamesContractResolver): lower-case the leading run of capitals,
 * keeping the last one of the run upper-case when it starts the next word.
 *   OrderNumber -> orderNumber, CPCCode -> cpcCode, PRNNumber -> prnNumber,
 *   DeclarantTIN -> declarantTIN, TIN -> tin, Fan -> fan.
 *
 * Many .NET APIs publish OpenAPI specs with camelCase names (generated with that policy) but serialise
 * responses in PascalCase; applying the same rule maps one onto the other exactly.
 */
export function toCamelCaseKey(name: string): string {
  if (!name || !isUpper(name[0]!)) return name;
  const chars = [...name];
  for (let i = 0; i < chars.length; i++) {
    if (i === 1 && !isUpper(chars[i]!)) break;
    const next = chars[i + 1];
    if (i > 0 && next !== undefined && !isUpper(next)) {
      if (next === " ") chars[i] = chars[i]!.toLowerCase();
      break;
    }
    chars[i] = chars[i]!.toLowerCase();
  }
  return chars.join("");
}

/** Deep-copy a parsed JSON value with every object key passed through toCamelCaseKey. */
export function camelizeKeys<T = unknown>(value: unknown): T {
  return camelize(value) as T;
}

function camelize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelize);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const key = toCamelCaseKey(k);
    // Never let upstream data set prototype-sensitive keys.
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    out[key] = camelize(v);
  }
  return out;
}

function isUpper(c: string): boolean {
  return c >= "A" && c <= "Z";
}
