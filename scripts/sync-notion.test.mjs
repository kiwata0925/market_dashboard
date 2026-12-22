import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CONFIG,
  buildDocument,
  cellText,
  columnIndexFromHeader,
  compareRows,
  dedupeRows,
  formatJstTimestamp,
  guardIncoming,
  isIgnoredHeading,
  listChildren,
  normalizeId,
  normalizeRetrieved,
  normalizeUrl,
  periodSortKey,
  readDataFile,
  readPageTables,
  resolveSection,
  retainedKeyRatio,
  runSync,
  sortRows,
  toPublicRow,
  validateRow,
} from "./sync-notion.mjs";

const ROOT = "42ec9a8661138146b27cfd618b56e5f6";
const DATA_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../site/data.json");

function rich(text, href) {
  return [{
    type: "text",
    plain_text: text,
    href: href || null,
    text: { content: text, link: href ? { url: href } : null },
  }];
}

function heading(id, text) {
  return { id, type: "heading_2", heading_2: { rich_text: rich(text) } };
}

function table(id) {
  return {
    id,
    type: "table",
    has_children: true,
    table: { table_width: 6, has_column_header: true, has_row_header: false },
  };
}

function tableRow(id, cells, edited = "") {
  return {
    id,
    type: "table_row",
    last_edited_time: edited,
    table_row: { cells },
  };
}

const HEADER = ["指標", "期間", "値", "単位", "出典URL", "取得日"].map((name) => rich(name));

