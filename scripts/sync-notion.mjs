#!/usr/bin/env node
/**
 * Notion「市場ダッシュボード データ」→ site/data.json
 *
 * 使い方（リポジトリのルートで）:
 *   NOTION_TOKEN=secret node scripts/sync-notion.mjs
 *
 * トークンは環境変数 NOTION_TOKEN だけを読む。ログや引数には出さない。
 * 取得・検証に失敗したとき、件数が空のとき、現在より明らかに少ないときは
 * site/data.json を書き換えずに終了コード 1 で止まる。
 *
 * 列名が違うときは、下の CONFIG.properties だけを直す。
 *
 * 並び: セクション番号、期間（先頭の四半期を優先）、指標名の文字順。
 * 同じ期間のなかの指標名の順は、いまの data.json と違うことがある。
 * 画面は指標名で探すので、グラフの値は並びでは変わらない。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROW_FIELDS = ["section", "metric", "period", "value", "unit", "source_url", "retrieved"];

/**
 * 列の対応はここだけを見る。上にある名前が優先。
 * 完全一致のあと、空白・記号・全角半角の差を無視して照合する。
 * 実在の列名は実行ログに出るので、違うときはその名前を配列の先頭に足す。
 */
export const CONFIG = {
  // ページでも、インラインデータベースの親でも、データベースそのものでもよい。
  notionRootId: "42ec9a8661138146b27cfd618b56e5f6",
  notionVersion: "2022-06-28",
  timezone: "Asia/Tokyo",
  // 新しい件数が現在のこの割合未満なら書き込まない（0.8 = 8割未満は中止）。
  minRowRatio: 0.8,
  // 現在の (section, metric, period) がこの割合未満しか残っていないときも中止。
  // 列の取り違えで別データにすり替わるのを防ぐ。
  minExistingKeyRatio: 0.8,
  // Notion の number 型を文字列にするときの形。
  // "plain" は 67980 のまま。"grouped" は整数 1000 以上を 67,980 のように桁区切りする。
  // テキスト列はそのまま写す（「67,980」「165.00」「90〜95」を崩さない）。
  numberStyle: "plain",
  properties: {
    section: ["section", "セクション", "区分", "カテゴリ", "分類", "Section"],
    metric: ["metric", "指標", "項目", "メトリック", "Metric"],
    period: ["period", "期間", "時点", "対象期間", "Period"],
    value: ["value", "値", "数値", "値（原文）", "Value"],
    unit: ["unit", "単位", "Unit"],
    source_url: ["source_url", "出典URL", "出典url", "ソースURL", "出典", "URL", "url", "Source URL", "source"],
    retrieved: ["retrieved", "取得日", "取得日時", "取得", "Retrieved"],
  },
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function dataFilePath() {
  return process.env.DATA_PATH || path.join(repoRoot, "site", "data.json");
}

export function normalizeId(id) {
  const hex = String(id ?? "").replace(/-/g, "").trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    throw new Error(`Notion の ID が不正です: ${id}`);
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normName(name) {
  return String(name ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s_‐‒–—―ー\-]/g, "");
}

function richToString(items) {
  return (items || [])
    .map((item) => {
      const text = item?.plain_text ?? "";
      if (!text && item?.href) return item.href;
      return text;
    })
    .join("")
    .trim();
}

function firstHttpUrl(items) {
  for (const item of items || []) {
    if (item?.href && /^https?:\/\//i.test(item.href)) return item.href.trim();
    const match = String(item?.plain_text ?? "").match(/https?:\/\/\S+/i);
    if (match) return match[0].replace(/[),.;、。]+$/g, "");
  }
  return "";
}

export function formatNumber(value, style = CONFIG.numberStyle) {
  if (value == null || !Number.isFinite(value)) return "";
  if (style === "grouped" && Number.isInteger(value) && Math.abs(value) >= 1000) {
    return value.toLocaleString("en-US");
  }
  return String(value);
}

export function propertyToString(prop, { url = false, numberStyle = CONFIG.numberStyle } = {}) {
  if (!prop || !prop.type) return "";
  switch (prop.type) {
    case "title":
      return url ? firstHttpUrl(prop.title) || richToString(prop.title) : richToString(prop.title);
    case "rich_text":
      return url ? firstHttpUrl(prop.rich_text) || richToString(prop.rich_text) : richToString(prop.rich_text);
    case "number":
      return formatNumber(prop.number, numberStyle);
    case "select":
      return prop.select?.name ?? "";
    case "multi_select":
      return (prop.multi_select || []).map((item) => item.name).filter(Boolean).join(", ");
    case "status":
      return prop.status?.name ?? "";
    case "date":
      return prop.date?.start ?? "";
    case "url":
      return String(prop.url ?? "").trim();
    case "email":
      return String(prop.email ?? "").trim();
    case "phone_number":
      return String(prop.phone_number ?? "").trim();
    case "checkbox":
      return prop.checkbox ? "true" : "false";
    case "formula": {
      const formula = prop.formula;
      if (!formula) return "";
      if (formula.type === "string") return String(formula.string ?? "").trim();
      if (formula.type === "number") return formatNumber(formula.number, numberStyle);
      if (formula.type === "boolean") return formula.boolean ? "true" : "false";
      if (formula.type === "date") return formula.date?.start ?? "";
      return "";
    }
    case "rollup": {
      const rollup = prop.rollup;
      if (!rollup) return "";
      if (rollup.type === "number") return formatNumber(rollup.number, numberStyle);
      if (rollup.type === "date") return rollup.date?.start ?? "";
      if (rollup.type === "array") {
        return (rollup.array || [])
          .map((item) => propertyToString(item, { url, numberStyle }))
          .filter(Boolean)
          .join(", ");
      }
      return "";
    }
    case "unique_id": {
      const unique = prop.unique_id;
      if (!unique || unique.number == null) return "";
      return unique.prefix ? `${unique.prefix}-${unique.number}` : String(unique.number);
    }
    case "created_time":
      return prop.created_time || "";
    case "last_edited_time":
      return prop.last_edited_time || "";
    case "files":
      return (prop.files || [])
        .map((file) => file.external?.url || file.file?.url || "")
        .filter(Boolean)
        .join(", ");
    default:
      return "";
  }
}

export function resolvePropertyMap(properties, config = CONFIG) {
  const names = Object.keys(properties || {});
  const byNorm = new Map(names.map((name) => [normName(name), name]));
  const map = {};
  const missing = [];
  for (const field of ROW_FIELDS) {
    const candidates = config.properties[field] || [];
    let found = "";
    for (const candidate of candidates) {
      if (Object.prototype.hasOwnProperty.call(properties, candidate)) {
        found = candidate;
        break;
      }
      const normalized = byNorm.get(normName(candidate));
      if (normalized) {
        found = normalized;
        break;
      }
    }
    if (!found) missing.push(field);
    else map[field] = found;
  }
  return { map, missing, names };
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

export function formatJstDate(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CONFIG.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function formatJstTimestamp(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CONFIG.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  let hour = get("hour");
  if (hour === "24") hour = "00";
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}:${get("second")}+09:00`;
}

function isoDate(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function normalizeRetrieved(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const slash = text.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (slash) return isoDate(slash[1], slash[2], slash[3]);
  const jp = text.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (jp) return isoDate(jp[1], jp[2], jp[3]);
  if (/^\d{4}-\d{2}-\d{2}[T ]/.test(text)) {
    const parsed = new Date(text.includes("T") ? text : text.replace(" ", "T"));
    if (!Number.isNaN(parsed.getTime())) return formatJstDate(parsed);
  }
  return text;
}

export function normalizeUrl(raw) {
  const text = String(raw ?? "").trim();
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  const match = text.match(/https?:\/\/\S+/i);
  return match ? match[0].replace(/[),.;、。>]+$/g, "") : text;
}

export function toPublicRow(row) {
  return {
    section: String(row?.section ?? ""),
    metric: String(row?.metric ?? ""),
    period: String(row?.period ?? ""),
    value: String(row?.value ?? ""),
    unit: String(row?.unit ?? ""),
    source_url: String(row?.source_url ?? ""),
    retrieved: String(row?.retrieved ?? ""),
  };
}

export function rowKey(row) {
  return `${row.section}\u0000${row.metric}\u0000${row.period}`;
}

export function sectionRank(section) {
  const match = String(section).match(/^(\d+)/);
  return match ? Number(match[1]) : 100000;
}

export function periodSortKey(period) {
  const text = String(period);
  // 先頭の四半期を優先する。括弧内の改定日（2026年3Q(更新 2026-08-05) など）では並べない。
  const quarter = text.match(/^(\d{4})(?:年|-)\s*(\d)Q/);
  if (quarter) {
    const endMonth = { 1: "03", 2: "06", 3: "09", 4: "12" }[quarter[2]] || "00";
    return `${quarter[1]}-${endMonth}-Q${quarter[2]}`;
  }
  const date = text.match(/(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (date) return `${date[1]}-${date[2]}-${date[3] || "00"}`;
  return `z:${text}`;
}

export function compareRows(a, b) {
  const bySection = sectionRank(a.section) - sectionRank(b.section);
  if (bySection) return bySection;
  if (a.section !== b.section) return a.section < b.section ? -1 : 1;
  const aPeriod = periodSortKey(a.period);
  const bPeriod = periodSortKey(b.period);
  if (aPeriod !== bPeriod) return aPeriod < bPeriod ? -1 : 1;
  if (a.period !== b.period) return a.period < b.period ? -1 : 1;
  if (a.metric !== b.metric) return a.metric < b.metric ? -1 : 1;
  return 0;
}

export function sortRows(rows) {
  return rows.slice().sort(compareRows);
}

function isBlank(row) {
  return ROW_FIELDS.every((field) => !String(row[field] ?? "").trim());
}

export function mapPage(page, propertyMap, config = CONFIG) {
  const props = page.properties || {};
  const row = {};
  for (const field of ROW_FIELDS) {
    const name = propertyMap[field];
    const prop = name ? props[name] : null;
    row[field] = propertyToString(prop, {
      url: field === "source_url",
      numberStyle: config.numberStyle,
    }).trim();
  }
  row.retrieved = normalizeRetrieved(row.retrieved);
  row.source_url = normalizeUrl(row.source_url);
  row._edited = page.last_edited_time || "";
  return row;
}

export function validateRow(row) {
  const errors = [];
  for (const field of ROW_FIELDS) {
    if (!String(row[field] ?? "").trim()) errors.push(`${field} が空です`);
  }
  if (row.retrieved && !/^\d{4}-\d{2}-\d{2}$/.test(row.retrieved)) {
    errors.push(`retrieved が YYYY-MM-DD ではありません (${row.retrieved})`);
  }
  if (row.source_url && !/^https?:\/\/\S+$/i.test(row.source_url)) {
    errors.push("source_url が http(s) の URL ではありません");
  }
  const extra = Object.keys(row).filter((key) => !ROW_FIELDS.includes(key) && key !== "_edited");
  if (extra.length) errors.push(`未知の項目があります: ${extra.join(", ")}`);
  return errors;
}

function clip(text) {
  const value = String(text ?? "");
  return value.length > 80 ? `${value.slice(0, 80)}…` : value;
}

export function prepareRows(pages, propertyMap, config = CONFIG) {
  const mapped = [];
  let skippedEmpty = 0;
  const errors = [];
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    if (page.archived || page.in_trash) continue;
    const row = mapPage(page, propertyMap, config);
    if (isBlank(row)) {
      skippedEmpty += 1;
      continue;
    }
    const rowErrors = validateRow(row);
    if (rowErrors.length) {
      errors.push(`行 ${index + 1}（${clip(row.section)} / ${clip(row.metric)} / ${clip(row.period)}）: ${rowErrors.join("、")}`);
      if (errors.length >= 20) break;
    } else {
      mapped.push(row);
    }
  }
  return { rows: mapped, skippedEmpty, errors };
}

export function dedupeRows(rows) {
  const kept = new Map();
  const warnings = [];
  for (const row of rows) {
    const key = rowKey(row);
    const previous = kept.get(key);
    if (!previous) {
      kept.set(key, row);
      continue;
    }
    const previousNewer = previous.retrieved > row.retrieved
      || (previous.retrieved === row.retrieved && (previous._edited || "") > (row._edited || ""));
    const winner = previousNewer ? previous : row;
    const loser = previousNewer ? row : previous;
    if (loser.value !== winner.value || loser.unit !== winner.unit || loser.source_url !== winner.source_url) {
      warnings.push(
        `重複を1件にまとめました: ${clip(row.section)} / ${clip(row.metric)} / ${clip(row.period)}`
        + `（残した取得日 ${winner.retrieved}、捨てた値「${clip(loser.value)}」）`,
      );
    }
    kept.set(key, winner);
  }
  return {
    rows: [...kept.values()],
    dropped: rows.length - kept.size,
    warnings,
  };
}

export function retainedKeyRatio(existingRows, incomingRows) {
  const incoming = new Set(incomingRows.map(rowKey));
  const existing = new Set(existingRows.map(rowKey));
  if (existing.size === 0) return 1;
  let hit = 0;
  for (const key of existing) if (incoming.has(key)) hit += 1;
  return hit / existing.size;
}

export function guardIncoming(existingRows, incomingRows, config = CONFIG) {
  if (incomingRows.length === 0) {
    return { ok: false, reason: "取得結果が 0 件のため、site/data.json は更新しません。" };
  }
  if (existingRows.length > 0 && incomingRows.length < existingRows.length * config.minRowRatio) {
    const percent = Math.round(config.minRowRatio * 100);
    return {
      ok: false,
      reason: `新しい件数 ${incomingRows.length} は現在の ${existingRows.length} 件の ${percent}% 未満のため、site/data.json は更新しません。`,
    };
  }
  if (existingRows.length > 0) {
    const kept = retainedKeyRatio(existingRows, incomingRows);
    if (kept < config.minExistingKeyRatio) {
      const percent = Math.round(config.minExistingKeyRatio * 100);
      return {
        ok: false,
        reason: `現在の行のうち残っているのは ${Math.round(kept * 100)}% だけで、${percent}% 未満のため、site/data.json は更新しません。列の対応がずれている可能性があります。`,
      };
    }
  }
  return { ok: true };
}

export function sameRows(a, b) {
  return JSON.stringify(a.map(toPublicRow)) === JSON.stringify(b.map(toPublicRow));
}

export function buildDocument(rows, { updatedAt, source = "notion", notionPageId = CONFIG.notionRootId } = {}) {
  return {
    updated_at: updatedAt,
    timezone: CONFIG.timezone,
    source,
    notion_page_id: String(notionPageId).replace(/-/g, ""),
    row_count: rows.length,
    rows: rows.map(toPublicRow),
  };
}

export function readDataFile(raw) {
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) {
    return { updatedAt: "", source: "", rows: parsed.map(toPublicRow), wrapped: false };
  }
  if (parsed && Array.isArray(parsed.rows)) {
    return {
      updatedAt: typeof parsed.updated_at === "string" ? parsed.updated_at : "",
      source: typeof parsed.source === "string" ? parsed.source : "",
      rows: parsed.rows.map(toPublicRow),
      wrapped: true,
    };
  }
  throw new Error("site/data.json は配列、または rows 配列を持つオブジェクトである必要があります。");
}

export function databaseTitle(database) {
  if (!database) return "";
  if (typeof database.title === "string") return database.title;
  if (Array.isArray(database.title)) return richToString(database.title);
  return "";
}

function statusHint(status) {
  if (status === 401) return "NOTION_TOKEN が無効です。インテグレーションのシークレットを確認してください。";
  if (status === 403) return "インテグレーションが「市場ダッシュボード データ」に接続されていません。ページの … → コネクト から追加してください。";
  if (status === 404) return "ページまたはデータベースが見つかりません。ID とコネクトを確認してください。";
  return "";
}

async function requestOrNull(request, method, pathname, body, allowStatuses) {
  try {
    return await request(method, pathname, body);
  } catch (error) {
    if (allowStatuses.includes(error.status)) return null;
    const hint = statusHint(error.status);
    if (hint) error.message = `${hint}（${error.message}）`;
    throw error;
  }
}

export async function findChildDatabases(request, blockId, depth = 0, seen = new Set()) {
  const id = normalizeId(blockId);
  if (depth > 6 || seen.has(id)) return [];
  seen.add(id);
  const found = [];
  let cursor = "";
  do {
    const query = new URLSearchParams({ page_size: "100" });
    if (cursor) query.set("start_cursor", cursor);
    const page = await request("GET", `/blocks/${id}/children?${query}`);
    for (const block of page.results || []) {
      if (block.type === "child_database") {
        found.push({
          id: block.id,
          title: block.child_database?.title || "",
          kind: "child_database",
        });
      } else if (block.type === "linked_database") {
        found.push({
          id: block.id,
          title: block.linked_database?.title || "",
          kind: "linked_database",
        });
      } else if (block.has_children && block.type !== "child_page") {
        found.push(...await findChildDatabases(request, block.id, depth + 1, seen));
      }
    }
    cursor = page.has_more ? page.next_cursor : "";
  } while (cursor);
  return found;
}

export async function resolveDatabase(request, rootId = CONFIG.notionRootId) {
  const override = process.env.NOTION_DATABASE_ID;
  const id = normalizeId(override || rootId);
  if (override) {
    const database = await request("GET", `/databases/${id}`);
    return { id, title: databaseTitle(database), properties: database.properties || {}, via: "NOTION_DATABASE_ID" };
  }
  const direct = await requestOrNull(request, "GET", `/databases/${id}`, undefined, [400, 404]);
  if (direct && direct.object === "database") {
    return { id, title: databaseTitle(direct), properties: direct.properties || {}, via: "database" };
  }
  let children = [];
  try {
    children = await findChildDatabases(request, id);
  } catch (error) {
    const hint = statusHint(error.status);
    throw new Error(hint || `ページのブロックを読めませんでした: ${error.message}`);
  }
  const inline = children.filter((item) => item.kind === "child_database");
  const pool = inline.length ? inline : children;
  if (pool.length === 0) {
    throw new Error(
      `ID ${id} はデータベースではなく、子データベースも見つかりませんでした。ページにインテグレーションを接続しているか確認してください。`,
    );
  }
  const preferred = pool.find((item) => item.title.includes("市場ダッシュボード"))
    || (pool.length === 1 ? pool[0] : null);
  if (!preferred) {
    const list = pool.map((item) => `${item.title || "(無題)"} (${item.id})`).join("、");
    throw new Error(`子データベースが複数あります: ${list}。環境変数 NOTION_DATABASE_ID で一つに決めてください。`);
  }
  const database = await request("GET", `/databases/${normalizeId(preferred.id)}`);
  return {
    id: normalizeId(preferred.id),
    title: databaseTitle(database) || preferred.title,
    properties: database.properties || {},
    via: preferred.kind,
  };
}

export async function queryAllPages(request, databaseId) {
  const id = normalizeId(databaseId);
  const pages = [];
  let cursor = "";
  do {
    const body = { page_size: 100 };
    if (cursor) body.start_cursor = cursor;
    const page = await request("POST", `/databases/${id}/query`, body);
    pages.push(...(page.results || []));
    cursor = page.has_more ? page.next_cursor : "";
  } while (cursor);
  return pages;
}

export function rowsChanged(existing, incomingPublic) {
  if (!existing.wrapped || !existing.updatedAt) return true;
  return !sameRows(existing.rows, incomingPublic);
}

function writeJsonAtomic(filePath, value) {
  const directory = path.dirname(filePath);
  const tmp = path.join(directory, `.${path.basename(filePath)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  try {
    fs.renameSync(tmp, filePath);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

export async function runSync({
  token = process.env.NOTION_TOKEN,
  request,
  dataPath = dataFilePath(),
  now = new Date(),
  config = CONFIG,
  log = console.log,
  write = true,
} = {}) {
  if (!token) {
    throw new Error("NOTION_TOKEN が未設定です。");
  }
  const notionRequest = request || ((method, pathname, body) => notionFetch(token, method, pathname, body, config));
  const database = await resolveDatabase(notionRequest, config.notionRootId);
  log(`データベース: ${database.title || "(無題)"} (${database.id}) [${database.via}]`);
  const schemaNames = Object.entries(database.properties || {})
    .map(([name, schema]) => `${name} (${schema.type || "?"})`)
    .join("、");
  log(`列: ${schemaNames || "(なし)"}`);
  const resolved = resolvePropertyMap(database.properties, config);
  if (resolved.missing.length) {
    throw new Error(
      `列の対応が足りません: ${resolved.missing.join(", ")}。`
      + `scripts/sync-notion.mjs の CONFIG.properties を、実在の列名に合わせてください。`
      + ` データベースの列: ${resolved.names.join("、") || "(なし)"}`,
    );
  }
  log(ROW_FIELDS.map((field) => `${field} ← ${resolved.map[field]}`).join("、"));
  const pages = await queryAllPages(notionRequest, database.id);
  log(`Notion から ${pages.length} 件のページを取得しました。`);
  const prepared = prepareRows(pages, resolved.map, config);
  if (prepared.errors.length) {
    throw new Error(`行の検証に失敗したため、site/data.json は更新しません。\n${prepared.errors.join("\n")}`);
  }
  if (prepared.skippedEmpty) log(`空の行を ${prepared.skippedEmpty} 件スキップしました。`);
  const deduped = dedupeRows(prepared.rows);
  for (const warning of deduped.warnings.slice(0, 20)) log(warning);
  if (deduped.warnings.length > 20) log(`ほか ${deduped.warnings.length - 20} 件の重複があります。`);
  if (deduped.dropped) log(`重複 ${deduped.dropped} 件を除きました。`);
  const incoming = sortRows(deduped.rows).map(toPublicRow);
  const existingRaw = fs.readFileSync(dataPath, "utf8");
  const existing = readDataFile(existingRaw);
  const guard = guardIncoming(existing.rows, incoming, config);
  if (!guard.ok) throw new Error(guard.reason);
  log(`検証後 ${incoming.length} 件（現在 ${existing.rows.length} 件）。`);
  if (!rowsChanged(existing, incoming)) {
    log("行に差分はないため、site/data.json はそのままにします。");
    return { status: "unchanged", rowCount: incoming.length, written: false };
  }
  const document = buildDocument(incoming, {
    updatedAt: formatJstTimestamp(now),
    source: "notion",
    notionPageId: config.notionRootId,
  });
  if (write) {
    writeJsonAtomic(dataPath, document);
    log(`site/data.json を ${document.row_count} 件で更新しました。最終更新: ${document.updated_at}`);
  } else {
    log(`書き込みはせず、${document.row_count} 件を検証しました。最終更新にする時刻: ${document.updated_at}`);
  }
  return { status: "updated", rowCount: incoming.length, written: write, document };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function notionFetch(token, method, pathname, body, config = CONFIG) {
  const url = `https://api.notion.com/v1${pathname}`;
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Notion-Version": config.notionVersion,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 429 || response.status >= 500) {
      await response.text().catch(() => "");
      const header = Number(response.headers.get("retry-after"));
      const delay = Number.isFinite(header) && header >= 0
        ? Math.min(header, 60) * 1000
        : Math.min(30000, 500 * 2 ** attempt);
      lastError = new Error(`Notion API ${method} ${pathname} -> ${response.status}`);
      lastError.status = response.status;
      await sleep(delay);
      continue;
    }
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = { message: text.slice(0, 500) };
      }
    }
    if (!response.ok) {
      const error = new Error(`Notion API ${method} ${pathname} -> ${response.status}: ${json?.message || text.slice(0, 300)}`);
      error.status = response.status;
      throw error;
    }
    return json;
  }
  throw lastError || new Error(`Notion API ${method} ${pathname} が失敗しました。`);
}

async function main() {
  try {
    await runSync();
  } catch (error) {
    console.error(error && error.message ? error.message : error);
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main();
}
