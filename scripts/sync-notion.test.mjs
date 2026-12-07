import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CONFIG,
  buildDocument,
  compareRows,
  dedupeRows,
  findChildDatabases,
  formatJstTimestamp,
  formatNumber,
  guardIncoming,
  mapPage,
  normalizeId,
  normalizeRetrieved,
  normalizeUrl,
  prepareRows,
  propertyToString,
  readDataFile,
  resolveDatabase,
  resolvePropertyMap,
  retainedKeyRatio,
  runSync,
  periodSortKey,
  sortRows,
  validateRow,
} from "./sync-notion.mjs";

const ROOT = "42ec9a8661138146b27cfd618b56e5f6";
const CHILD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const COLUMN = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const OTHER = "cccccccccccccccccccccccccccccccc";

function textProp(type, text, href) {
  const item = { plain_text: text };
  if (href) item.href = href;
  return { type, [type]: [item] };
}

function rowPage(fields, { edited = "2026-12-06T00:00:00.000Z", archived = false } = {}) {
  const properties = {
    section: textProp("title", fields.section),
    metric: textProp("rich_text", fields.metric),
    period: textProp("rich_text", fields.period),
    value: textProp("rich_text", fields.value),
    unit: { type: "select", select: { name: fields.unit } },
    source_url: { type: "url", url: fields.source_url },
    retrieved: { type: "date", date: { start: fields.retrieved } },
  };
  return { archived, last_edited_time: edited, properties };
}

function sample(overrides = {}) {
  return {
    section: "1. メモリ小売価格(秋葉原店頭・AKIBA PC Hotline!)",
    metric: "DDR5-6000 16GB×2枚組 最安値",
    period: "調査日終了 2026-01-10",
    value: "67,980",
    unit: "円(税込)",
    source_url: "https://akiba-pc.watch.impress.co.jp/docs/price/monthly_repo/2077926.html",
    retrieved: "2026-12-06",
    ...overrides,
  };
}

function schema() {
  return {
    section: { type: "title" },
    metric: { type: "rich_text" },
    period: { type: "rich_text" },
    value: { type: "rich_text" },
    unit: { type: "select" },
    source_url: { type: "url" },
    retrieved: { type: "date" },
    メモ: { type: "rich_text" },
  };
}

test("normalizes Notion ids and matches property names loosely", () => {
  assert.equal(normalizeId(ROOT), "42ec9a86-6113-8146-b27c-fd618b56e5f6");
  const japanese = {
    セクション: { type: "title" },
    "出典 URL": { type: "url" },
    指標: { type: "rich_text" },
    期間: { type: "rich_text" },
    値: { type: "rich_text" },
    単位: { type: "rich_text" },
    取得日: { type: "date" },
  };
  const resolved = resolvePropertyMap(japanese);
  assert.equal(resolved.missing.length, 0);
  assert.equal(resolved.map.section, "セクション");
  assert.equal(resolved.map.source_url, "出典 URL");
  assert.deepEqual(resolvePropertyMap({ Name: { type: "title" } }).missing, [
    "section", "metric", "period", "value", "unit", "source_url", "retrieved",
  ]);
});

test("preserves written text and reads numbers, formulas, and links", () => {
  assert.equal(propertyToString(textProp("rich_text", "67,980")), "67,980");
  assert.equal(propertyToString(textProp("rich_text", "90〜95")), "90〜95");
  assert.equal(propertyToString(textProp("rich_text", "165.00")), "165.00");
  assert.equal(propertyToString({ type: "number", number: 67980 }), "67980");
  assert.equal(formatNumber(67980, "grouped"), "67,980");
  assert.equal(formatNumber(104.8, "grouped"), "104.8");
  assert.equal(propertyToString({
    type: "formula",
    formula: { type: "string", string: "横ばい(MLC/TLC/QLC)" },
  }), "横ばい(MLC/TLC/QLC)");
  assert.equal(propertyToString({
    type: "rich_text",
    rich_text: [{ plain_text: "出典", href: "https://example.com/a" }],
  }, { url: true }), "https://example.com/a");
  assert.equal(normalizeUrl("参照 https://example.com/a)、"), "https://example.com/a");
  assert.equal(normalizeRetrieved("2026-12-06"), "2026-12-06");
  assert.equal(normalizeRetrieved("2026/12/6"), "2026-12-06");
  assert.equal(normalizeRetrieved("2026年12月6日"), "2026-12-06");
  assert.equal(normalizeRetrieved("2026-12-06T15:00:00.000Z"), "2026-12-07");
});

test("formats sync timestamps in JST", () => {
  assert.equal(formatJstTimestamp(new Date("2026-12-06T21:30:00Z")), "2026-12-07T06:30:00+09:00");
  assert.equal(formatJstTimestamp(new Date("2026-12-07T14:30:00Z")), "2026-12-07T23:30:00+09:00");
});