function dataCells(row, { linkLabel = "" } = {}) {
  const urlCell = linkLabel
    ? rich(linkLabel, row.source_url)
    : rich(row.source_url, row.source_url);
  return [
    rich(row.metric),
    rich(row.period),
    rich(row.value),
    rich(row.unit),
    urlCell,
    rich(row.retrieved),
  ];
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

let idCounter = 0;
function nextId() {
  idCounter += 1;
  return normalizeId(idCounter.toString(16).padStart(32, "b"));
}

function blockRequest(store, { pageSize = 100 } = {}) {
  return async (method, pathname) => {
    const url = new URL(pathname, "https://api.notion.com/v1/");
    const match = url.pathname.match(/^\/blocks\/([^/]+)\/children$/);
    if (method !== "GET" || !match) throw new Error(`unexpected ${method} ${pathname}`);
    const id = normalizeId(match[1]);
    const all = store.get(id);
    if (!all) {
      const error = new Error(`missing block ${id}`);
      error.status = 404;
      throw error;
    }
    const start = Number(url.searchParams.get("start_cursor") || "0");
    const size = pageSize;
    const slice = all.slice(start, start + size);
    const next = start + size;
    return {
      results: slice,
      has_more: next < all.length,
      next_cursor: next < all.length ? String(next) : null,
    };
  };
}

function pageOf(sections, { extra = [], ignored = true, linkFirst = false } = {}) {
  const store = new Map();
  const page = [];
  page.push({ id: nextId(), type: "paragraph", paragraph: { rich_text: rich("追記ルール。この文章は表ではない。") } });
  page.push(...extra);
  let linked = !linkFirst;
  for (const [title, rows] of sections) {
    const tableId = nextId();
    page.push(heading(nextId(), title));
    page.push(table(tableId));
    const body = [tableRow(nextId(), HEADER)];
    rows.forEach((row, index) => {
      const useLinkLabel = !linked && index === 0;
      if (useLinkLabel) linked = true;
      body.push(tableRow(nextId(), dataCells(row, { linkLabel: useLinkLabel ? "出典" : "" })));
    });
    store.set(tableId, body);
  }
  if (ignored) {
    page.push(heading(nextId(), "データ未取得"));
    page.push({
      id: nextId(),
      type: "bulleted_list_item",
      bulleted_list_item: { rich_text: rich("世界の車載市場は未取得。67,980 とは別の文章。") },
    });
  }
  store.set(normalizeId(ROOT), page);
  return store;
}

test("reads a link href from a table cell and keeps published text", () => {
  assert.equal(cellText(rich("67,980")), "67,980");
  assert.equal(cellText(rich("356,247 (前年同月比 -3.6%)")), "356,247 (前年同月比 -3.6%)");
  assert.equal(cellText(rich("出典", "https://example.com/a"), { url: true }), "https://example.com/a");
  assert.equal(cellText(rich("https://example.com/b"), { url: true }), "https://example.com/b");
  assert.equal(normalizeUrl("参照 https://example.com/a)、"), "https://example.com/a");
  assert.equal(normalizeRetrieved("2026-12-06"), "2026-12-06");
  assert.equal(normalizeRetrieved("2026年12月6日"), "2026-12-06");
  assert.equal(normalizeRetrieved("2026-12-06T15:00:00.000Z"), "2026-12-07");
  assert.equal(formatJstTimestamp(new Date("2026-12-06T21:30:00Z")), "2026-12-07T06:30:00+09:00");
});

test("maps header positions, including a shifted column order", () => {
  const shifted = ["取得日", "出典URL", "単位", "値", "期間", "指標"].map((name) => rich(name));
  const mapped = columnIndexFromHeader(shifted);
  assert.equal(mapped.missing.length, 0);
  assert.equal(mapped.index.metric, 5);
  assert.equal(mapped.index.period, 4);
  assert.equal(mapped.index.value, 3);
  assert.equal(mapped.index.retrieved, 0);
  assert.equal(mapped.index.source_url, 1);
});

test("matches configured or known labels without trusting a section number alone", () => {
  const known = Object.values(CONFIG.sections);
  assert.equal(resolveSection("1. メモリ小売価格(秋葉原店頭・AKIBA PC Hotline!)", known), known[0]);
  assert.equal(resolveSection("1. 別名でも番号が同じ", known), undefined);
  assert.equal(resolveSection("2. メモリ小売価格(秋葉原店頭・AKIBA PC Hotline!)", known), known[0]);
  assert.equal(resolveSection("データ未取得", known), null);
  assert.equal(isIgnoredHeading("## データ未取得"), true);
  assert.equal(resolveSection("12. 新しい節", known), undefined);
});

test("an unknown table does not block other updates or disclose its contents", async () => {
  const original = sample();
  const next = sample({ period: "2026-12-08" });
  const store = pageOf([
    ["14. 非公開メモ", [sample({ value: "非公開" })]],
    [original.section, [original, next]],
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-sync-"));
  const dataPath = path.join(dir, "data.json");
  fs.writeFileSync(dataPath, JSON.stringify(buildDocument([original], { updatedAt: "2026-12-07" })));
  const logs = [];
  const sync = () => runSync({ token: "test", request: blockRequest(store), dataPath, log: (s) => logs.push(s) });
  const result = await sync();
  assert.equal(result.written, true);
  assert.deepEqual(result.document.rows, sortRows([original, next]));
  assert.match(logs.join(" "), /::warning::.*未登録/);
  assert.doesNotMatch(logs.join(" "), /非公開/);
  assert.equal((await sync()).status, "unchanged");
});

test("accepts only registered supplements with valid rows and matching public sources", async () => {
  const titles = [
    "12. 輸入物価指数(日銀 企業物価指数・2020年平均=100)",
    "13. 企業物価指数 PC・カメラ（日銀 企業物価指数・2020年平均=100）",
    "14. 消費者物価指数（PC・カメラ・プリンター）",
    "15. 国内PC出荷（MM総研）",
    "2026-12-11 追記: 日銀 企業物価指数 2026年11月速報（発表日2026-12-10）",
    "2026-12-14 追記: TrendForce NAND契約価格予測の改定（2026-12-11）",
    "2026-12-15 追記: PCの消費者物価（日米）",
  ];
  const hosts = ["www.boj.or.jp", "www.stat-search.boj.or.jp", "www.e-stat.go.jp",
    "www.m2ri.jp", "www.boj.or.jp", "www.trendforce.com", "www.bls.gov"];
  const tables = titles.map((section, i) => [section, [sample({ source_url: "https://" + hosts[i] + "/data" })]]);
  tables[0][1].push(
    sample({ source_url: "https://www.boj.or.jp.invalid/" }),
    sample({ source_url: "https://secret@www.boj.or.jp/" }),
    sample({ value: "" }),
  );
  const result = await readPageTables(blockRequest(pageOf(tables)), ROOT, []);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.rows.map((r) => r.section), titles);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /value 空欄 1/);
  assert.match(result.warnings[0], /対象外の出典 2/);
  assert.doesNotMatch(result.warnings[0], /secret|invalid/);
  assert.equal(result.incomplete.has(titles[0]), true);
});

test("keeps a missing small section without counting it toward the 80% guard", async () => {
  const rows = [1, 2, 3, 4].map((i) => sample({ period: "2026-0" + i }));
  const extra = sample({ section: "10. プリンター(JEITA / IDC)" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-sync-"));
  const dataPath = path.join(dir, "data.json");
  fs.writeFileSync(dataPath, JSON.stringify(buildDocument([...rows, extra], { updatedAt: "2026-12-07" })));
  const sync = (items) => runSync({
    token: "test", dataPath, request: blockRequest(pageOf([[sample().section, items]])), log: () => {},
  });
  await assert.rejects(() => sync(rows.slice(1)), /未満/);
  rows[0].value = "123";
  const result = await sync(rows);
  assert.deepEqual(result.document.rows, [...rows, extra]);
});

test("only resolves explicit source references within one approved table", async () => {
  const title = "2026-12-15 追記: PCの消費者物価（日米）";
  const url = "www.stat.go.jp/data/cpi/";
  const sources = ["同上", url, "〃", "—", "同上", "wrong.example/other", "//data.bls.gov/timeseries/CUUR0000SEEE01"];
  const store = pageOf([[title, sources.map((source_url, i) => sample({ source_url, metric: String(i) }))]]);
  const result = await readPageTables(blockRequest(store), ROOT, []);
  assert.deepEqual(result.rows.map((r) => r.metric), ["1", "2", "6"]);
  assert.equal(result.rows[0].source_url, "https://" + url);
  assert.equal(result.rows[1].source_url, result.rows[0].source_url);
  assert.equal(result.rows[2].source_url, "https://data.bls.gov/timeseries/CUUR0000SEEE01");
  assert.match(result.warnings[0], /出典なし 1/);
});

test("expands repeated CPI labels before sorting or deduplicating across countries", async () => {
  const title = "2026-12-15 追記: PCの消費者物価（日米）";
  const series = (metric, source_url) => [
    sample({ metric, source_url, period: "2026-11", unit: "%" }),
    sample({ metric: "同", source_url: "同上", period: "2026-10", unit: "%" }),
    sample({ metric: "同", source_url: "〃", period: "2026-09", unit: "%" }),
  ];
  const store = pageOf([[title, [
    ...series("日本CPI", "https://www.stat.go.jp/data/cpi/"),
    ...series("米国CPI", "https://data.bls.gov/timeseries/"),
  ]]]);
  const result = await readPageTables(blockRequest(store), ROOT, []);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.rows.map((r) => r.metric), ["日本CPI", "日本CPI", "日本CPI", "米国CPI", "米国CPI", "米国CPI"]);
  assert.equal(dedupeRows(result.rows).dropped, 0);
});

test("preserves a rejected supplement row while updating valid rows in the same table", async () => {
  const section = "12. 輸入物価指数(日銀 企業物価指数・2020年平均=100)";
  const series = [1, 2, 3, 4, 5].map((i) => sample({
    section, metric: "テスト指数", unit: "指数", value: String(i), period: "2026-0" + i,
    source_url: "https://www.boj.or.jp/statistics/",
  }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-sync-"));
  const dataPath = path.join(dir, "data.json");
  fs.writeFileSync(dataPath, JSON.stringify(buildDocument(series, { updatedAt: "2026-12-07" })));
  const corrected = { ...series[0], value: "101" };
  const store = pageOf([[section, [
    corrected, { ...series[1], source_url: "https://example.org/private" }, ...series.slice(2),
  ]]]);
  const result = await runSync({ token: "test", dataPath, request: blockRequest(store), log: () => {} });
  assert.deepEqual(result.document.rows, [corrected, ...series.slice(1)]);
});

test("a failed supplemental request and empty cells do not stop a valid base table", async () => {
  const store = pageOf([
    ["12. 輸入物価指数(日銀 企業物価指数・2020年平均=100)", []],
    [sample().section, [sample()]],
  ]);
  const tables = store.get(normalizeId(ROOT)).filter((b) => b.type === "table");
  store.delete(tables[0].id);
  store.get(tables[1].id).push(tableRow(nextId(), HEADER.map(() => [])));
  const result = await readPageTables(blockRequest(store), ROOT, [sample().section]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.skippedEmpty, 1);
  assert.equal(result.warnings.length, 1);
  assert.deepEqual(result.rows.map(toPublicRow), [sample()]);
});

test("dedupes on section, metric, and period, keeping the newer retrieval", () => {
  const older = { ...sample(), value: "1", retrieved: "2026-12-01", _edited: "2026-12-01T00:00:00.000Z" };
  const newer = { ...sample(), value: "2", retrieved: "2026-12-06", _edited: "2026-12-06T00:00:00.000Z" };
  const { rows, dropped } = dedupeRows([older, newer]);
  assert.equal(dropped, 1);
  assert.equal(rows[0].value, "2");
});

test("sorts section numbers numerically and does not use a parenthetical update date as the period", () => {
  const rows = sortRows([
    sample({ section: "10. プリンター", period: "2026-2Q", metric: "b" }),
    sample({ section: "2. DRAM", period: "2026年10月後半", metric: "b" }),
    sample({ section: "2. DRAM", period: "2026-12-04 18:10(GMT+8)", metric: "a" }),
    sample({ section: "2. DRAM", period: "2026-1Q(改定)", metric: "a" }),
  ]);
  assert.deepEqual(rows.map((row) => row.period), [
    "2026-1Q(改定)",
    "2026-12-04 18:10(GMT+8)",
    "2026年10月後半",
    "2026-2Q",
  ]);
  assert.ok(compareRows(sample({ section: "2. a" }), sample({ section: "10. b" })) < 0);
  assert.equal(periodSortKey("2026年3Q(更新 2026-08-05)"), "2026-09-Q3");
});

test("rejects an empty result and a result under 80 percent of the current file", () => {
  const existing = [sample(), sample({ period: "2026-02" }), sample({ metric: "別" }), sample({ metric: "さらに別" }), sample({ period: "2026-03" })];
  assert.equal(guardIncoming(existing, []).ok, false);
  assert.equal(guardIncoming(existing, [sample(), sample({ period: "2026-02" }), sample({ metric: "別" })]).ok, false);
  assert.equal(guardIncoming(existing, existing).ok, true);
  assert.ok(retainedKeyRatio(existing, [sample()]) < CONFIG.minExistingKeyRatio);
  assert.deepEqual(validateRow(sample()), []);
  assert.ok(validateRow(sample({ source_url: "なし" })).some((error) => error.includes("source_url")));
});

test("pages through page blocks and table rows, and ignores the trailing missing-data list", async () => {
  const first = sample();
  const second = sample({
    section: "11. 車載(JEITA カーAVC機器 国内出荷金額 / 国内新車販売)",
    metric: "国内新車販売台数(Jiji Press)",
    period: "2026-11",
    value: "356,247 (前年同月比 -3.6%)",
    unit: "台",
    source_url: "https://jen.jiji.com/business/industry/2026120200288/",
  });
  const appended = sample({ period: "調査日終了 2026-12-05", value: "70,000" });
  const store = pageOf([
    [first.section, [first, appended]],
    [second.section, [second]],
  ], { linkFirst: true });
  const request = blockRequest(store, { pageSize: 1 });
  const page = await readPageTables(request, ROOT, [first.section, second.section]);
  assert.equal(page.errors.length, 0);
  assert.equal(page.ignored, 1);
  assert.equal(page.rows.length, 3);
  assert.equal(page.rows[0].source_url, first.source_url);
  assert.equal(page.rows[0].value, "67,980");
  assert.equal(page.rows[1].value, "70,000");
  assert.equal(page.rows[2].value, "356,247 (前年同月比 -3.6%)");
  assert.equal(page.rows.some((row) => String(row.value).includes("未取得")), false);
});

test("listChildren follows next_cursor", async () => {
  const store = new Map();
  const root = normalizeId(ROOT);
  store.set(root, [
    { id: nextId(), type: "paragraph", paragraph: { rich_text: rich("a") } },
    { id: nextId(), type: "paragraph", paragraph: { rich_text: rich("b") } },
    { id: nextId(), type: "paragraph", paragraph: { rich_text: rich("c") } },
  ]);
  const blocks = await listChildren(blockRequest(store, { pageSize: 1 }), ROOT);
  assert.equal(blocks.length, 3);
});

test("does not overwrite the file when the page has too little data or a broken row", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-sync-"));
  const dataPath = path.join(dir, "data.json");
  const existing = [
    sample(),
    sample({ period: "調査日終了 2026-02-07", value: "59,400" }),
    sample({ metric: "DDR5-6000 16GB×2枚組 平均値", value: "77,603" }),
    sample({ metric: "DDR4-3200 16GB×2枚組 最安値", value: "30,190" }),
    sample({ metric: "DDR4-3200 16GB×2枚組 平均値", value: "38,696" }),
  ];
  fs.writeFileSync(dataPath, `${JSON.stringify(buildDocument(existing, { updatedAt: "2026-12-06", source: "export" }), null, 2)}\n`);
  const before = fs.readFileSync(dataPath, "utf8");
  const broken = sample({ value: "" });
  const brokenStore = pageOf([[sample().section, [broken]]], { ignored: false });
  await assert.rejects(
    () => runSync({ token: "secret", request: blockRequest(brokenStore), dataPath }),
    /検証に失敗|更新しません/,
  );
  assert.equal(fs.readFileSync(dataPath, "utf8"), before);

  const tinyStore = pageOf([[sample().section, [sample()]]], { ignored: false });
  await assert.rejects(
    () => runSync({ token: "secret", request: blockRequest(tinyStore), dataPath }),
    /未満/,
  );
  assert.equal(fs.readFileSync(dataPath, "utf8"), before);
});

test("converting the current rows as Notion tables reproduces site/data.json", async () => {
  const current = readDataFile(fs.readFileSync(DATA_FILE, "utf8"));
  const grouped = new Map();
  for (const row of current.rows) {
    if (!grouped.has(row.section)) grouped.set(row.section, []);
    grouped.get(row.section).push(row);
  }
  const store = pageOf([...grouped.entries()], { linkFirst: true });
  const page = await readPageTables(
    blockRequest(store),
    ROOT,
    current.rows.map((row) => row.section),
  );
  assert.equal(page.errors.length, 0, page.errors.join("\n"));
  assert.equal(page.ignored, 1);
  assert.equal(page.tables, current.rows.length > 0 ? grouped.size : 0);
  const produced = sortRows(page.rows).map(toPublicRow);
  const expected = sortRows(current.rows).map(toPublicRow);
  assert.equal(produced.length, expected.length);
  assert.deepEqual(produced, expected);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notion-sync-"));
  const dataPath = path.join(dir, "data.json");
  fs.copyFileSync(DATA_FILE, dataPath);
  const result = await runSync({
    token: "secret",
    request: blockRequest(store),
    dataPath,
    now: new Date("2026-12-06T21:30:00Z"),
  });
  const written = readDataFile(fs.readFileSync(dataPath, "utf8"));
  assert.deepEqual(sortRows(written.rows).map(toPublicRow), expected);
  if (result.status === "updated") {
    assert.equal(written.updatedAt, "2026-12-07T06:30:00+09:00");
    assert.equal(written.source, "notion");
  }
});

test("the checked-in data file is a valid wrapper", () => {
  const data = readDataFile(fs.readFileSync(DATA_FILE, "utf8"));
  assert.equal(data.wrapped, true);
  assert.match(data.updatedAt, /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\+09:00)?$/);
  assert.ok(data.rows.length >= 300);
  for (const row of data.rows) assert.deepEqual(validateRow(row), []);
  for (const section of new Set(data.rows.map((row) => row.section))) {
    assert.equal(CONFIG.sections[section], section);
  }
});

test("a missing token fails before any request", async () => {
  await assert.rejects(() => runSync({
    token: "",
    request: () => { throw new Error("called"); },
    dataPath: "unused",
  }), /NOTION_TOKEN/);
});
