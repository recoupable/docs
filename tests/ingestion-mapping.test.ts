import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const source = (path: string) => readFileSync("content/docs/source/" + path, "utf8");
const spec = JSON.parse(source("api-reference/openapi/ingestion.json"));
const post = spec.paths["/api/ingestion"].post;
const schemas = spec.components.schemas;
const guide = "api-reference/ingestion/review-mapping";

test("marks review as pending without changing existing ingestion availability", () => {
  expect(post["x-recoup-availability"]).toBeUndefined();
  expect(schemas.Mapping["x-recoup-availability"]).toBe("pending");
  expect(schemas.Mapping["x-recoup-max-review-record-bytes"]).toBe(2 * 1024 * 1024);
  expect(schemas.Mapping.description).toContain("stored UTF-8 JSON review record");
  expect(schemas.ReviewedSource["x-recoup-availability"]).toBe("pending");
  expect(schemas.Field.properties.allowed_values["x-recoup-availability"]).toBe("pending");
  expect(post.requestBody.content["application/json"].schema.oneOf).toContainEqual({
    $ref: "#/components/schemas/Mapping",
  });
  expect(post.responses["200"].content["application/json"].schema.oneOf).toContainEqual({
    $ref: "#/components/schemas/MappingResult",
  });
  const operations = schemas.Mapping.properties.request.oneOf.map(
    (variant: { properties: { operation: { const: string } } }) => variant.properties.operation.const,
  );
  expect(operations).toEqual(["inspect", "propose", "dry_run", "revise", "accept", "replay"]);
  expect(JSON.stringify(schemas.Mapping)).not.toMatch(/account_id|policy_id|"actor"/);
  expect(schemas.Mapping.additionalProperties).toBe(false);
  expect(schemas.Mapping.properties.request.oneOf.every(
    (variant: { additionalProperties: boolean }) => variant.additionalProperties === false,
  )).toBe(true);
});

test("agents can discover the pending review guide and verify its sample totals", () => {
  for (const file of ["docs.json", "skill.md", "llms.txt", "api-reference/ingestion/operate.mdx"])
    expect(source(file)).toContain(guide);
  const text = source(guide + ".mdx");
  expect(text).toContain("Pending");
  for (const op of ["inspect", "propose", "dry_run", "revise", "accept", "replay"])
    expect(text).toContain('operation: "' + op + '"');
  const encoded = text.match(/content_base64: "([^"]+)"/)?.[1];
  const rows = Buffer.from(encoded!, "base64").toString().trim().split("\n").slice(1);
  expect(rows.reduce((n, row) => n + Number(row.split(",")[1]), 0)).toBe(7);
  expect(rows.reduce((n, row) => n + Number(row.split(",")[2]), 0)).toBe(5);
});

test("describes explicit single-sheet and literal decisions and the ready replay handoff", () => {
  expect(schemas.MappingTarget.properties.sheet).toEqual({ $ref: "#/components/schemas/Contract/properties/sheet" });
  expect(schemas.MappingTarget.not.required).toEqual(["sheet", "workbook"]);
  expect(schemas.MappingField.properties.constant).toEqual({ $ref: "#/components/schemas/Field/properties/constant" });
  expect(schemas.MappingField.not.required).toEqual(["source", "constant"]);
  expect(schemas.MappingMatch.properties.basis.enum).toContain("constant");
  const run = schemas.MappingResult.oneOf.find((entry: { properties: { run_id?: unknown, dispositions?: unknown } }) => entry.properties.dispositions);
  expect(schemas.MappingTable.properties.samples.items.properties.cells.items.maxLength).toBe(200);
  expect(run.properties.dispositions.description).toContain("Held rows appear first");
  expect(run.allOf).toContainEqual(expect.objectContaining({
    if: { properties: { status: { const: "ready" } } },
    then: expect.objectContaining({
      properties: { operation: { const: "replay" }, contract: { $ref: "#/components/schemas/Contract" } },
      required: expect.arrayContaining(["acceptance_id", "engine_version", "contract_sha256", "gold_sha256"]),
    }),
  }));
  expect(run.allOf).toContainEqual(expect.objectContaining({
    if: { properties: { operation: { const: "replay" } } },
    then: expect.objectContaining({ properties: { contract: { $ref: "#/components/schemas/Contract" } } }),
  }));
  const text = source(guide + ".mdx");
  expect(text).toContain("dispositions_truncated");
  expect(text).toContain("question_count");
  expect(text).toContain("idempotency_key");
});