test("dedupes on section, metric, and period, keeping the newer retrieval", () => {
  const older = { ...sample(), value: "1", retrieved: "2026-12-01", _edited: "2026-12-01T00:00:00.000Z" };
  const newer = { ...sample(), value: "2", retrieved: "2026-12-06", _edited: "2026-12-06T00:00:00.000Z" };
  const sameDayLater = { ...sample(), value: "3", retrieved: "2026-12-06", _edited: "2026-12-06T09:00:00.000Z" };
  const { rows, dropped, warnings } = dedupeRows([older, newer, sameDayLater]);
  assert.equal(dropped, 2);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, "3");
  assert.equal(warnings.length, 2);
});

test("sorts section numbers numerically and periods by the embedded date", () => {
  const rows = sortRows([
    sample({ section: "10. プリンター", period: "2026-2Q", metric: "b" }),
    sample({ section: "2. DRAM", period: "2026年10月後半", metric: "b" }),
    sample({ section: "2. DRAM", period: "2026-12-04 18:10(GMT+8)", metric: "a" }),
    sample({ section: "2. DRAM", period: "2026-1Q(改定)", metric: "a" }),
  ]);
  assert.deepEqual(rows.map((row) => row.section.slice(0, 2) + row.period), [
    "2.2026-1Q(改定)",
    "2.2026-12-04 18:10(GMT+8)",
    "2.2026年10月後半",
    "10. プリンター".slice(0, 2) + "2026-2Q",
  ]);
  assert.ok(compareRows(sample({ section: "2. a" }), sample({ section: "10. b" })) < 0);
  assert.equal(periodSortKey("2026年3Q(更新 2026-08-05)"), "2026-09-Q3");
  assert.ok(periodSortKey("2026-2Q") < periodSortKey("2026年3Q(更新 2026-08-05)"));
  assert.ok(periodSortKey("2026年3Q(更新 2026-08-05)") < periodSortKey("2026-11-23"));
});

test("rejects an empty result and a result much smaller than the current file", () => {
  const existing = [sample(), sample({ period: "2026-02" }), sample({ metric: "別" })];
  assert.equal(guardIncoming(existing, []).ok, false);
  assert.equal(guardIncoming(existing, [sample()]).ok, false);
  assert.equal(guardIncoming(existing, existing).ok, true);
  assert.ok(retainedKeyRatio(existing, [sample()]) < CONFIG.minExistingKeyRatio);
});

test("validation accepts the exported row shape and rejects a broken URL", () => {
  assert.deepEqual(validateRow(sample()), []);
  const broken = validateRow(sample({ source_url: "なし", retrieved: "12/6" }));
  assert.ok(broken.some((error) => error.includes("source_url")));
  assert.ok(broken.some((error) => error.includes("retrieved")));
});

test("maps a page and skips blank rows", () => {
  const mapped = mapPage(rowPage(sample()), resolvePropertyMap(schema()).map);
  assert.equal(mapped.value, "67,980");
  assert.equal(mapped.retrieved, "2026-12-06");
  const prepared = prepareRows([
    rowPage(sample()),
    { archived: true, properties: rowPage(sample({ value: "1" })).properties },
    { properties: {} },
  ], resolvePropertyMap(schema()).map);
  assert.equal(prepared.errors.length, 0);
  assert.equal(prepared.rows.length, 1);
  assert.equal(prepared.skippedEmpty, 1);
});

test("reads an array or a metadata wrapper", () => {
  const arrayFile = readDataFile(JSON.stringify([sample()]));
  assert.equal(arrayFile.wrapped, false);
  assert.equal(arrayFile.rows[0].metric, sample().metric);
  const wrapped = readDataFile(JSON.stringify(buildDocument([sample()], {
    updatedAt: "2026-12-06",
    source: "export",
  })));
  assert.equal(wrapped.wrapped, true);
  assert.equal(wrapped.updatedAt, "2026-12-06");
  assert.equal(wrapped.rows.length, 1);
});

