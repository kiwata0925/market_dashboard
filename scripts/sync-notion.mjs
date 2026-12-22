#!/usr/bin/env node
/**
 * Notion「市場ダッシュボード データ」→ site/data.json
 *
 * ページ 42ec9a8661138146b27cfd618b56e5f6 はデータベースではない。
 * 見出し（heading_2）のあとに、その節の表（table / table_row）が続く。
 * 表の1行目が見出しで、列は 指標 | 期間 | 値 | 単位 | 出典URL | 取得日。
 * 最初の見出しより前の文章と、末尾の「データ未取得」は取り込まない。
 *
 * 使い方（リポジトリのルートで）:
 *   NOTION_TOKEN=secret node scripts/sync-notion.mjs
 *
 * トークンは環境変数 NOTION_TOKEN だけを読む。ログや引数には出さない。
 * 基本表の取得・検証に失敗したとき、件数が空のとき、現在の8割未満のときは
 * site/data.json を書き換えずに終了コード 1 で止まる。
 *
 * 設定は CONFIG と SUPPLEMENT_SOURCES。
 * - columns: 表の見出しセルの名前
 * - sections: 見出し文 → site/data.json の section
 * - ignoreHeadings: 取り込まない見出し
 *
 * 並び: セクション番号、期間（先頭の四半期を優先）、指標名の文字順。
 * 同じ期間のなかの指標名の順は、いまの data.json と違うことがある。
 * 画面は指標名で探すので、グラフの値は並びでは変わらない。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROW_FIELDS = ["section", "metric", "period", "value", "unit", "source_url", "retrieved"];
const TABLE_FIELDS = ["metric", "period", "value", "unit", "source_url", "retrieved"];

// 追加表は確認した見出しと公開出典の組み合わせだけを許可する。
// 日付付きの追記を既存のグラフと混ぜず、出典付きの別表として表示する。
const SUPPLEMENT_SOURCES = {
  "12. 輸入物価指数(日銀 企業物価指数・2020年平均=100)": ["boj.or.jp"],
  "13. 企業物価指数 PC・カメラ（日銀 企業物価指数・2020年平均=100）": ["boj.or.jp"],
  "14. 消費者物価指数（PC・カメラ・プリンター）": ["stat.go.jp", "e-stat.go.jp", "bls.gov", "fred.stlouisfed.org"],
  "15. 国内PC出荷（MM総研）": ["m2ri.jp"],
  "2026-12-11 追記: 日銀 企業物価指数 2026年11月速報（発表日2026-12-10）": ["boj.or.jp"],
  "2026-12-14 追記: TrendForce NAND契約価格予測の改定（2026-12-11）": ["trendforce.com", "dramexchange.com"],
  "2026-12-15 追記: PCの消費者物価（日米）": ["stat.go.jp", "e-stat.go.jp", "bls.gov", "fred.stlouisfed.org"],
};

function hasPublicSource(row, domains) {
  try {
    const url = new URL(row.source_url);
    return url.protocol === "https:" && !url.username && !url.password && !url.port
      && domains.some((domain) => url.hostname === domain || url.hostname.endsWith("." + domain));
  } catch {
    return false;
  }
}

/**
 * 見出しと列の対応はここだけを見る。
 * sections のキーは Notion の heading_2 の文、値は site/data.json の section。
 * 番号の一致だけでは別の表を公開しない。
 * 見出しの文言が変わったときは、左辺だけ直せばよい。
 */
