/* 市場ダッシュボード
   数値は data.json の行だけを使う。ファイルは行の配列、または
   { updated_at, rows } のどちらでも読める。最終更新は updated_at を日本時間で出す。
   足している計算は次の二つ。
   - 増減率 = 公表の前年比（前年=100）− 100。符号付き（+9.6 など）はそのまま。
   - 平均単価（万円）= 出荷金額（億円）÷ 出荷台数（千台）× 10（小数第1位）。
   キャプションの CIPA 公表日と IDC の発表日一覧はパネル仕様の出典注記。 */
(function () {
  "use strict";

  const CIPA_PUBLISHED = { "2026-10": "2026-12-01" };
  function cameraDate(row) {
    const date = CIPA_PUBLISHED[row.period];
    return date ? date + "公表、" : "";
  }
  const COLORS = ["#1f6b4a", "#d97706", "#3d6f99"];
  const used = new WeakSet();

  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function use(row) {
    if (row) used.add(row);
    return row;
  }
  function useAll(rows) {
    rows.forEach(use);
    return rows;
  }

  function sec(data, n) {
    const prefix = n + ". ";
    return data.filter((r) => r.section.startsWith(prefix));
  }

  function metric(rows, name) {
    return rows.filter((r) => r.metric === name);
  }

  function dateKey(period) {
    const q = String(period).match(/^(\d{4})-(\d)Q/);
    if (q) return q[1] + "-Q" + q[2];
    const d = String(period).match(/(\d{4}-\d{2}(?:-\d{2})?)/);
    return d ? d[1] : String(period);
  }

  function byPeriod(rows) {
    return rows.slice().sort((a, b) => dateKey(a.period).localeCompare(dateKey(b.period)));
  }

  function newestFirst(a, b) {
    // スポットは同じ日にも複数回更新される。時刻まで同じなら取得日で比較する。
    return dateKey(b.period).localeCompare(dateKey(a.period))
      || b.period.localeCompare(a.period, "ja", { numeric: true })
      || b.retrieved.localeCompare(a.retrieved);
  }

  function retrievedOf(rows) {
    const set = [];
    rows.forEach((r) => {
      if (r.retrieved && !set.includes(r.retrieved)) set.push(r.retrieved);
    });
    return set.join("、");
  }

  function splitAnnotated(value) {
    const m = String(value).match(/^(.+?)\s*[(（](.+)[)）]\s*$/);
    if (!m) return { main: String(value).trim(), note: "" };
    return { main: m[1].trim(), note: m[2].trim() };
  }

  function parseNumber(value) {
    const m = String(value).replace(/,/g, "").trim().match(/^[+-]?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  }

  function toScaled(raw) {
    const t = String(raw).trim().replace(/,/g, "");
    const neg = t.startsWith("-");
    const body = t.replace(/^[+-]/, "");
    const parts = body.split(".");
    const digits = (parts[1] || "").length;
    const scale = 10 ** digits;
    const mag = Number(parts[0] || "0") * scale + (parts[1] ? Number(parts[1]) : 0);
    return { mag: neg ? -mag : mag, digits, scale };
  }

  function formatScaled(mag, digits) {
    const scale = 10 ** digits;
    const sign = mag > 0 ? "+" : mag < 0 ? "-" : "";
    const abs = Math.abs(mag);
    const whole = Math.floor(abs / scale);
    const frac = abs % scale;
    const body = digits ? whole + "." + String(frac).padStart(digits, "0") : String(whole);
    return (sign + body) + "%";
  }

  function percentText(raw, index100) {
    const token = String(raw).trim().match(/^[+-]?\d+(?:\.\d+)?/);
    if (!token) return "";
    const scaled = toScaled(token[0]);
    const hasSign = /^[+-]/.test(token[0]);
    const mag = index100 && !hasSign ? scaled.mag - 100 * scaled.scale : scaled.mag;
    return formatScaled(mag, scaled.digits);
  }

  function metricIsIndex100(name) {
    return /=\s*100/.test(name);
  }

  function asChangePct(value, metricName) {
    return percentText(splitAnnotated(value).main, metricIsIndex100(metricName));
  }

  function noteToPercent(note) {
    const m = String(note).match(/([+-]?\d+(?:\.\d+)?)\s*%/);
    if (!m) return "";
    const session = /前セッション比|前回比/.test(note);
    const hasSign = /^[+-]/.test(m[1]);
    const index100 = !hasSign && !session && /前年|前年度/.test(note);
    return percentText(m[1], index100);
  }

  function ym(period) {
    const m = String(period).match(/(\d{4})-(\d{2})/);
    if (!m) return String(period);
    return m[1] + "年" + Number(m[2]) + "月";
  }

  function monthNum(period) {
    const m = String(period).match(/\d{4}-(\d{2})/);
    return m ? String(Number(m[1])) : "";
  }

  function ymPair(later, earlier) {
    const a = String(later).match(/(\d{4})-(\d{2})/);
    const b = String(earlier).match(/(\d{4})-(\d{2})/);
    if (!a || !b) return ym(later) + "分・" + ym(earlier) + "分";
    if (a[1] === b[1]) return a[1] + "年" + Number(a[2]) + "月分・" + Number(b[2]) + "月分";
    return ym(later) + "分・" + ym(earlier) + "分";
  }

  function surveyLabel(period, withYear) {
    const m = String(period).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(period);
    const half = Number(m[3]) <= 15 ? "前半" : "後半";
    return (withYear ? m[1] + "年" : "") + Number(m[2]) + "月" + half;
  }

  function isoIn(period) {
    const m = String(period).match(/\d{4}-\d{2}-\d{2}/);
    return m ? m[0] : "";
  }

  function missingHalves(rows) {
    const isos = byPeriod(rows).map((r) => isoIn(r.period)).filter(Boolean);
    const out = [];
    for (let i = 1; i < isos.length; i++) {
      const a = Date.parse(isos[i - 1] + "T00:00:00Z");
      const b = Date.parse(isos[i] + "T00:00:00Z");
      if ((b - a) / 86400000 > 24) {
        const mid = new Date(a + 14 * 86400000);
        const half = mid.getUTCDate() <= 15 ? "前半" : "後半";
        out.push((mid.getUTCMonth() + 1) + "月" + half + "分");
      }
    }
    return out.filter((v, i) => out.indexOf(v) === i);
  }

  function quarterParts(period) {
    const m = String(period).match(/^(\d{4})-(\d)Q(?:\(([^)]+)\))?/);
    if (!m) return { text: String(period), chart: String(period) };
    const map = { 1: "1-3月", 2: "4-6月", 3: "7-9月", 4: "10-12月" };
    const span = m[3] && m[3].includes("月") ? m[3] : map[m[2]];
    return {
      text: m[1] + "年" + span,
      chart: m[1].slice(2) + "\n" + span,
    };
  }

  function forecastMeta(period) {
    const m = String(period).match(/^(\d{4})-(\d)Q(?:\((.+)\))?$/);
    if (!m) return { label: String(period), inner: "", date: "" };
    const date = (m[3] || "").match(/\d{4}-\d{2}-\d{2}/);
    return {
      label: m[2] + "Q" + m[1].slice(2),
      inner: m[3] || "",
      date: date ? date[0] : "",
      revised: (m[3] || "").includes("改定"),
    };
  }

  function splitRange(value) {
    const parts = String(value).split(/[〜～~]/).map((s) => s.trim()).filter(Boolean);
    return parts.map((p) => parseNumber(p));
  }

  function avgManYen(valueStr, unitStr) {
    const v = parseNumber(valueStr);
    const u = parseNumber(unitStr);
    if (v == null || !u) return null;
    const rounded = Math.round((v / u) * 100) / 10;
    return rounded;
  }

  function jpDate(iso) {
    const m = String(iso).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return iso;
    return m[1] + "年" + Number(m[2]) + "月" + Number(m[3]) + "日";
  }

  function formatUpdatedJst(iso) {
    if (!iso) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return jpDate(iso);
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const parts = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    const get = (type) => {
      const part = parts.find((item) => item.type === type);
      return part ? part.value : "";
    };
    let hour = get("hour");
    if (hour === "24") hour = "00";
    return get("year") + "年" + Number(get("month")) + "月" + Number(get("day")) + "日 "
      + String(Number(hour)) + ":" + get("minute");
  }

  function latestRetrieved(rows) {
    let best = "";
    rows.forEach((row) => {
      if (row && typeof row.retrieved === "string" && row.retrieved > best) best = row.retrieved;
    });
    return best;
  }

  function jijiDate(url) {
    const m = String(url).match(/(20\d{2})(\d{2})(\d{2})/);
    return m ? m[1] + "-" + m[2] + "-" + m[3] : "";
  }

  function hostBits(rows) {
    const bits = [];
    byPeriod(rows).forEach((r) => {
      const label = forecastMeta(r.period).label;
      let text = "";
      if (r.source_url.includes("emsnow.com")) text = label + "はEMSNowの転載";
      else if (r.source_url.includes("dramexchange.com")) text = label + "はDRAMeXchange";
      if (text && !bits.includes(text)) bits.push(text);
    });
    return bits;
  }

  function caption(text, links) {
    const extra = (links || []).map((l) =>
      '<a href="' + esc(l.href) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label) + "</a>"
    ).join(" ");
    return '<p class="caption">' + esc(text) + (extra ? " " + extra : "") + "</p>";
  }

  function pctSpan(text) {
    if (!text) return "—";
    const cls = text.startsWith("-") ? "neg" : text.startsWith("+") ? "pos" : "";
    return '<span class="' + cls + '">' + esc(text) + "</span>";
  }

  function kv(name, numsHtml, sub, stack) {
    return '<div class="row' + (stack ? " stack" : "") + '"><div class="name">' + esc(name) + '</div><div class="nums">' + numsHtml + "</div>"
      + (sub ? '<div class="sub">' + sub + "</div>" : "") + "</div>";
  }

  function card(title, inner) {
    return '<article class="card">' + (title ? "<h3>" + esc(title) + "</h3>" : "") + inner + "</article>";
  }

  function legend(items, shape) {
    return '<div class="legend">' + items.map((it, i) => {
      const name = typeof it === "string" ? it : it.name;
      const color = typeof it === "string" ? COLORS[i % COLORS.length] : it.color;
      return '<span><i class="' + (shape === "bar" ? "swatch-bar" : "") + '" style="background:' + color + '"></i>'
        + esc(name) + "</span>";
    }).join("") + "</div>";
  }

  function linkify(url, label) {
    if (!url) return "";
    return '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(label || "出典") + "</a>";
  }

  function niceScale(min, max) {
    if (!(max > min)) max = min + 1;
    let step = (max - min) / 4;
    const mag = 10 ** Math.floor(Math.log10(step));
    const norm = step / mag;
    step = (norm >= 7 ? 10 : norm >= 3.5 ? 5 : norm >= 1.5 ? 2 : 1) * mag;
    const build = (st) => {
      const dec = Math.min(8, Math.max(0, -Math.floor(Math.log10(st))) + 2);
      const round = (v) => Number(v.toFixed(dec));
      const niceMin = round(Math.floor((min + st * 1e-9) / st) * st);
      let niceMax = round(Math.ceil((max - st * 1e-9) / st) * st);
      if (niceMax <= niceMin) niceMax = round(niceMin + st);
      const n = Math.round((niceMax - niceMin) / st);
      const ticks = [];
      for (let i = 0; i <= n; i++) ticks.push(round(niceMin + i * st));
      return { min: niceMin, max: niceMax, ticks, step: st };
    };
    let scale = build(step);
    let guard = 0;
    while (scale.ticks.length > 6 && guard < 4) {
      step *= 2;
      scale = build(step);
      guard += 1;
    }
    return scale;
  }

  function fmtTick(v, kind) {
    const av = Math.abs(v);
    if (kind === "yen") {
      if (av >= 10000) {
        const man = v / 10000;
        const s = Math.abs(man - Math.round(man)) < 1e-6 ? String(Math.round(man)) : man.toFixed(1);
        return s + "万";
      }
      return Math.round(v).toLocaleString("ja-JP");
    }
    if (av >= 100 || kind === "int") return Math.round(v).toLocaleString("ja-JP");
    const r = Math.round(v * 10) / 10;
    return Math.abs(r - Math.round(r)) < 1e-6 ? String(Math.round(r)) : r.toFixed(1);
  }

  function fmtPoint(v, spec) {
    if (spec.kind === "pct") {
      const d = spec.decimals ?? 1;
      const body = v.toFixed(d);
      return (v > 0 ? "+" : "") + body + "%";
    }
    if (spec.kind === "yen") return Math.round(v).toLocaleString("ja-JP") + "円";
    const d = spec.decimals ?? 0;
    const body = d ? v.toFixed(d) : Math.round(v).toLocaleString("ja-JP");
    return body + (spec.suffix || "");
  }

  function drawChart(el, spec) {
    const labels = spec.labels;
    const series = spec.series.filter((s) => s.values.some((v) => v != null));
    const n = labels.length;
    if (!n || !series.length) {
      el.innerHTML = '<p class="note">表示できる数値がありません。</p>';
      return;
    }
    const vals = series.flatMap((s) => s.values.filter((v) => v != null));
    let min = Math.min.apply(null, vals);
    let max = Math.max.apply(null, vals);
    if (spec.floor0 || spec.include0) {
      min = Math.min(0, min);
      max = Math.max(0, max);
    }
    const span = max - min || 1;
    if (!spec.floor0) min -= span * 0.08;
    max += span * 0.1;
    const scale = niceScale(min, max);
    const twoLine = labels.some((l) => String(l).includes("\n"));
    const W = 360;
    const H = 220;
    const padL = 46;
    const padR = 10;
    const padT = spec.barLabels ? 18 : 14;
    const padB = twoLine ? 38 : 28;
    const x0 = padL;
    const x1 = W - padR;
    const y0 = padT;
    const y1 = H - padB;
    const yOf = (v) => y1 - (y1 - y0) * ((v - scale.min) / (scale.max - scale.min || 1));
    const xOf = (i) => (n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1));

    const parts = [];
    parts.push('<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(spec.aria || "チャート") + '">');
    parts.push('<title>' + esc(spec.aria || "") + "</title>");
    scale.ticks.forEach((t) => {
      const y = yOf(t);
      const strong = (spec.include0 || min < 0) && Math.abs(t) < 1e-6;
      parts.push('<line x1="' + x0 + '" x2="' + x1 + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1)
        + '" stroke="' + (strong ? "#b7b0a6" : "#ece7df") + '" stroke-width="' + (strong ? 1.25 : 1) + '"/>');
      parts.push('<text x="' + (x0 - 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#6a645c">'
        + esc(fmtTick(t, spec.kind === "yen" ? "yen" : spec.kind === "int" ? "int" : "num")) + "</text>");
    });
    if (spec.suffix) {
      parts.push('<text x="' + x1 + '" y="12" text-anchor="end" font-size="10" fill="#8a8378">' + esc(spec.suffix) + "</text>");
    }

    const showIdx = (function () {
      if (n <= 12) return labels.map((_, i) => i);
      const want = n > 16 ? 6 : 5;
      const set = new Set();
      for (let k = 0; k < want; k++) set.add(Math.round((k * (n - 1)) / (want - 1)));
      return Array.from(set).sort((a, b) => a - b);
    }());

    if (spec.type === "column") {
      const groupW = (x1 - x0) / n;
      const gap = series.length > 1 ? 3 : 0;
      const barW = Math.min(16, Math.max(4, (groupW * 0.7 - gap * (series.length - 1)) / series.length));
      const total = barW * series.length + gap * (series.length - 1);
      series.forEach((s, si) => {
        s.values.forEach((v, i) => {
          if (v == null) return;
          const cx = x0 + groupW * i + groupW / 2;
          const x = cx - total / 2 + si * (barW + gap);
          const base = yOf(0);
          const y = Math.min(base, yOf(v));
          const h = Math.abs(base - yOf(v));
          parts.push('<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1)
            + '" height="' + h.toFixed(1) + '" rx="2" fill="' + s.color + '"/>');
          if (spec.barLabels) {
            const labelY = v < 0 ? yOf(v) + 11 : y - 4;
            parts.push('<text x="' + (x + barW / 2).toFixed(1) + '" y="' + labelY.toFixed(1)
              + '" text-anchor="middle" font-size="10" fill="#3f3a34">' + esc(String(s.raw[i])) + "</text>");
          }
          const tip = labels[i].replace("\n", " ") + " " + s.name + " " + fmtPoint(v, spec);
          parts.push('<rect x="' + x.toFixed(1) + '" y="' + y0 + '" width="' + barW.toFixed(1)
            + '" height="' + (y1 - y0) + '" fill="transparent" data-tip="' + esc(tip) + '"/>');
        });
      });
      labels.forEach((label, i) => {
        const x = x0 + groupW * i + groupW / 2;
        drawXLabel(parts, label, x, y1, "middle");
      });
    } else {
      series.forEach((s) => {
        const pts = [];
        s.values.forEach((v, i) => {
          if (v == null) return;
          pts.push({ i, x: xOf(i), y: yOf(v), v });
        });
        let d = "";
        pts.forEach((p, k) => {
          const cmd = k > 0 && p.i === pts[k - 1].i + 1 ? "L" : "M";
          d += cmd + p.x.toFixed(1) + "," + p.y.toFixed(1);
        });
        parts.push('<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
        const dots = n <= 24;
        pts.forEach((p, k) => {
          const last = k === pts.length - 1;
          if (dots || last) {
            parts.push('<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (last ? 3.2 : 2.2)
              + '" fill="' + s.color + '"/>');
          }
          const tip = String(labels[p.i]).replace("\n", " ") + " " + s.name + " " + fmtPoint(p.v, spec);
          parts.push('<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="11" fill="transparent" data-tip="' + esc(tip) + '"/>');
        });
      });
      showIdx.forEach((i) => {
        const anchor = i === 0 ? "start" : i === n - 1 ? "end" : "middle";
        drawXLabel(parts, labels[i], xOf(i), y1, anchor);
      });
    }
    parts.push("</svg>");
    el.innerHTML = parts.join("");
    el.dataset.values = series.map((s) => s.values.map((v) => (v == null ? "" : v)).join(",")).join("|");
    bindTips(el);
  }

  function drawXLabel(parts, label, x, y1, anchor) {
    const lines = String(label).split("\n");
    lines.forEach((line, li) => {
      parts.push('<text x="' + x.toFixed(1) + '" y="' + (y1 + 14 + li * 12) + '" text-anchor="' + (anchor || "middle") + '" font-size="10" fill="#6a645c">'
        + esc(line) + "</text>");
    });
  }

  function bindTips(el) {
    el.querySelectorAll("[data-tip]").forEach((node) => {
      const show = () => {
        let tip = el.querySelector(".tip");
        if (!tip) {
          tip = document.createElement("div");
          tip.className = "tip";
          el.appendChild(tip);
        }
        tip.textContent = node.getAttribute("data-tip");
        tip.hidden = false;
        const box = el.getBoundingClientRect();
        const c = node.getBoundingClientRect();
        const left = c.left + c.width / 2 - box.left;
        tip.style.left = Math.max(48, Math.min(box.width - 48, left)) + "px";
        tip.style.top = (c.top + c.height / 2 - box.top) + "px";
      };
      node.addEventListener("pointerenter", show);
      node.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        show();
      });
    });
  }

  function findPeriod(rows, period) {
    return rows.find((r) => r.period === period);
  }

  // 一部だけ先に公表された期間の行は renderExtra で出典付きで表示する。
  // 同じ表に含まれる別の系列（月別の内訳など）には影響させない。
  function completeSeries(rows, names) {
    const required = new Set(names);
    const found = new Map();
    for (const r of rows) {
      if (!required.has(r.metric)) continue;
      if (!found.has(r.period)) found.set(r.period, new Set());
      found.get(r.period).add(r.metric);
    }
    return rows.filter((r) => !required.has(r.metric) || found.get(r.period).size === required.size);
  }

  function render(data, updatedAt) {
    const memory = ["DDR5-6000", "DDR4-3200"].reduce((rows, type) =>
      completeSeries(rows, ["最安値", "平均値"].map((name) => type + " 16GB×2枚組 " + name)), sec(data, 1));
    const dram = sec(data, 2);
    const nand = sec(data, 3);
    const forecast = data.filter((r) => r.section.startsWith("4. ")
      || /^(?:従来型DRAM|NAND Flash)契約価格 前期比 予測[（(]/.test(r.metric));
    const pcM = completeSeries(sec(data, 5), [
      "国内PC出荷台数", "国内PC出荷台数 前年比(前年同月=100)",
      "国内PC出荷金額", "国内PC出荷金額 前年比(前年同月=100)",
    ]);
    const pcQ = completeSeries(sec(data, 6), [
      "国内PC出荷台数(JEITA 暦四半期)", "国内PC出荷台数 前年比(前年同期=100)",
      "国内PC出荷金額", "国内PC出荷金額 前年比(前年同期=100)",
    ]);
    const world = sec(data, 7);
    const ranking = sec(data, 8).sort(newestFirst);
    const bcn = ranking.filter((r) => r.period === ranking[0].period);
    const cam = completeSeries(sec(data, 9), [
      "デジタルカメラ総出荷台数(世界)", "デジタルカメラ総出荷 前年同月比(前年同月=100)",
      "デジタルカメラ日本向け出荷台数", "デジタルカメラ日本向け 前年同月比(前年同月=100)",
    ]);
    const printer = sec(data, 10);
    const car = sec(data, 11);

    const dates = retrievedOf(data).split("、").sort();
    const headerDate = dates.length > 2
      ? jpDate(dates[0]) + "〜" + jpDate(dates[dates.length - 1])
      : dates.map(jpDate).join("、");
    const updatedIso = updatedAt || latestRetrieved(data);

    const panels = [
      renderPoints(pcM, memory, nand, cam),
      renderMemory(memory, dram, nand, forecast),
      renderPc(pcM, pcQ, bcn),
      renderWorld(world, pcQ),
      renderCamera(cam),
      renderPrinter(printer),
      renderCar(car),
    ];
    const extra = renderExtra(data);
    const html = [
      renderHero(headerDate, updatedIso, formatUpdatedJst(updatedIso)),
      renderToc(Boolean(extra)),
      ...panels,
      extra,
      renderMissing(),
      renderSources(data),
      '<footer class="footer" id="count"></footer>',
    ].join("");
    $("app").innerHTML = html;
    drawMemory();
    drawPc("units");
    drawWorld();
    drawCamera();
    drawCar();
    bindPc();
    reportCoverage(data);
  }

  function renderHero(headerDate, updatedIso, updatedLabel) {
    const updatedHtml = updatedLabel
      ? '<p class="updated">最終更新: <time datetime="' + esc(updatedIso) + '">' + esc(updatedLabel) + "</time>（日本時間）</p>"
      : "";
    return '<header class="hero"><img class="hero-mark" src="icons/apple-touch-icon.png" alt="" width="52" height="52">'
      + '<div><p class="kicker">公開データ</p><h1>市場ダッシュボード</h1></div></header>'
      + '<p class="summary">PC・カメラ・プリンター・車載・メモリ。数値は出典の表記のまま転記し、取得日は'
      + esc(headerDate) + "（日本時間）です。</p>"
      + updatedHtml;
  }

  function renderToc(hasExtra) {
    const items = [
      ["pts", "今月のポイント"],
      ...(hasExtra ? [["extra", "追加データ"]] : []),
      ["mem", "メモリ価格"],
      ["pc", "国内PC"],
      ["world", "世界と日本"],
      ["cam", "カメラ"],
      ["prt", "プリンター"],
      ["car", "車載"],
      ["miss", "未取得"],
      ["src", "出典"],
    ];
    return '<nav class="toc">' + items.map(([id, label]) =>
      '<a href="#' + id + '">' + esc(label) + "</a>"
    ).join("") + "</nav>";
  }

  function renderPoints(pcM, memory, nand, cam) {
    const units = byPeriod(metric(pcM, "国内PC出荷台数"));
    const unitY = byPeriod(metric(pcM, "国内PC出荷台数 前年比(前年同月=100)"));
    const values = byPeriod(metric(pcM, "国内PC出荷金額"));
    const valueY = byPeriod(metric(pcM, "国内PC出荷金額 前年比(前年同月=100)"));
    useAll(units); useAll(unitY); useAll(values); useAll(valueY);
    const last = units[units.length - 1];
    const prev = units[units.length - 2];
    const u = findPeriod(units, last.period);
    const uy = findPeriod(unitY, last.period);
    const v = findPeriod(values, last.period);
    const vy = findPeriod(valueY, last.period);
    const pu = findPeriod(units, prev.period);
    const puy = findPeriod(unitY, prev.period);
    const pv = findPeriod(values, prev.period);
    const pvy = findPeriod(valueY, prev.period);
    const pcBody = monthNum(last.period) + "月の国内PC出荷は" + u.value + "千台で、前年同月の" + uy.value
      + "%。出荷金額は" + v.value + "億円で" + vy.value + "%。" + monthNum(prev.period) + "月は"
      + pu.value + "千台（" + puy.value + "%）、" + pv.value + "億円（" + pvy.value + "%）だった。";
    const pcSrc = "出典: JEITA " + ymPair(last.period, prev.period) + "（取得 " + retrievedOf([u, pu]) + "）";

    const d5 = byPeriod(metric(memory, "DDR5-6000 16GB×2枚組 最安値"));
    useAll(d5);
    useAll(metric(memory, "DDR5-6000 16GB×2枚組 平均値"));
    useAll(metric(memory, "DDR4-3200 16GB×2枚組 最安値"));
    useAll(metric(memory, "DDR4-3200 16GB×2枚組 平均値"));
    const first = d5[0];
    const latest = d5[d5.length - 1];
    const previous = d5[d5.length - 2];
    const dirs = byPeriod(metric(nand, "NAND Flash ウエハー契約価格(全製品) 前月比方向"));
    useAll(dirs);
    const trend = dirs.slice(-2).reverse();
    const trendText = trend.map((r) => ym(r.period) + "は「" + splitAnnotated(r.value).main + "」").join("、");
    const memBody = "秋葉原のDDR5-6000 16GB×2枚組の最安値は" + surveyLabel(latest.period, false) + "が"
      + latest.value + "円（前回" + previous.value + "円、" + surveyLabel(first.period, false) + first.value
      + "円）。" + (trendText ? "NANDウエハー契約価格の前月比は、" + trendText + "。" : "");
    const memSrc = "出典: AKIBA PC Hotline! 調査日終了 " + isoIn(latest.period)
      + (trend.length ? "、TrendForce" : "") + "（取得 " + retrievedOf([latest, ...trend]) + "）";

    const worldU = byPeriod(metric(cam, "デジタルカメラ総出荷台数(世界)"));
    const worldY = byPeriod(metric(cam, "デジタルカメラ総出荷 前年同月比(前年同月=100)"));
    const jpU = byPeriod(metric(cam, "デジタルカメラ日本向け出荷台数"));
    const jpY = byPeriod(metric(cam, "デジタルカメラ日本向け 前年同月比(前年同月=100)"));
    useAll(worldU); useAll(worldY); useAll(jpU); useAll(jpY);
    const cLast = worldU[worldU.length - 1];
    const cPrev = worldU[worldU.length - 2];
    const camBody = monthNum(cLast.period) + "月のデジタルカメラ世界出荷は" + findPeriod(worldU, cLast.period).value
      + "台で、前年同月の" + findPeriod(worldY, cLast.period).value + "%。日本向けは"
      + findPeriod(jpU, cLast.period).value + "台で" + findPeriod(jpY, cLast.period).value + "%。"
      + monthNum(cPrev.period) + "月は世界が" + findPeriod(worldY, cPrev.period).value + "%、日本向けが"
      + findPeriod(jpY, cPrev.period).value + "%だった。";
    const camSrc = "出典: CIPA " + ymPair(cLast.period, cPrev.period) + "（" + cameraDate(cLast) + "取得 " + cLast.retrieved + "）";

    return '<section class="section" id="pts"><h2>今月のポイント</h2>'
      + '<p class="intro">直近の発表と、その前の期間を並べただけの事実です。</p>'
      + point("国内PC", pcBody, pcSrc)
      + point("メモリ", memBody, memSrc)
      + point("カメラ", camBody, camSrc)
      + "</section>";
  }

  function point(lead, body, src) {
    return '<article class="point"><p class="lead">' + esc(lead) + '</p><p class="point-body">' + esc(body)
      + '</p><p class="point-src">' + esc(src) + "</p></article>";
  }

  // 同一四半期は公表日が最も新しい予測を描く。旧予測と日付付きの追記は追加データに残す。
  function latestForecasts(rows, name) {
    const best = new Map();
    for (const row of rows) {
      if (row.metric !== name && !row.metric.startsWith(name + "（") && !row.metric.startsWith(name + "(")) continue;
      if (row.unit !== "%" || !/^\d{4}-[1-4]Q/.test(row.period)) continue;
      const quarter = dateKey(row.period);
      const prev = best.get(quarter);
      const published = (r) => forecastMeta(r.period).date || r.retrieved;
      if (!prev || published(row) > published(prev)
          || (published(row) === published(prev) && row.retrieved > prev.retrieved)) best.set(quarter, row);
    }
    const selected = byPeriod([...best.values()]);
    useAll(selected.filter((r) => r.section.startsWith("4. ")));
    return selected;
  }

  function forecastCaption(rows) {
    const links = rows.map((r) => {
      const meta = forecastMeta(r.period);
      return { href: r.source_url, label: meta.label + (meta.date ? "（" + meta.date + "）" : "") };
    });
    return caption("出典: TrendForce。各四半期の最新の予測値です。取得 " + retrievedOf(rows) + "。", links);
  }

  let memoryModel = null;
  function renderMemory(memory, dram, nand, forecast) {
    const d5min = byPeriod(metric(memory, "DDR5-6000 16GB×2枚組 最安値"));
    const d5avg = byPeriod(metric(memory, "DDR5-6000 16GB×2枚組 平均値"));
    const d4min = byPeriod(metric(memory, "DDR4-3200 16GB×2枚組 最安値"));
    const d4avg = byPeriod(metric(memory, "DDR4-3200 16GB×2枚組 平均値"));
    const gap = missingHalves(d5min);
    const gapText = gap.length ? "、" + gap.join("、") + "は未取得" : "";
    const retailCap = "出典: AKIBA PC Hotline! 相場調査 " + surveyLabel(d5min[0].period, true) + "〜"
      + surveyLabel(d5min[d5min.length - 1].period, false) + "（調査日の終了日で表示" + gapText + "）。取得 "
      + retrievedOf(d5min);
    const retailLink = [{ href: d5min[d5min.length - 1].source_url, label: "最新の調査" }];

    const dramF = latestForecasts(forecast, "従来型DRAM契約価格 前期比 予測");
    const nandF = latestForecasts(forecast, "NAND Flash契約価格 前期比 予測");
    const hosts = hostBits(dramF.concat(nandF));
    const hostNote = hosts.length ? hosts.join("、") + "。" : "";

    memoryModel = { d5min, d5avg, d4min, d4avg, dramF, nandF };

    const priceRows = dram.concat(nand.filter((r) => !r.metric.includes("前月比方向")));
    const groups = [
      ["DRAMスポット", dram.filter((r) => r.metric.includes("スポット"))],
      ["DRAM契約", dram.filter((r) => r.metric.includes("契約") && !r.metric.includes("スポット"))],
      ["NANDスポット", nand.filter((r) => r.metric.includes("スポット"))],
      ["クライアントSSD契約", nand.filter((r) => r.metric.includes("SSD") && !r.metric.includes("スポット"))],
    ];
    const table = groups.map(([name, rows]) => {
      if (!rows.length) return "";
      rows.sort(newestFirst);
      return '<p class="group-label">' + esc(name) + "</p><div class=\"rows\">" + rows.map((r) => {
        use(r);
        const pct = noteToPercent(r.unit);
        const unitName = r.unit.split(/[(（]/)[0].trim();
        return kv(r.metric, esc(r.value) + " " + esc(unitName) + " " + pctSpan(pct), esc(r.period) + " " + linkify(r.source_url), true);
      }).join("") + "</div>";
    }).join("");

    const rev = byPeriod(metric(forecast, "世界DRAM業界売上 前期比"));
    useAll(rev);
    const dirs = byPeriod(metric(nand, "NAND Flash ウエハー契約価格(全製品) 前月比方向"));
    const revText = "DRAMの世界売上（前期比）: " + rev.map((r) => r.period + " " + r.value).join("、") + "。";
    const dirText = "NANDウエハー契約価格（全製品）: " + dirs.map((r) => r.period + " " + r.value).join("、") + "。";
    const revLinks = rev.map((r) => linkify(r.source_url, r.period)).join(" ");
    const dirLinks = dirs.map((r) => linkify(r.source_url, r.period)).join(" ");

    const notes = dramF.concat(nandF).filter((r) => /改定|時点/.test(r.period)).map((r) => {
      const meta = forecastMeta(r.period);
      return meta.label + "（" + (r.metric.startsWith("NAND") ? "NAND" : "DRAM") + "）: " + meta.inner;
    });

    return '<section class="section" id="mem"><h2>メモリ価格</h2>'
      + legend(["最安値", "平均値"])
      + card("DDR5-6000 16GB×2枚組（秋葉原店頭・円・税込）",
        statLine(d5min, d5avg, "円") + '<div class="chart" id="chart-d5"></div>' + caption(retailCap, retailLink))
      + card("DDR4-3200 16GB×2枚組（秋葉原店頭・円・税込）",
        statLine(d4min, d4avg, "円") + '<div class="chart" id="chart-d4"></div>' + caption(retailCap, [{ href: d4min[d4min.length - 1].source_url, label: "最新の調査" }]))
      + legend(["予測の下限", "予測の上限"], "bar")
      + card("従来型DRAM 契約価格の前期比予測（%）",
        '<div class="chart" id="chart-dram-f"></div>' + forecastCaption(dramF))
      + card("NAND Flash 契約価格の前期比予測（%）",
        '<div class="chart" id="chart-nand-f"></div>' + forecastCaption(nandF))
      + (hostNote ? '<p class="note">' + esc(hostNote) + "</p>" : "")
      + (notes.length ? '<p class="note">期間の注記（棒グラフは改定後の値）: ' + esc(notes.join(" ／ ")) + "</p>" : "")
      + card("TrendForce公開価格表", table
        + caption("TrendForceのDRAM・NAND公開価格と、同社の公表値を引用した日次報道を掲載しています。各行のリンクから出典を確認できます（取得 " + retrievedOf(priceRows) + "）。", [
          { href: "https://www.trendforce.com/price/dram/dram_spot", label: "DRAM" },
          { href: "https://www.trendforce.com/price/flash/flash_spot", label: "NAND" },
        ])
        + '<p class="note">' + esc(revText) + " " + revLinks + "</p>"
        + '<p class="note">' + esc(dirText) + " " + dirLinks + "</p>")
      + "</section>";
  }

  function statLine(minRows, avgRows, unit) {
    const a = minRows[minRows.length - 1];
    const b = avgRows[avgRows.length - 1];
    return '<p class="stat">直近 ' + esc(surveyLabel(a.period, true)) + "　最安値 <b>" + esc(a.value) + unit
      + "</b>　平均値 <b>" + esc(b.value) + unit + "</b></p>";
  }

  function seriesPair(minRows, avgRows) {
    const labels = minRows.map((r) => {
      const iso = isoIn(r.period);
      return iso ? iso.slice(5).replace("-", "/") : r.period;
    });
    const mapAvg = new Map(avgRows.map((r) => [dateKey(r.period), parseNumber(r.value)]));
    return {
      labels,
      series: [
        { name: "最安値", color: COLORS[0], values: minRows.map((r) => parseNumber(r.value)) },
        { name: "平均値", color: COLORS[1], values: minRows.map((r) => mapAvg.get(dateKey(r.period)) ?? null) },
      ],
    };
  }

  function forecastSeries(rows) {
    const ordered = byPeriod(rows);
    const labels = ordered.map((r) => forecastMeta(r.period).label);
    const lows = [];
    const highs = [];
    const rawL = [];
    const rawH = [];
    ordered.forEach((r) => {
      const parts = String(r.value).split(/[〜～~]/).map((s) => s.trim());
      lows.push(parseNumber(parts[0]));
      highs.push(parts[1] ? parseNumber(parts[1]) : null);
      rawL.push(parts[0]);
      rawH.push(parts[1] || "");
    });
    const series = [{ name: "予測の下限", color: COLORS[0], values: lows, raw: rawL }];
    if (highs.some((v) => v != null)) series.push({ name: "予測の上限", color: COLORS[1], values: highs, raw: rawH });
    return { labels, series };
  }

  function drawMemory() {
    const m = memoryModel;
    const a = seriesPair(m.d5min, m.d5avg);
    const b = seriesPair(m.d4min, m.d4avg);
    drawChart($("chart-d5"), Object.assign({ type: "line", kind: "yen", floor0: true, suffix: "円", aria: "DDR5最安値と平均値" }, a));
    drawChart($("chart-d4"), Object.assign({ type: "line", kind: "yen", floor0: true, suffix: "円", aria: "DDR4最安値と平均値" }, b));
    const fd = forecastSeries(m.dramF);
    const fn = forecastSeries(m.nandF);
    drawChart($("chart-dram-f"), Object.assign({ type: "column", kind: "int", floor0: true, suffix: "%", barLabels: true, aria: "DRAM契約価格の前期比予測" }, fd));
    drawChart($("chart-nand-f"), Object.assign({ type: "column", kind: "int", floor0: true, suffix: "%", barLabels: true, aria: "NAND契約価格の前期比予測" }, fn));
  }

  let pcModel = null;
  function renderPc(pcM, pcQ, bcn) {
    const units = byPeriod(metric(pcM, "国内PC出荷台数"));
    const unitY = byPeriod(metric(pcM, "国内PC出荷台数 前年比(前年同月=100)"));
    const values = byPeriod(metric(pcM, "国内PC出荷金額"));
    const valueY = byPeriod(metric(pcM, "国内PC出荷金額 前年比(前年同月=100)"));
    const prices = units.map((r) => {
      const val = findPeriod(values, r.period);
      return { period: r.period, value: avgManYen(val.value, r.value), retrieved: r.retrieved };
    });
    pcModel = {
      units, unitY, values, valueY, prices,
      range: ym(units[0].period) + "〜" + ym(units[units.length - 1].period),
      retrieved: retrievedOf(units),
      source: units[units.length - 1].source_url,
    };

    const qUnits = byPeriod(metric(pcQ, "国内PC出荷台数(JEITA 暦四半期)"));
    const qUnitY = byPeriod(metric(pcQ, "国内PC出荷台数 前年比(前年同期=100)"));
    const qValues = byPeriod(metric(pcQ, "国内PC出荷金額"));
    const qValueY = byPeriod(metric(pcQ, "国内PC出荷金額 前年比(前年同期=100)"));
    useAll(qUnits); useAll(qUnitY); useAll(qValues); useAll(qValueY);
    const quarters = qUnits.map((r) => {
      const y = findPeriod(qUnitY, r.period);
      const v = findPeriod(qValues, r.period);
      const vy = findPeriod(qValueY, r.period);
      return kv(
        quarterParts(r.period).text,
        esc(r.value) + "千台 " + pctSpan(asChangePct(y.value, y.metric))
          + "<br>" + esc(v.value) + "億円 " + pctSpan(asChangePct(vy.value, vy.metric))
      );
    }).join("");

    // 内訳と月次合計は同じ対象月だけを組み合わせる。未掲載の項目は補わない。
    const detailCards = units.slice().reverse().map((total) => {
      const period = total.period;
      const prefix = "国内PC出荷 " + ym(period) + " ";
      const parts = [["デスクトップ", "デスクトップ台数"], ["ノート型", "ノート型台数"]]
        .map(([label, suffix]) => [label, findPeriod(metric(pcQ, prefix + suffix), period)])
        .filter(([, row]) => row);
      if (!parts.length) return "";
      const uY = findPeriod(unitY, period);
      const v = findPeriod(values, period);
      const vY = findPeriod(valueY, period);
      const sum = kv("合計", esc(total.value) + "千台 " + pctSpan(asChangePct(uY.value, uY.metric))
        + "<br>" + esc(v.value) + "億円 " + pctSpan(asChangePct(vY.value, vY.metric)));
      const body = parts.map(([label, row]) => {
        use(row);
        const value = splitAnnotated(row.value);
        return kv(label, esc(value.main) + esc(row.unit) + " " + pctSpan(noteToPercent(value.note)));
      }).join("");
      return card(ym(period) + "の内訳（JEITA）", '<div class="rows">' + sum + body + "</div>"
        + caption("合計は月次の公表値です。取得 " + total.retrieved + "。", [{href: total.source_url, label: "JEITA"}]));
    }).join("");

    const ranks = bcn.slice().sort((a, b) => a.metric.localeCompare(b.metric, "ja"));
    useAll(ranks);
    const range = (function () {
      const m = String(ranks[0].period).match(/(\d{4})-(\d{2})\((\d+)\/(\d+)-(\d+)\/(\d+)\)/);
      if (!m) return ranks[0].period;
      const pad = (n) => String(n).padStart(2, "0");
      return m[1] + "-" + pad(m[3]) + "-" + pad(m[4]) + "〜" + pad(m[5]) + "-" + pad(m[6]);
    }());
    const rankHtml = ranks.map((r) => {
      const rank = (r.metric.match(/(\d+)位/) || [])[1] || "";
      const parts = r.value.match(/^(\S+)\s+(.+)$/);
      const maker = parts ? parts[1] : r.value;
      const model = parts ? parts[2] : "";
      return kv(rank + "位 " + maker, "", esc(model));
    }).join("");

    const buttons = [
      ["units", "出荷台数"],
      ["yoy", "前年同月比"],
      ["value", "出荷金額"],
      ["price", "平均単価"],
    ].map(([key, label]) =>
      '<button type="button" data-metric="' + key + '" aria-pressed="' + (key === "units" ? "true" : "false") + '">' + label + "</button>"
    ).join("");

    return '<section class="section" id="pc"><h2>国内PC出荷</h2>'
      + '<div class="seg" role="radiogroup" aria-label="国内PC出荷の指標">' + buttons + "</div>"
      + '<article class="card"><h3 id="pc-title"></h3><p class="stat" id="pc-stat"></p><div class="chart" id="chart-pc"></div><p class="caption" id="pc-caption"></p></article>'
      + card("暦四半期（JEITA）", '<div class="rows">' + quarters + "</div>"
        + caption("台数・金額は公表値。前年比は公表の前年比（前年=100）から100を引いた増減率。取得 " + retrievedOf(qUnits) + "。", [
          { href: qUnits[qUnits.length - 1].source_url, label: "直近四半期" },
        ]))
      + detailCards
      + '<p class="note">JEITAは年度ごとに調査対象企業が更新されるため、過去月の値と前年比が一致しない月があります（例: 2025年3月）。各月の公表値をそのまま使っています。表の前年比は公表の前年比（前年=100）から100を引いた増減率です。</p>'
      + card("BCN ノートPC月間ランキング（" + ym(ranks[0].period) + "）", '<div class="rows">' + rankHtml + "</div>"
        + caption("出典: BCN＋R BCNランキング ノートPC月間売れ筋（集計 " + range + "、取得 " + ranks[0].retrieved + "）。順位のみ公開で、台数とシェアは非公開です。", [
          { href: ranks[0].source_url, label: "BCNランキング" },
        ]))
      + "</section>";
  }

  function pcSpec(key) {
    const m = pcModel;
    const labels = m.units.map((r) => r.period.slice(2, 4) + "/" + r.period.slice(5, 7));
    const meta = {
      units: {
        name: "出荷台数",
        note: "月次の出荷台数（千台）。",
        suffix: "千台",
        kind: "int",
        floor0: true,
        decimals: 0,
        values: m.units.map((r) => parseNumber(r.value)),
        last: m.units[m.units.length - 1].value + "千台",
      },
      yoy: {
        name: "前年同月比",
        note: "前年同月比（%）は、公表された前年比（前年同月=100）から100を引いた増減率。",
        suffix: "%",
        kind: "pct",
        include0: true,
        decimals: 1,
        values: m.unitY.map((r) => parseNumber(asChangePct(r.value, r.metric))),
        last: asChangePct(m.unitY[m.unitY.length - 1].value, m.unitY[0].metric),
      },
      value: {
        name: "出荷金額",
        note: "月次の出荷金額（億円）。",
        suffix: "億円",
        kind: "int",
        floor0: true,
        decimals: 0,
        values: m.values.map((r) => parseNumber(r.value)),
        last: m.values[m.values.length - 1].value + "億円",
      },
      price: {
        name: "平均単価",
        note: "平均単価（万円）は出荷金額÷出荷台数をJEITAの公表値から算出。",
        suffix: "万円",
        kind: "num",
        floor0: true,
        decimals: 1,
        values: m.prices.map((r) => r.value),
        last: m.prices[m.prices.length - 1].value.toFixed(1) + "万円",
      },
    }[key];
    return { labels, meta };
  }

  function drawPc(key) {
    const { labels, meta } = pcSpec(key);
    $("pc-title").textContent = "国内PC出荷の月次推移・" + meta.name + "（JEITA）";
    const lastPeriod = pcModel.units[pcModel.units.length - 1].period;
    $("pc-stat").innerHTML = "直近 " + esc(ym(lastPeriod)) + "　<b>" + esc(meta.last) + "</b>";
    $("pc-caption").innerHTML = esc("出典: JEITA パーソナルコンピュータ国内出荷実績 " + pcModel.range + "（" + pcModel.retrieved + "取得）。" + meta.note)
      + ' <a href="' + esc(pcModel.source) + '" target="_blank" rel="noopener noreferrer">直近月</a>';
    document.querySelectorAll(".seg button").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.dataset.metric === key ? "true" : "false");
    });
    drawChart($("chart-pc"), {
      type: "line",
      labels,
      series: [{ name: meta.name, color: COLORS[0], values: meta.values }],
      kind: meta.kind,
      floor0: !!meta.floor0,
      include0: !!meta.include0,
      suffix: meta.suffix,
      decimals: meta.decimals,
      aria: "国内PC出荷の" + meta.name,
    });
  }

  function bindPc() {
    const group = document.querySelector(".seg");
    group.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => drawPc(btn.dataset.metric));
    });
    group.addEventListener("keydown", (e) => {
      const buttons = Array.from(group.querySelectorAll("button"));
      const i = buttons.indexOf(document.activeElement);
      if (i < 0) return;
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const next = buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
      next.focus();
      next.click();
    });
  }

  let worldModel = null;
  function renderWorld(world, pcQ) {
    const idcU = byPeriod(world.filter((r) => r.metric.startsWith("世界PC出荷台数(IDC")));
    const idcY = byPeriod(world.filter((r) => r.metric.startsWith("世界PC出荷台数 前年同期比(IDC")));
    const gU = metric(world, "世界PC出荷台数(Gartner)");
    const gY = metric(world, "世界PC出荷台数 前年同期比(Gartner)");
    const oU = metric(world, "世界PC出荷台数(Omdia)");
    const oY = metric(world, "世界PC出荷台数 前年同期比(Omdia)");
    useAll(idcU); useAll(idcY);
    const jU = byPeriod(metric(pcQ, "国内PC出荷台数(JEITA 暦四半期)"));
    const jY = byPeriod(metric(pcQ, "国内PC出荷台数 前年比(前年同期=100)"));
    worldModel = { idcU, idcY, jU, jY };

    const rev = idcY.find((r) => r.metric.includes("速報"));
    let revSentence = "";
    if (rev) {
      const found = rev.metric.match(/速報\s*(\d+)\/(\d+)は\s*([+-]?\d+(?:\.\d+)?)[\s\S]*?(\d+)\/(\d+)に\s*([+-]?\d+(?:\.\d+)?)/);
      if (found) {
        const pad = (n) => String(n).padStart(2, "0");
        revSentence = quarterParts(rev.period).text + "のIDCは" + pad(found[4]) + "-" + pad(found[5])
          + "の改定値（" + found[6] + "%、" + pad(found[1]) + "-" + pad(found[2]) + "の速報は" + found[3] + "%）。";
      }
    }
    const cap = "出典: IDC 世界PC出荷、JEITA 国内出荷（暦四半期）。取得 "
      + retrievedOf(idcY) + "。" + revSentence;

    const compare = idcU.map((r) => {
      const y = findPeriod(idcY, r.period);
      const ju = jU.find((row) => dateKey(row.period) === dateKey(r.period));
      const jy = jY.find((row) => dateKey(row.period) === dateKey(r.period));
      return kv(
        quarterParts(r.period).text,
        "世界 " + esc(r.value) + "百万台 " + (y ? pctSpan(asChangePct(y.value, y.metric)) : "")
          + "<br>日本 " + (ju && jy ? esc(ju.value) + "千台 " + pctSpan(asChangePct(jy.value, jy.metric)) : "未取得")
      );
    }).join("");

    const providers = [["IDC", idcU, idcY], ["Gartner", gU, gY], ["Omdia", oU, oY]];
    const periods = [...new Set(byPeriod(gU.concat(oU)).map((r) => r.period))].reverse();
    const cross = periods.map((p) => {
      const rows = providers.map(([label, units, growth]) => {
        const u = use(findPeriod(units, p));
        if (!u) return "";
        const y = use(findPeriod(growth, p));
        return kv(label, esc(u.value) + "百万台 " + (y ? pctSpan(asChangePct(y.value, y.metric)) : ""),
          linkify(u.source_url, "出典"));
      }).join("");
      return card(quarterParts(p).text + "の世界出荷", '<div class="rows">' + rows + "</div>");
    }).join("");

    const links = [];
    idcY.forEach((r) => {
      if (!links.some((l) => l.href === r.source_url)) links.push({ href: r.source_url, label: quarterParts(r.period).text });
    });

    return '<section class="section" id="world"><h2>日本と世界のPC出荷</h2>'
      + card("PC出荷台数の前年同期比（世界と日本・%）",
        legend(["世界（IDC）", "日本（JEITA）"]) + '<div class="chart" id="chart-world"></div>' + caption(cap, links))
      + card("台数の対照", '<div class="rows">' + compare + "</div>"
        + '<p class="note">IDCは全世界のPC、JEITAは会員企業の国内出荷で、集計範囲が違います。台数どうしは比べず、前年同期比の動きを並べています。</p>')
      + cross
      + "</section>";
  }

  function drawWorld() {
    const { idcY, jY } = worldModel;
    const labels = idcY.map((r) => quarterParts(r.period).chart);
    const jMap = new Map(jY.map((r) => [dateKey(r.period), parseNumber(asChangePct(r.value, r.metric))]));
    drawChart($("chart-world"), {
      type: "line",
      labels,
      series: [
        { name: "世界（IDC）", color: COLORS[0], values: idcY.map((r) => parseNumber(asChangePct(r.value, r.metric))) },
        { name: "日本（JEITA）", color: COLORS[1], values: idcY.map((r) => jMap.get(dateKey(r.period)) ?? null) },
      ],
      kind: "pct",
      include0: true,
      decimals: 1,
      suffix: "%",
      aria: "PC出荷台数の前年同期比、世界と日本",
    });
  }

  function renderCamera(cam) {
    const worldU = byPeriod(metric(cam, "デジタルカメラ総出荷台数(世界)"));
    const worldY = byPeriod(metric(cam, "デジタルカメラ総出荷 前年同月比(前年同月=100)"));
    const jpU = byPeriod(metric(cam, "デジタルカメラ日本向け出荷台数"));
    const jpY = byPeriod(metric(cam, "デジタルカメラ日本向け 前年同月比(前年同月=100)"));
    window.__cam = { worldY, jpY };
    const rows = worldU.map((r) => {
      const wy = findPeriod(worldY, r.period);
      const ju = findPeriod(jpU, r.period);
      const jy = findPeriod(jpY, r.period);
      return kv(
        monthNum(r.period) + "月",
        "世界 " + esc(r.value) + "台 " + pctSpan(asChangePct(wy.value, wy.metric))
          + "<br>日本 " + esc(ju.value) + "台 " + pctSpan(asChangePct(jy.value, jy.metric))
      );
    }).join("");
    const cap = "出典: CIPA デジタルカメラ生産出荷実績表 " + ym(worldU[0].period) + "〜" + ym(worldU[worldU.length - 1].period)
      + "（" + cameraDate(worldU.at(-1)) + "取得 " + retrievedOf(worldU)
      + "）。前年同月比は公表の前年同月比（前年=100）から100を引いた増減率。2026年1月から集計対象が1社増えています。";
    return '<section class="section" id="cam"><h2>カメラ</h2>'
      + card("デジタルカメラ出荷の前年同月比（世界と日本向け・%）",
        legend(["世界（総出荷）", "日本向け"]) + '<div class="chart" id="chart-cam"></div>'
        + caption(cap, [{ href: worldU[worldU.length - 1].source_url, label: "直近月の統計" }])
        + '<p class="note">日本向け以外、中国向け、レンズ交換式、ミラーレス、レンズ一体型、および累計は data.json に行がないため載せていません。</p>')
      + card("月次（総出荷と日本向け）", '<div class="rows">' + rows + "</div>")
      + "</section>";
  }

  function drawCamera() {
    const { worldY, jpY } = window.__cam;
    const labels = worldY.map((r) => monthNum(r.period) + "月");
    drawChart($("chart-cam"), {
      type: "line",
      labels,
      series: [
        { name: "世界（総出荷）", color: COLORS[0], values: worldY.map((r) => parseNumber(asChangePct(r.value, r.metric))) },
        { name: "日本向け", color: COLORS[1], values: jpY.map((r) => parseNumber(asChangePct(r.value, r.metric))) },
      ],
      kind: "pct",
      include0: true,
      decimals: 1,
      suffix: "%",
      aria: "デジタルカメラ出荷の前年同月比",
    });
  }

  function renderPrinter(printer) {
    const keys = [
      ["日本向け", "プリンター出荷台数 日本向け(JEITA)", "プリンター出荷台数 日本向け 前年度比(前年同期=100)"],
      ["海外向け", "プリンター出荷台数 海外向け(JEITA)", "プリンター出荷台数 海外向け 前年度比(前年同期=100)"],
      ["合計", "プリンター出荷台数 合計(JEITA)", "プリンター出荷台数 合計 前年度比(前年同期=100)"],
    ];
    const jeita = printer.filter((r) => keys.some(([, name]) => r.metric === name)).sort(newestFirst);
    const periods = [...new Set(jeita.map((r) => r.period))];
    const blocks = periods.map((p) => {
      const body = keys.map(([label, uName, yName]) => {
        const u = use(findPeriod(metric(printer, uName), p));
        if (!u) return "";
        const y = use(findPeriod(metric(printer, yName), p));
        return kv(label, esc(u.value) + "台 " + (y ? pctSpan(asChangePct(y.value, y.metric)) : ""));
      }).join("");
      return "<h3>" + esc(quarterParts(p).text) + '</h3><div class="rows">' + body + "</div>";
    }).join("");
    const idc = printer.filter((r) => /^世界ハードコピー周辺機器出荷(台数|額)\(IDC\)$/.test(r.metric)).sort(newestFirst);
    const idcCards = [...new Set(idc.map((r) => r.period))].map((p) => {
      const rows = useAll(idc.filter((r) => r.period === p));
      const body = rows.map((r) => {
        const parts = splitAnnotated(r.value);
        return kv(r.metric.replace("世界ハードコピー周辺機器", "").replace("(IDC)", "").trim(),
          esc(parts.main) + " " + esc(r.unit) + " " + pctSpan(noteToPercent(parts.note)));
      }).join("");
      return card("IDC 世界ハードコピー周辺機器（" + quarterParts(p).text + "）", '<div class="rows">' + body + "</div>"
        + caption("出典: IDC Worldwide Quarterly Hardcopy Peripherals Tracker（取得 " + retrievedOf(rows)
          + "）。IDCとJEITAは集計範囲が異なります。", [{ href: rows[0].source_url, label: "IDC" }]));
    }).join("");
    return '<section class="section" id="prt"><h2>プリンター</h2>'
      + card("JEITA プリンター出荷", blocks
        + caption("出典: JEITA プリンター出荷統計（会員企業の出荷）。前年同期比は前年同期を100とした公表値から100を引いた増減率です。取得 "
          + retrievedOf(jeita) + "。", jeita.length ? [{ href: jeita[0].source_url, label: "JEITA" }] : []))
      + idcCards
      + "</section>";
  }

  let carModel = null;
  function renderCar(car) {
    const amounts = byPeriod(metric(car, "カーAVC機器 国内出荷金額"));
    const yoys = byPeriod(metric(car, "カーAVC機器 国内出荷金額 前年比(前年同月=100)"));
    useAll(amounts); useAll(yoys);
    const sales = use(byPeriod(metric(car, "国内新車販売台数(Jiji Press)")).at(-1));
    const latest = amounts.at(-1);
    const year = Number(latest.period.slice(0, 4));
    const current = amounts.filter((r) => r.period.startsWith(year + "-"));
    const months = current.map((r) => r.period.slice(5, 7));
    const previous = amounts.filter((r) => r.period.startsWith((year - 1) + "-") && months.includes(r.period.slice(5, 7)));
    carModel = { year, months, previous, current };
    const cap = "出典: JEITA 民生用電子機器国内出荷統計 "
      + [previous, current].filter((rows) => rows.length).map(yearSpan).join("・")
      + "（取得 " + retrievedOf(previous.concat(current)) + "）。";
    const recent = amounts.slice(-3);
    const highlight = recent.map((a) => {
      const y = findPeriod(yoys, a.period);
      return kv(ym(a.period), esc(a.value) + "億円 " + (y ? pctSpan(asChangePct(y.value, y.metric)) : ""));
    }).join("");
    const recentTitle = recent[0].period.slice(0, 4) === String(year)
      ? yearSpan(recent) : ym(recent[0].period) + "〜" + ym(latest.period);
    const all = amounts.map((r) => {
      const y = findPeriod(yoys, r.period);
      return kv(ym(r.period), esc(r.value) + "億円 " + (y ? pctSpan(asChangePct(y.value, y.metric)) : ""));
    }).join("");
    const saleParts = splitAnnotated(sales.value);
    const salePct = noteToPercent(saleParts.note);
    const published = jijiDate(sales.source_url);
    const saleNote = "参考: " + ym(sales.period) + "の国内新車販売は" + saleParts.main + "台で前年同月比" + salePct
      + "（出典: 時事通信" + (published ? " " + published : "") + "、取得 " + sales.retrieved
      + "）。世界の車載市場は公開された時系列を確認できず、パネルを置いていません。";
    return '<section class="section" id="car"><h2>車載</h2>'
      + card("カーAVC機器 国内出荷金額の月別比較（億円）",
        legend([{ name: (year - 1) + "年", color: "#7d8b99" }, { name: year + "年", color: COLORS[0] }], "bar") + '<div class="chart" id="chart-car"></div>'
        + caption(cap, [{ href: latest.source_url, label: ym(latest.period) }]))
      + card(recentTitle, '<div class="rows">' + highlight + "</div>")
      + card("月次の全件", '<div class="rows mini">' + all + "</div>")
      + '<p class="note">' + esc(saleNote) + " " + linkify(sales.source_url, "時事通信") + "</p>"
      + "</section>";
  }

  function yearSpan(rows) {
    if (!rows.length) return "";
    const y = rows[0].period.slice(0, 4);
    const a = Number(rows[0].period.slice(5, 7));
    const b = Number(rows[rows.length - 1].period.slice(5, 7));
    return y + "年" + a + "〜" + b + "月";
  }

  function drawCar() {
    const { year, months, previous, current } = carModel;
    const oldValues = new Map(previous.map((r) => [r.period.slice(5, 7), parseNumber(r.value)]));
    drawChart($("chart-car"), {
      type: "column",
      labels: months.map((m) => Number(m) + "月"),
      series: [
        { name: (year - 1) + "年", color: "#7d8b99", values: months.map((m) => oldValues.get(m) ?? null) },
        { name: year + "年", color: COLORS[0], values: current.map((r) => parseNumber(r.value)) },
      ],
      kind: "int",
      floor0: true,
      suffix: "億円",
      aria: "カーAVC機器の国内出荷金額、" + (year - 1) + "年と" + year + "年",
    });
  }

  function renderExtra(data) {
    const extra = data.filter((row) => !used.has(row));
    if (!extra.length) return "";
    useAll(extra);
    const groups = [];
    extra.forEach((row) => {
      let group = groups.find((item) => item.section === row.section);
      if (!group) {
        group = { section: row.section, rows: [] };
        groups.push(group);
      }
      group.rows.push(row);
    });
    for (const group of groups) {
      group.rows.sort((a, b) => b.retrieved.localeCompare(a.retrieved) || dateKey(b.period).localeCompare(dateKey(a.period)));
    }
    groups.sort((a, b) => b.rows[0].retrieved.localeCompare(a.rows[0].retrieved));
    return '<section class="section" id="extra"><h2>追加データ</h2>'
      + '<p class="intro">専用のグラフがない数値を、表ごとに取得日の新しい順で掲載しています。</p>'
      + groups.map((group) => card(group.section.replace(/^\d+\.\s*/, ""),
        '<div class="rows">' + group.rows.map((row) => kv(
          row.period + " " + row.metric,
          esc(row.value) + " " + esc(row.unit),
          linkify(row.source_url, "出典"),
          true
        )).join("") + "</div>"
      )).join("")
      + "</section>";
  }

  function renderMissing() {
    const items = [
      ["世界の車載（電装・車載ディスプレイなど）市場", "公開された数値を確認できませんでした。"],
      ["IDC Japan 国内PC出荷（四半期）", "公開ページから数値を取得できませんでした。"],
      ["BCN 販売台数・メーカー別シェア", "公開はランキング順位のみです。"],
      ["DRAM・NANDの長期の契約価格時系列", "TrendForceの履歴は有料会員向けで、四半期予測とスナップショットのみ掲載しています。"],
    ];
    return '<section class="section" id="miss"><h2>データ未取得のパネル</h2>'
      + items.map(([title, detail]) =>
        '<div class="miss"><span class="badge">データ未取得</span><p>' + esc(title) + '</p><p class="miss-detail">' + esc(detail) + "</p></div>"
      ).join("")
      + "</section>";
  }

  function renderSources(data) {
    const latest = (section, name) => byPeriod(metric(sec(data, section), name)).at(-1);
    const pc = latest(5, "国内PC出荷台数");
    const car = latest(11, "カーAVC機器 国内出荷金額");
    const jeita = latest(10, "プリンター出荷台数 合計(JEITA)");
    const idc = latest(10, "世界ハードコピー周辺機器出荷台数(IDC)");
    const cards = [
      ["市場ダッシュボード データ（Notion・全数値と出典URL）", "https://app.notion.com/p/42ec9a8661138146b27cfd618b56e5f6"],
      ["X係 知識ログ（Notion）", "https://app.notion.com/p/42ec9a866113812c937dde40419d1e32"],
      ["AKIBA PC Hotline! メモリ価格 相場調査", latest(1, "DDR5-6000 16GB×2枚組 最安値").source_url],
      ["TrendForce DRAM Price Trends", "https://www.trendforce.com/price/dram/dram_spot"],
      ["TrendForce NAND Flash Price Trends", "https://www.trendforce.com/price/flash/flash_spot"],
      ...[["DRAM", memoryModel.dramF.at(-1)], ["NAND", memoryModel.nandF.at(-1)]]
        .filter(([, r]) => r)
        .map(([name, r]) => ["TrendForce " + forecastMeta(r.period).label + " " + name + "価格予測", r.source_url]),
      ["JEITA パーソナルコンピュータ国内出荷実績 " + ym(pc.period), pc.source_url],
      ["IDC 2026年第3四半期 世界PC出荷", "https://www.idc.com/resource-center/press-releases/idc-pc-tracker-3q26/"],
      ["Gartner 2026年第3四半期 世界PC出荷", "https://www.gartner.com/en/newsroom/press-releases/2026-10-12-gartner-says-worldwide-pc-shipments-declined-22-point-4-percent-in-third-quarter-of-2026-as-component-cost-inflation-raised-asps"],
      ["BCN＋R ノートPC月間売れ筋ランキング", "https://www.bcnretail.com/ranking/monthly/contents_type=176"],
      ["CIPA デジタルカメラ統計", "https://www.cipa.jp/j/stats/dc.html"],
      jeita && ["JEITA プリンター出荷統計 " + quarterParts(jeita.period).text, jeita.source_url],
      idc && ["IDC 世界ハードコピー周辺機器 " + quarterParts(idc.period).text, idc.source_url],
      ["JEITA 民生用電子機器国内出荷統計 " + ym(car.period), car.source_url],
    ].filter(Boolean);
    const seen = new Set();
    const all = [];
    data.forEach((r) => {
      if (seen.has(r.source_url)) return;
      seen.add(r.source_url);
      all.push(r.source_url);
    });
    return '<section class="section" id="src"><h2>出典とデータ保存先</h2><div class="links">'
      + cards.map(([title, href]) => {
        let host = "";
        try { host = new URL(href).host; } catch (e) { host = ""; }
        return '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(title)
          + "<span>" + esc(host) + "</span></a>";
      }).join("")
      + '</div><details class="sources"><summary>data.json の出典URL（' + all.length + '件）</summary><ul>'
      + all.map((u) => '<li><a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + "</a></li>").join("")
      + "</ul></details></section>";
  }

  function reportCoverage(data) {
    const missing = data.filter((r) => !used.has(r));
    const el = $("count");
    if (missing.length) {
      console.error("UNRENDERED", missing.map((r) => r.section + " / " + r.metric + " / " + r.period));
      el.innerHTML = "<strong>" + missing.length + "件が未表示です。</strong> コンソールを確認してください。";
    } else {
      el.innerHTML = "data.json の <strong>" + data.length + "</strong> 件を表示しています。新しい数値は Notion の「市場ダッシュボード データ」に行を足すと、毎日の同期でここに載ります。"
        + " Safari の共有から「ホーム画面に追加」すると、この画面が単体で開きます。";
    }
  }

  function unpackData(payload) {
    if (Array.isArray(payload)) return { rows: payload, updatedAt: "" };
    if (payload && Array.isArray(payload.rows)) {
      return {
        rows: payload.rows,
        updatedAt: typeof payload.updated_at === "string" ? payload.updated_at : "",
      };
    }
    throw new Error("data.json は配列、または rows を持つオブジェクトである必要があります");
  }

  async function main() {
    const app = $("app");
    try {
      const res = await fetch("data.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("data.json を読み込めませんでした（" + res.status + "）");
      const payload = await res.json();
      const unpacked = unpackData(payload);
      render(unpacked.rows, unpacked.updatedAt);
    } catch (err) {
      console.error(err);
      app.innerHTML = '<p class="error">' + esc(err.message || String(err)) + "</p>";
    }
  }

  main();
}());
