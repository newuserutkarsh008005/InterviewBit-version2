// Checks a response body against the documented schema, rejecting undocumented fields.
import { expect } from "vitest";
import { openApiDocument, schemas } from "../../src/modules/system/openapi.js";

function problems(value: unknown, schema: any, at: string): string[] {
  if (schema.$ref) return problems(value, schemas[schema.$ref.split("/").pop()!], at);
  if (schema.anyOf) return schema.anyOf.some((option: any) => !problems(value, option, at).length) ? [] : [`${at}: matches no option`];
  const types: string[] = schema.type ? [schema.type].flat() : [];
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
  if (types.length && !types.includes(actual) && !(actual === "integer" && types.includes("number"))) return [`${at}: expected ${types}, got ${actual}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: ${JSON.stringify(value)} not in enum`];
  if (actual === "array" && schema.items) return (value as unknown[]).flatMap((item, i) => problems(item, schema.items, `${at}[${i}]`));
  if (actual !== "object") return [];
  const record = value as Record<string, unknown>;
  return [
    ...(schema.required ?? []).filter((key: string) => !(key in record)).map((key: string) => `${at}.${key}: missing`),
    ...Object.entries(record).flatMap(([key, item]) => {
      const property = schema.properties?.[key] ?? (schema.additionalProperties || undefined);
      if (property) return problems(item, property === true ? {} : property, `${at}.${key}`);
      return schema.additionalProperties === false ? [`${at}.${key}: undocumented`] : [];
    })
  ];
}

export function expectDocumented(method: string, template: string, status: number, body: unknown) {
  const response = (openApiDocument.paths as any)[template]?.[method.toLowerCase()]?.responses[status];
  expect(response, `${method} ${template} ${status} is not documented`).toBeDefined();
  const schema = response.content?.["application/json"]?.schema;
  if (schema) expect(problems(body, schema, `${method} ${template}`).slice(0, 8)).toEqual([]);
}