export const CONFIG = {
  notionRootId: "42ec9a8661138146b27cfd618b56e5f6",
  notionVersion: "2022-06-28",
  timezone: "Asia/Tokyo",
  // 新しい件数が現在のこの割合未満なら書き込まない（0.8 = 8割未満は中止）。
  minRowRatio: 0.8,
  // 現在の (section, metric, period) がこの割合未満しか残っていないときも中止。
  minExistingKeyRatio: 0.8,
  ignoreHeadings: ["データ未取得"],
  columns: {
    metric: ["指標", "metric", "項目"],
    period: ["期間", "period", "時点"],
    value: ["値", "value", "数値"],
    unit: ["単位", "unit"],
    source_url: ["出典URL", "出典url", "source_url", "出典", "URL", "url"],
    retrieved: ["取得日", "retrieved", "取得日時", "取得"],
  },
  sections: {
    "1. メモリ小売価格(秋葉原店頭・AKIBA PC Hotline!)": "1. メモリ小売価格(秋葉原店頭・AKIBA PC Hotline!)",
    "2. DRAM 契約・スポット(TrendForce 公開価格表)": "2. DRAM 契約・スポット(TrendForce 公開価格表)",
    "3. NAND Flash(TrendForce 公開価格表)": "3. NAND Flash(TrendForce 公開価格表)",
    "4. メモリ 契約価格 前期比予測・業界売上(TrendForce)": "4. メモリ 契約価格 前期比予測・業界売上(TrendForce)",
    "5. 国内PC出荷(JEITA 月次・2024年1月〜)": "5. 国内PC出荷(JEITA 月次・2024年1月〜)",
    "6. 国内PC出荷 暦四半期・最新月内訳(JEITA)": "6. 国内PC出荷 暦四半期・最新月内訳(JEITA)",
    "7. 世界PC出荷(IDC / Gartner / Omdia)": "7. 世界PC出荷(IDC / Gartner / Omdia)",
    "8. BCNランキング(ノートPC 2026年11月)": "8. BCNランキング(ノートPC 2026年11月)",
    "9. デジタルカメラ出荷 2026年(CIPA)": "9. デジタルカメラ出荷 2026年(CIPA)",
    "10. プリンター(JEITA / IDC)": "10. プリンター(JEITA / IDC)",
    "11. 車載(JEITA カーAVC機器 国内出荷金額 / 国内新車販売)": "11. 車載(JEITA カーAVC機器 国内出荷金額 / 国内新車販売)",
    ...Object.fromEntries(Object.keys(SUPPLEMENT_SOURCES).map((name) => [name, name])),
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
      const text = item?.plain_text ?? item?.text?.content ?? "";
      if (!text && item?.href) return item.href;
      return text;
    })
    .join("")
    .trim();
}

function firstHttpUrl(items) {
  for (const item of items || []) {
    const href = item?.href || item?.text?.link?.url;
    if (href && /^https?:\/\//i.test(href)) return String(href).trim();
    const match = String(item?.plain_text ?? item?.text?.content ?? "").match(/https?:\/\/\S+/i);
    if (match) return match[0].replace(/[),.;、。]+$/g, "");
  }
  return "";
}

