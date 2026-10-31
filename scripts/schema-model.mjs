/**
 * Read the Prisma schema, and say what tables and columns it expects.
 *
 * This is the part of the schema check that can be tested without a
 * database, so it lives on its own. `scripts/check-schema.mjs` uses it to
 * compare the schema against a live database; `scripts/schema-model.test.ts`
 * checks that it reads the schema correctly, because a checker that
 * misreads the schema would report a database as matching when it does not.
 *
 * The schema is Prisma's own language, so this is a reader and not a full
 * parser: it recognises the model blocks, the field lines, the `@map` on a
 * field and the `@@map` on a model, and it skips the relation fields, which
 * are joins rather than columns.
 */

/** The Prisma types that are scalars rather than relations. */
const SCALARS = new Set([
  "String",
  "Boolean",
  "Int",
  "BigInt",
  "Float",
  "Decimal",
  "DateTime",
  "Json",
  "Bytes",
]);

/**
 * Every model in the schema, with the table and the columns it names.
 *
 * `model` is the Prisma model name and `table` is the name in the database,
 * which is the `@@map` when there is one and the model name when there is
 * not. `column` is the database column name, which is the field's `@map`
 * when there is one and the field name when there is not.
 */
export function parseModels(source) {
  const enums = new Set(
    [...source.matchAll(/^enum\s+(\w+)/gm)].map((match) => match[1]),
  );
  const allowed = new Set([...SCALARS, ...enums]);

  const models = [];

  for (const block of source.split(/^model\s+/m).slice(1)) {
    const model = block.match(/^(\w+)\s*\{/)?.[1];
    if (!model) continue;

    const table = block.match(/@@map\("([^"]+)"\)/)?.[1] ?? model;
    const columns = [];

    for (const rawLine of block.split("\n").slice(1)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("//") || line.startsWith("@@")) continue;

      // `fieldName Type? @map("column_name") @db.Uuid`
      const field = line.match(/^(\w+)\s+([A-Za-z][A-Za-z0-9]*)\??\s*(.*)$/);
      if (!field) continue;

      const [, name, type, rest] = field;
      // A relation field is a join, not a column.
      if (!allowed.has(type)) continue;

      const mapped = rest.match(/@map\("([^"]+)"\)/)?.[1];
      const optional = /\?\s/.test(
        line.slice(line.indexOf(type) + type.length),
      );

      columns.push({
        name,
        column: mapped ?? name,
        optional,
      });
    }

    models.push({ model, table, columns });
  }

  return models;
}

/**
 * The names of every model in the schema, in the order they appear.
 */
export function modelNames(source) {
  return [...source.matchAll(/^model\s+(\w+)/gm)].map((match) => match[1]);
}