test("finds an inline database nested in a column when the id is a page", async () => {
  const root = normalizeId(ROOT);
  const column = normalizeId(COLUMN);
  const child = normalizeId(CHILD);
  const calls = [];
  const request = async (method, pathname) => {
    const url = new URL(pathname, "https://api.notion.com/v1/");
    calls.push(`${method} ${url.pathname}`);
    if (url.pathname === `/databases/${root}`) {
      const error = new Error("page");
      error.status = 400;
      throw error;
    }
    if (url.pathname === `/blocks/${root}/children`) {
      return {
        results: [{ id: column, type: "column", has_children: true }],
        has_more: false,
      };
    }
    if (url.pathname === `/blocks/${column}/children`) {
      return {
        results: [{ id: child, type: "child_database", child_database: { title: "市場ダッシュボード データ" } }],
        has_more: false,
      };
    }
    if (url.pathname === `/databases/${child}`) {
      return { object: "database", title: [{ plain_text: "市場ダッシュボード データ" }], properties: schema() };
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  };
  const database = await resolveDatabase(request, ROOT);
  assert.equal(database.id, child);
  assert.equal(database.via, "child_database");
  assert.equal(calls[0], `GET /databases/${root}`);
  const nested = await findChildDatabases(request, ROOT);
  assert.equal(nested[0].title, "市場ダッシュボード データ");
});

test("refuses to guess when a page has several child databases", async () => {
  const root = normalizeId(ROOT);
  const request = async (method, pathname) => {
    const url = new URL(pathname, "https://api.notion.com/v1/");
    if (url.pathname === `/databases/${root}`) {
      const error = new Error("page");
      error.status = 404;
      throw error;
    }
    if (url.pathname === `/blocks/${root}/children`) {
      return {
        results: [
          { id: normalizeId(CHILD), type: "child_database", child_database: { title: "メモ" } },
          { id: normalizeId(OTHER), type: "child_database", child_database: { title: "別表" } },
        ],
        has_more: false,
      };
    }
    throw new Error(`unexpected ${pathname}`);
  };
  await assert.rejects(() => resolveDatabase(request, ROOT), /複数/);
});

test("does not overwrite the file when the fetch is too small or a row is invalid", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-sync-"));
  const dataPath = path.join(dir, "data.json");
  const existing = [sample(), sample({ period: "2026-02-01" }), sample({ metric: "平均値" })];
  fs.writeFileSync(dataPath, `${JSON.stringify(buildDocument(existing, { updatedAt: "2026-12-06", source: "export" }), null, 2)}\n`);
  const before = fs.readFileSync(dataPath, "utf8");
  const databaseId = normalizeId(ROOT);
  const request = async (method, pathname, body) => {
    const url = new URL(pathname, "https://api.notion.com/v1/");
    if (method === "GET" && url.pathname === `/databases/${databaseId}`) {
      return { object: "database", title: [{ plain_text: "市場ダッシュボード データ" }], properties: schema() };
    }
    if (method === "POST" && url.pathname === `/databases/${databaseId}/query`) {
      assert.equal(body.page_size, 100);
      return { results: [rowPage(sample({ value: "" }))], has_more: false };
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  };
  await assert.rejects(() => runSync({ token: "secret", request, dataPath, write: true }), /検証に失敗|更新しません/);
  assert.equal(fs.readFileSync(dataPath, "utf8"), before);

  const tiny = async (method, pathname) => {
    const url = new URL(pathname, "https://api.notion.com/v1/");
    if (method === "GET") {
      return { object: "database", title: [{ plain_text: "市場ダッシュボード データ" }], properties: schema() };
    }
    return { results: [rowPage(sample())], has_more: false };
  };
  await assert.rejects(() => runSync({ token: "secret", request: tiny, dataPath }), /未満/);
  assert.equal(fs.readFileSync(dataPath, "utf8"), before);
});

test("pages through Notion, writes a sorted document, and leaves a matching file untouched", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-sync-"));
  const dataPath = path.join(dir, "data.json");
  const first = sample({ section: "11. 車載", period: "2026-11", metric: "国内新車販売台数" });
  const second = sample({ section: "2. DRAM", period: "2026-10", metric: "DDR4" });
  fs.writeFileSync(dataPath, `${JSON.stringify([second], null, 2)}\n`);
  const databaseId = normalizeId(ROOT);
  let queries = 0;
  const request = async (method, pathname, body) => {
    const url = new URL(pathname, "https://api.notion.com/v1/");
    if (method === "GET") {
      return { object: "database", title: [{ plain_text: "市場ダッシュボード データ" }], properties: schema() };
    }
    queries += 1;
    if (!body.start_cursor) {
      return { results: [rowPage(first)], has_more: true, next_cursor: "cursor-2" };
    }
    assert.equal(body.start_cursor, "cursor-2");
    return { results: [rowPage(second), rowPage(second, { edited: "2026-12-01T00:00:00.000Z" })], has_more: false };
  };
  const now = new Date("2026-12-06T21:30:00Z");
  const result = await runSync({ token: "secret", request, dataPath, now });
  assert.equal(result.status, "updated");
  assert.equal(queries, 2);
  const written = readDataFile(fs.readFileSync(dataPath, "utf8"));
  assert.equal(written.updatedAt, "2026-12-07T06:30:00+09:00");
  assert.equal(written.source, "notion");
  assert.deepEqual(written.rows.map((row) => row.section), ["2. DRAM", "11. 車載"]);
  assert.equal(written.rows.length, 2);

  const again = await runSync({ token: "secret", request, dataPath, now: new Date("2026-12-07T23:30:00Z") });
  assert.equal(again.status, "unchanged");
  assert.equal(readDataFile(fs.readFileSync(dataPath, "utf8")).updatedAt, "2026-12-07T06:30:00+09:00");
});

test("the checked-in data file is a valid wrapper", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../site/data.json");
  const data = readDataFile(fs.readFileSync(file, "utf8"));
  assert.equal(data.wrapped, true);
  assert.match(data.updatedAt, /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\+09:00)?$/);
  assert.ok(data.rows.length >= 300);
  for (const row of data.rows) assert.deepEqual(validateRow(row), []);
});

test("a missing token fails before any request", async () => {
  await assert.rejects(() => runSync({
    token: "",
    request: () => { throw new Error("called"); },
    dataPath: "unused",
  }), /NOTION_TOKEN/);
});
