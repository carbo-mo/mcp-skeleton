import { describe, expect, it } from "vitest";
import { camelizeKeys, toCamelCaseKey } from "@mcp-skeleton/core";

describe("toCamelCaseKey (.NET camelCase rule)", () => {
  it.each([
    ["OrderNumber", "orderNumber"],
    ["CPCCode", "cpcCode"],
    ["PRNNumber", "prnNumber"],
    ["DeclarantTIN", "declarantTIN"],
    ["TIN", "tin"],
    ["Fan", "fan"],
    ["ImportBillOfEntryList", "importBillOfEntryList"],
    ["alreadyCamel", "alreadyCamel"],
    ["A", "a"],
    ["", ""],
  ])("%s -> %s", (input, expected) => expect(toCamelCaseKey(input)).toBe(expected));
});

describe("camelizeKeys", () => {
  it("converts nested object keys and leaves values alone", () => {
    expect(camelizeKeys({ OuterList: [{ InnerName: "KeepThisValue", N: null }], Count: 2 })).toEqual({
      outerList: [{ innerName: "KeepThisValue", n: null }],
      count: 2,
    });
  });

  it("drops prototype-sensitive keys", () => {
    const out = camelizeKeys<Record<string, unknown>>(JSON.parse('{"__proto__":{"polluted":true},"Constructor":1,"Ok":1}'));
    expect(out).toEqual({ ok: 1 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