export function cellText(cell, { url = false } = {}) {
  const items = Array.isArray(cell) ? cell : [];
  if (url) {
    const href = firstHttpUrl(items);
    if (href) return href;
  }
  return richToString(items);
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

export function sectionNumber(text) {
  const match = String(text ?? "").trim().match(/^(\d+)\s*[.．、]/);
  return match ? Number(match[1]) : null;
}

export function sectionLabel(text) {
  return normName(String(text ?? "").replace(/^\d+\s*[.．、]\s*/, ""));
}

export function headingPlain(block) {
  const payload = block?.heading_2 || block?.heading_1 || block?.heading_3 || {};
  return richToString(payload.rich_text).replace(/^#+\s*/, "").trim();
}

export function isIgnoredHeading(text, config = CONFIG) {
  const stripped = String(text ?? "").replace(/^#+\s*/, "").trim();
  const forms = [stripped, stripped.replace(/^\d+\s*[.．、]\s*/, "")];
  return (config.ignoreHeadings || []).some((item) => forms.some((form) => {
    const left = normName(form);
    const right = normName(item);
    return left === right || (right && left.includes(right));
  }));
}

export function resolveSection(heading, existingSections, config = CONFIG) {
  const text = String(heading ?? "").replace(/^#+\s*/, "").trim();
  if (!text) {
    throw new Error("見出しの無い表があるため、site/data.json は更新しません。");
  }
  if (isIgnoredHeading(text, config)) return null;

  const explicit = config.sections || {};
  if (Object.prototype.hasOwnProperty.call(explicit, text) && explicit[text]) return explicit[text];
  const explicitHit = Object.entries(explicit).find(([key]) => normName(key) === normName(text));
  if (explicitHit && explicitHit[1]) return explicitHit[1];

  const known = [...new Set((existingSections || []).filter(Boolean))];
  const exact = known.find((section) => section === text || normName(section) === normName(text));
  if (exact) return exact;

  const byName = known.filter((section) => sectionLabel(text) && sectionLabel(section) === sectionLabel(text));
  if (byName.length === 1) return byName[0];
  return undefined; // 未登録。公開ログにも見出しや表の中身を出さない。
}

export function columnIndexFromHeader(cells, config = CONFIG) {
  const titles = (cells || []).map((cell) => cellText(cell));
  const index = {};
  const missing = [];
  for (const field of TABLE_FIELDS) {
    const candidates = (config.columns && config.columns[field]) || [];
    const found = titles.findIndex((title) => candidates.some((candidate) => normName(title) === normName(candidate)));
    if (found < 0) missing.push(field);
    else index[field] = found;
  }
  return { index, missing, titles };
}

export function tableRowFromBlock(block, columnIndex, section) {
  const cells = block?.table_row?.cells || [];
  const row = { section };
  for (const field of TABLE_FIELDS) {
    row[field] = cellText(cells[columnIndex[field]] || [], { url: field === "source_url" }).trim();
  }
  row.retrieved = normalizeRetrieved(row.retrieved);
  row.source_url = normalizeUrl(row.source_url);
  row._edited = block?.last_edited_time || "";
  return row;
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
  // section は見出しから補った値なので、表の空行判定には含めない。
  return TABLE_FIELDS.every((field) => !String(row[field] ?? "").trim());
}

export function validateRow(row, issues) {
  const errors = [];
  function report(key, message) {
    errors.push(message);
    if (issues) issues.set(key, (issues.get(key) || 0) + 1);
  }
  for (const field of ROW_FIELDS) {
    if (!String(row[field] ?? "").trim()) report(field + " 空欄", `${field} が空です`);
  }
  if (row.retrieved && !/^\d{4}-\d{2}-\d{2}$/.test(row.retrieved)) {
    report("日付形式", `retrieved が YYYY-MM-DD ではありません (${row.retrieved})`);
  }
  if (row.source_url && !/^https?:\/\/\S+$/i.test(row.source_url)) {
    const missing = /^(?:[-–—―ー−]+|なし|無し|未取得|未公表|不明|N\/A)$/i.test(row.source_url);
    report(missing ? "出典なし" : "URL形式", "source_url が http(s) の URL ではありません");
  }
  const extra = Object.keys(row).filter((key) => !ROW_FIELDS.includes(key) && key !== "_edited");
  if (extra.length) errors.push(`未知の項目があります: ${extra.join(", ")}`);
  return errors;
}

function clip(text) {
  const value = String(text ?? "");
  return value.length > 80 ? `${value.slice(0, 80)}…` : value;
}

export function rowsFromTable(rowBlocks, section, config = CONFIG) {
  const dataRows = (rowBlocks || []).filter((block) => block.type === "table_row" && !block.archived && !block.in_trash);
  if (dataRows.length === 0) {
    return { rows: [], errors: [`見出し「${section}」の表に行がありません。`], skippedEmpty: 0, header: [] };
  }
  const mapped = columnIndexFromHeader(dataRows[0].table_row?.cells || [], config);
  if (mapped.missing.length) {
    return {
      rows: [],
      skippedEmpty: 0,
      header: mapped.titles,
      errors: [
        `見出し「${section}」の表の列が足りません: ${mapped.missing.join(", ")}。`
        + `実際の見出し行: ${mapped.titles.join(" | ") || "(なし)"}。`
        + "CONFIG.columns を合わせてください。",
      ],
    };
  }
  const rows = [];
  const errors = [];
  // 公開ログに未採用のセルの内容を出さず、不備の種類と件数だけを伝える。
  const issues = new Map();
  const domains = SUPPLEMENT_SOURCES[section];
  let previous = null;
  let skippedEmpty = 0;
  dataRows.slice(1).forEach((block, index) => {
    const row = tableRowFromBlock(block, mapped.index, section);
    if (isBlank(row)) {
      previous = null;
      skippedEmpty += 1;
      return;
    }
    // 明示的な同上記号は同じ表の直前の有効な出典のみ参照できる。
    // 省略されたスキームは、許可したドメインとパスが揃う場合に限り補う。
    if (domains) {
      if (previous && /^(?:同上|〃)$/.test(row.source_url)) {
        row.source_url = previous.source_url;
      } else if (/^(?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}\/\S+$/i.test(row.source_url)) {
        const url = "https://" + row.source_url.replace(/^\/\//, "");
        if (hasPublicSource({ source_url: url }, domains)) row.source_url = url;
      }
      // 「同」は並べ替え・重複判定の前に展開し、別の国や指標の値との混同を防ぐ。
      if (previous && /^(?:同|同上|〃)$/.test(row.metric)
          && row.source_url === previous.source_url && row.unit === previous.unit) {
        row.metric = previous.metric;
      }
    }
    const rowErrors = validateRow(row, issues);
    previous = domains && !rowErrors.length && hasPublicSource(row, domains) ? row : null;
    if (rowErrors.length) {
      errors.push(`「${clip(section)}」の ${index + 1} 行目（${clip(row.metric)} / ${clip(row.period)}）: ${rowErrors.join("、")}`);
    } else {
      rows.push(row);
    }
  });
  return { rows, errors, skippedEmpty, header: mapped.titles, issues };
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
        reason: `現在の行のうち残っているのは ${Math.round(kept * 100)}% だけで、${percent}% 未満のため、site/data.json は更新しません。見出しや列の対応がずれている可能性があります。`,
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

function statusHint(status) {
  if (status === 401) return "NOTION_TOKEN が無効です。インテグレーションのシークレットを確認してください。";
  if (status === 403) return "インテグレーションが「市場ダッシュボード データ」のページに接続されていません。ページの … → コネクト から追加してください。";
  if (status === 404) return "ページが見つかりません。ID とコネクトを確認してください。";
  return "";
}

export async function listChildren(request, blockId) {
  const id = normalizeId(blockId);
  const blocks = [];
  let cursor = "";
  do {
    const query = new URLSearchParams({ page_size: "100" });
    if (cursor) query.set("start_cursor", cursor);
    const page = await request("GET", `/blocks/${id}/children?${query}`);
    blocks.push(...(page.results || []));
    if (page.has_more && !page.next_cursor) {
      throw new Error("Notion の続きのブロックが取れませんでした。");
    }
    cursor = page.has_more ? page.next_cursor : "";
  } while (cursor);
  return blocks;
}

export async function readPageTables(request, rootId, existingSections, config = CONFIG) {
  let pageBlocks;
  try {
    pageBlocks = await listChildren(request, rootId);
  } catch (error) {
    const hint = statusHint(error.status);
    throw new Error(hint ? `${hint}（${error.message}）` : `ページのブロックを読めませんでした: ${error.message}`);
  }
  let heading = "";
  const rows = [];
  const errors = [];
  let skippedEmpty = 0;
  let ignored = 0;
  let tables = 0;
  const warnings = [];
  const incomplete = new Set();
  for (const block of pageBlocks) {
    if (block.archived || block.in_trash) continue;
    if (block.type === "heading_2") {
      heading = headingPlain(block);
      if (isIgnoredHeading(heading, config)) ignored += 1;
      continue;
    }
    if (block.type !== "table") continue;
    tables += 1;
    if (!heading) {
      errors.push("最初の見出しより前に表があります。");
      continue;
    }
    const section = resolveSection(heading, existingSections, config);
    if (section === undefined) {
      warnings.push(`表 #${tables} は未登録のため保留しました。公開するには出典を確認し、見出しを登録してください。`);
      continue;
    }
    if (section == null) continue;
    const domains = SUPPLEMENT_SOURCES[section];
    let rowBlocks;
    try {
      rowBlocks = await listChildren(request, block.id);
    } catch (error) {
      if (domains) {
        incomplete.add(section);
        warnings.push(`追加表 #${tables} を取得できなかったため保留しました。`);
        continue;
      }
      errors.push(`見出し「${heading}」の表を読めませんでした: ${error.message}`);
      continue;
    }
    const parsed = rowsFromTable(rowBlocks, section, config);
    if (domains) {
      const valid = parsed.rows.filter((row) => hasPublicSource(row, domains));
      const rejected = parsed.rows.length - valid.length;
      if (parsed.errors.length || rejected || !valid.length) {
        incomplete.add(section);
        const reasons = parsed.issues
          ? [...parsed.issues].map(([item, count]) => item + " " + count)
          : ["表の見出しまたは列を確認してください"];
        if (rejected) reasons.push(`対象外の出典 ${rejected}`);
        warnings.push(`追加表 #${tables} で保留があります（${[...reasons, "採用 " + valid.length].join("、")}）。`);
      }
      rows.push(...valid);
      skippedEmpty += parsed.skippedEmpty;
      continue;
    }
    if (parsed.rows.length === 0 && parsed.errors.length === 0 && (existingSections || []).includes(section)) {
      errors.push(`見出し「${section}」の表にデータ行がありません。`);
    }
    errors.push(...parsed.errors);
    skippedEmpty += parsed.skippedEmpty;
    rows.push(...parsed.rows);
    if (errors.length >= 20) break;
  }
  if (tables === 0 && errors.length === 0) {
    errors.push("ページに表がありません。見出し（heading_2）と表（table）のページか確認してください。");
  }
  return { rows, errors: errors.slice(0, 20), warnings, incomplete, skippedEmpty, ignored, tables };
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
  const existingRaw = fs.readFileSync(dataPath, "utf8");
  const existing = readDataFile(existingRaw);
  const page = await readPageTables(
    notionRequest,
    config.notionRootId,
    existing.rows.map((row) => row.section),
    config,
  );
  log(`ページの表 ${page.tables} 件を読みました。無視した見出し ${page.ignored} 件。`);
  for (const warning of page.warnings) log(`::warning::${warning}`);
  if (page.errors.length) {
    throw new Error(`表の検証に失敗したため、site/data.json は更新しません。\n${page.errors.join("\n")}`);
  }
  if (page.skippedEmpty) log(`空の行を ${page.skippedEmpty} 件スキップしました。`);
  const deduped = dedupeRows(page.rows);
  for (const warning of deduped.warnings.slice(0, 20)) log(warning);
  if (deduped.warnings.length > 20) log(`ほか ${deduped.warnings.length - 20} 件の重複があります。`);
  if (deduped.dropped) log(`重複 ${deduped.dropped} 件を除きました。`);
  const guard = guardIncoming(existing.rows, deduped.rows, config);
  if (!guard.ok) throw new Error(guard.reason);
  // 新規取得分だけで8割検査を通った後、丸ごと欠けた小さな表や保留行の前回値を保持する。
  const received = new Set(deduped.rows.map((row) => row.section));
  const keys = new Set(deduped.rows.map(rowKey));
  const retained = existing.rows.filter((row) => !received.has(row.section)
    || (page.incomplete.has(row.section) && !keys.has(rowKey(row))));
  if (retained.length) log(`::warning::取得できなかった ${retained.length} 行は前回値を保持します。`);
  const incoming = sortRows([...deduped.rows, ...retained]).map(toPublicRow);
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
