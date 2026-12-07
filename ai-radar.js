// Peanut Clack — 内置本机 AI 自动雷达（零外部依赖，只读本机数据库与日志）
// 1. 若本机装了 onWatch，自动合并其实时剩余百分比额度；
// 2. 即使未装 onWatch，也能自动探测本机已安装的 Codex / Claude Code / MiMo / OpenCode / Antigravity，
//    读取本地只读数据库或近 7 天日志，真正做到安装即用；
// 3. 返回全量 discovered 列表（供设置页逐个开关）以及按用户开关过滤后的 providers（供左侧能量环渲染）。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const HOME = os.homedir();
const ONWATCH_DB_PATH = path.join(HOME, '.onwatch', 'data', 'onwatch.db');
const MIMOCODE_DB_PATH = path.join(HOME, '.local', 'share', 'mimocode', 'mimocode.db');
const OPENCODE_DB_PATH = path.join(HOME, '.local', 'share', 'opencode', 'opencode.db');
const CLAUDE_PROJECTS_DIR = path.join(HOME, '.claude', 'projects');
const CODEX_AUTH_PATH = path.join(HOME, '.codex', 'auth.json');
const CODEX_SESSIONS_DIR = path.join(HOME, '.codex', 'sessions');

// 返回 { rows, ok }：ok=false 表示 sqlite3 报错或输出不是 JSON（调用方据此决定是否回退）。
function runSqlite(sql, dbPath) {
  return new Promise((resolve) => {
    const bin = process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3';
    execFile(bin, ['-readonly', '-cmd', '.timeout 1500', '-json', dbPath, sql], { timeout: 4000 }, (err, stdout) => {
      if (err || !stdout || !stdout.trim()) { resolve({ rows: [], ok: false }); return; }
      try {
        const parsed = JSON.parse(stdout.trim());
        resolve({ rows: Array.isArray(parsed) ? parsed : [], ok: true });
      } catch {
        resolve({ rows: [], ok: false });
      }
    });
  });
}

function runSqliteJson(sql, dbPath) {
  return runSqlite(sql, dbPath).then((r) => r.rows);
}

function clampPct(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function formatCompactTokens(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '0';
  if (v >= 1e9) return `${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}K`;
  return String(Math.round(v));
}

function todayStartMs() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

// 通用 Drizzle message 表统计（适配 MiMo Code 与 OpenCode）。
// 聚合与「最近模型」合成一条 SQL：以前每个库拉起 2 次 sqlite3，现在 1 次。
async function readDrizzleUsageDb({ id, name, dbPath, sourceLabel }) {
  if (!fs.existsSync(dbPath)) return null;
  const todayStart = todayStartMs();
  const weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const rows = await runSqliteJson(`
    SELECT
      COALESCE(SUM(CASE WHEN time_created >= ${todayStart} THEN 1 ELSE 0 END), 0) AS today_cnt,
      COALESCE(SUM(CASE WHEN time_created >= ${todayStart} THEN COALESCE(json_extract(data, '$.tokens.total'), 0) ELSE 0 END), 0) AS today_total,
      COALESCE(SUM(CASE WHEN time_created >= ${todayStart} THEN COALESCE(json_extract(data, '$.tokens.input'), 0) ELSE 0 END), 0) AS today_input,
      COALESCE(SUM(CASE WHEN time_created >= ${todayStart} THEN COALESCE(json_extract(data, '$.tokens.output'), 0) + COALESCE(json_extract(data, '$.tokens.reasoning'), 0) ELSE 0 END), 0) AS today_output,
      COALESCE(MAX(MAX(time_created, COALESCE(json_extract(data, '$.time.completed'), 0))), 0) AS latest_at,
      COALESCE(SUM(CASE WHEN time_created >= ${weekStart} THEN 1 ELSE 0 END), 0) AS week_cnt,
      COALESCE(SUM(CASE WHEN time_created >= ${weekStart} THEN COALESCE(json_extract(data, '$.tokens.total'), 0) ELSE 0 END), 0) AS week_total,
      COALESCE(SUM(CASE WHEN time_created >= ${weekStart} THEN COALESCE(json_extract(data, '$.tokens.input'), 0) + COALESCE(json_extract(data, '$.tokens.output'), 0) + COALESCE(json_extract(data, '$.tokens.reasoning'), 0) ELSE 0 END), 0) AS week_active,
      (SELECT COALESCE(json_extract(m2.data, '$.modelID'), '')
         FROM message m2
        WHERE json_extract(m2.data, '$.role') = 'assistant'
        ORDER BY m2.time_created DESC LIMIT 1) AS last_model
    FROM message
    WHERE time_created >= ${weekStart} AND json_extract(data, '$.role') = 'assistant';
  `, dbPath);
  if (!rows.length) return null;
  const r = rows[0];
  const todayCnt = Number(r.today_cnt || 0);
  const todayTotal = Number(r.today_total || 0);
  const todayInput = Number(r.today_input || 0);
  const todayOutput = Number(r.today_output || 0);
  const todayActive = todayInput + todayOutput;
  const weekCnt = Number(r.week_cnt || 0);
  const weekTotal = Number(r.week_total || 0);
  const weekActive = Number(r.week_active || 0);

  const lastModel = r.last_model ? String(r.last_model) : '';

  const ringPct = todayTotal > 0
    ? clampPct(Math.max(10, Math.log10(1 + todayTotal / 50000) / 2.6 * 100))
    : 0;
  const todayVsWeekPct = weekTotal > 0
    ? clampPct((todayTotal / weekTotal) * 100)
    : (todayTotal > 0 ? 100 : 0);
  const activeRatioPct = todayTotal > 0
    ? clampPct((todayActive / todayTotal) * 100)
    : 0;

  return {
    id,
    name,
    kind: 'usage',
    source: sourceLabel,
    activeRecently: weekCnt > 0,
    activity: { count: weekCnt, tokens: weekTotal, latestAt: Number(r.latest_at) || 0 },
    ringPct,
    orbText: formatCompactTokens(todayTotal),
    orbTitle: `${name} 今日消耗 ${formatCompactTokens(todayTotal)} tokens（${todayCnt} 轮，点一下看详情）`,
    meta: lastModel ? `最近模型：${lastModel}` : `来源：${sourceLabel}`,
    items: [
      {
        label: '今日总计',
        valueText: formatCompactTokens(todayTotal),
        subText: `${todayCnt} 轮`,
        barPct: todayTotal > 0 ? Math.max(8, todayVsWeekPct) : 0,
      },
      {
        label: '今日净读写',
        valueText: formatCompactTokens(todayActive),
        subText: `入 ${formatCompactTokens(todayInput)} / 出 ${formatCompactTokens(todayOutput)}`,
        barPct: todayActive > 0 ? Math.max(8, activeRatioPct) : 0,
      },
      {
        label: '近 7 天总计',
        valueText: formatCompactTokens(weekTotal),
        subText: `${weekCnt} 轮 · 净 ${formatCompactTokens(weekActive)}`,
        barPct: weekTotal > 0 ? 100 : 0,
      },
    ],
  };
}

// 递归收集最近 N 天内修改过的 .jsonl 文件（快、不扫历史冷数据）
function collectRecentJsonl(rootDir, sinceMs, maxFiles = 40) {
  if (!fs.existsSync(rootDir)) return [];
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs >= sinceMs) found.push({ full, mtimeMs: st.mtimeMs });
        } catch { /* ignore */ }
      }
    }
  };
  walk(rootDir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles).map((x) => x.full);
}

// Claude Code 本地 JSONL 日志直读（无需 onWatch）
function readClaudeLocalUsage() {
  if (!fs.existsSync(CLAUDE_PROJECTS_DIR)) return null;
  const todayStart = todayStartMs();
  const weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const files = collectRecentJsonl(CLAUDE_PROJECTS_DIR, weekStart, 30);

  let todayCnt = 0; let todayTotal = 0; let todayInput = 0; let todayOutput = 0;
  let weekCnt = 0; let weekTotal = 0; let lastModel = ''; let latestAt = 0;

  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (const line of lines) {
      if (!line || line.indexOf('"usage"') === -1) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      const msg = obj.message;
      const u = msg && msg.usage;
      if (!u) continue;
      const ts = Date.parse(obj.timestamp || '');
      if (!Number.isFinite(ts) || ts < weekStart) continue;
      const inp = Number(u.input_tokens || 0);
      const outp = Number(u.output_tokens || 0);
      const cread = Number(u.cache_read_input_tokens || 0);
      const ccreate = Number(u.cache_creation_input_tokens || 0);
      const tot = inp + outp + cread + ccreate;
      latestAt = Math.max(latestAt, ts);
      weekCnt += 1;
      weekTotal += tot;
      if (msg.model) lastModel = String(msg.model);
      if (ts >= todayStart) {
        todayCnt += 1;
        todayInput += inp;
        todayOutput += outp;
        todayTotal += tot;
      }
    }
  }

  const ringPct = todayTotal > 0
    ? clampPct(Math.max(10, Math.log10(1 + todayTotal / 50000) / 2.6 * 100))
    : 0;
  const todayVsWeekPct = weekTotal > 0 ? clampPct((todayTotal / weekTotal) * 100) : 0;

  return {
    id: 'claude',
    name: 'Claude Code',
    kind: 'usage',
    source: '本机 Claude 日志',
    activeRecently: weekCnt > 0,
    activity: { count: weekCnt, tokens: weekTotal, latestAt },
    ringPct,
    orbText: formatCompactTokens(todayTotal),
    orbTitle: `Claude Code 今日消耗 ${formatCompactTokens(todayTotal)} tokens（${todayCnt} 轮）`,
    meta: lastModel ? `最近模型：${lastModel}` : '来源：~/.claude/projects',
    items: [
      { label: '今日总计', valueText: formatCompactTokens(todayTotal), subText: `${todayCnt} 轮`, barPct: todayTotal > 0 ? Math.max(8, todayVsWeekPct) : 0 },
      { label: '今日输入/输出', valueText: formatCompactTokens(todayInput + todayOutput), subText: `入 ${formatCompactTokens(todayInput)} / 出 ${formatCompactTokens(todayOutput)}`, barPct: todayTotal > 0 ? clampPct(((todayInput + todayOutput) / todayTotal) * 100) : 0 },
      { label: '近 7 天总计', valueText: formatCompactTokens(weekTotal), subText: `${weekCnt} 轮`, barPct: weekTotal > 0 ? 100 : 0 },
    ],
  };
}

// Codex 本地会话：用修改时间读取活动，额度展示优先采用 onWatch。
function readCodexLocalUsage() {
  if (!fs.existsSync(CODEX_AUTH_PATH) && !fs.existsSync(CODEX_SESSIONS_DIR)) return null;
  const todayStart = todayStartMs();
  const weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const files = collectRecentJsonl(CODEX_SESSIONS_DIR, weekStart, 25);

  let todaySessions = 0;
  const weekSessions = files.length;
  let latestAt = 0;
  for (const file of files) {
    try {
      const modifiedAt = fs.statSync(file).mtimeMs;
      latestAt = Math.max(latestAt, modifiedAt);
      if (modifiedAt >= todayStart) todaySessions += 1;
    } catch { /* ignore */ }
  }
  const ringPct = todaySessions > 0 ? clampPct(Math.min(100, todaySessions * 20)) : 0;
  return {
    id: 'codex',
    name: 'Codex',
    kind: 'usage',
    source: '本机 Codex 会话',
    activeRecently: weekSessions > 0,
    activity: { count: weekSessions, tokens: 0, latestAt },
    ringPct,
    orbText: `${todaySessions}次`,
    orbTitle: `Codex 今日活跃 ${todaySessions} 个会话（本机自动识别）`,
    meta: '来源：~/.codex/sessions（装 onWatch 可看精确剩余%）',
    items: [
      { label: '今日活跃会话', valueText: `${todaySessions} 个`, subText: '本机直读', barPct: ringPct },
      { label: '近 7 天会话', valueText: `${weekSessions} 个`, subText: '自动探测', barPct: weekSessions > 0 ? 100 : 0 },
    ],
  };
}

// onWatch 的 5 张额度表合成一条 UNION ALL：以前每轮拉起 5 次 sqlite3，现在 1 次。
// 合并的前提是知道哪些表存在（缺表会让整条 UNION 整体失败），所以表清单缓存 5 分钟。
// 合并查询若报错（例如某张表结构变了），自动回退到逐表查询，行为与合并前一致。
const ONWATCH_TABLE_TTL_MS = 5 * 60 * 1000;
let onwatchTableCache = { at: 0, set: null };

async function onwatchTables() {
  const now = Date.now();
  if (onwatchTableCache.set && now - onwatchTableCache.at < ONWATCH_TABLE_TTL_MS) return onwatchTableCache.set;
  const rows = await runSqliteJson("SELECT name FROM sqlite_master WHERE type = 'table';", ONWATCH_DB_PATH);
  const set = new Set(rows.map((r) => String(r.name || '')));
  onwatchTableCache = { at: now, set };
  return set;
}

// 每个分支的列统一成 tag / name / v1 / t1 / v2 / t2 / v3，各自的排序与条数限制保持原样。
const ONWATCH_BRANCHES = [
  {
    tag: 'codex', table: 'codex_quota_values', snapshot: 'codex_snapshots',
    sql: `SELECT 'codex' AS tag, quota_name AS name, utilization AS v1, COALESCE(resets_at, '') AS t1, NULL AS v2, '' AS t2, NULL AS v3
            FROM codex_quota_values
           WHERE snapshot_id = (SELECT MAX(id) FROM codex_snapshots)
           ORDER BY CASE quota_name WHEN 'five_hour' THEN 1 WHEN 'seven_day' THEN 2 ELSE 3 END`,
  },
  {
    tag: 'antigravity', table: 'antigravity_model_values', snapshot: 'antigravity_snapshots',
    sql: `SELECT 'antigravity' AS tag, COALESCE(NULLIF(label, ''), model_id) AS name, remaining_percent AS v1, COALESCE(reset_time, '') AS t1, NULL AS v2, '' AS t2, NULL AS v3
            FROM antigravity_model_values
           WHERE snapshot_id = (SELECT MAX(id) FROM antigravity_snapshots)
           ORDER BY remaining_percent ASC LIMIT 4`,
  },
  {
    tag: 'minimax', table: 'minimax_model_values', snapshot: 'minimax_snapshots',
    sql: `SELECT 'minimax' AS tag, 'minimax' AS name, used_percent AS v1, COALESCE(reset_at, '') AS t1, weekly_used_percent AS v2, COALESCE(weekly_reset_at, '') AS t2, weekly_total AS v3
            FROM minimax_model_values
           WHERE snapshot_id = (SELECT MAX(id) FROM minimax_snapshots)
           ORDER BY id ASC LIMIT 1`,
  },
  {
    tag: 'mistral', table: 'mistral_quota_values', snapshot: 'mistral_snapshots',
    sql: `SELECT 'mistral' AS tag, quota_name AS name, utilization AS v1, COALESCE(resets_at, '') AS t1, NULL AS v2, '' AS t2, NULL AS v3
            FROM mistral_quota_values
           WHERE snapshot_id = (SELECT MAX(id) FROM mistral_snapshots)
           ORDER BY quota_name ASC LIMIT 3`,
  },
  {
    tag: 'claude', table: 'anthropic_quota_values', snapshot: 'anthropic_snapshots',
    sql: `SELECT 'claude' AS tag, quota_name AS name, utilization AS v1, COALESCE(resets_at, '') AS t1, NULL AS v2, '' AS t2, NULL AS v3
            FROM anthropic_quota_values
           WHERE snapshot_id = (SELECT MAX(id) FROM anthropic_snapshots)
           ORDER BY quota_name ASC LIMIT 3`,
  },
];

function buildOnWatchProviders(byTag) {
  const providers = [];

  const codexRows = byTag.codex || [];
  if (codexRows.length) {
    providers.push({
      id: 'codex',
      name: 'Codex',
      kind: 'quota',
      source: 'onWatch 实时额度',
      activeRecently: true,
      items: codexRows.map((r) => ({
        label: r.name === 'five_hour' ? '5小时' : (r.name === 'seven_day' ? '7天' : r.name),
        remaining: clampPct(100 - Number(r.v1 || 0)),
        resetsAt: r.t1 || '',
      })),
    });
  }

  const agRows = byTag.antigravity || [];
  if (agRows.length) {
    providers.push({
      id: 'antigravity',
      name: 'Antigravity',
      kind: 'quota',
      source: 'onWatch 实时额度',
      activeRecently: true,
      items: agRows.map((r) => ({
        label: String(r.name || '').slice(0, 14),
        remaining: clampPct(r.v1),
        resetsAt: r.t1 || '',
      })),
    });
  }

  const mmRows = byTag.minimax || [];
  if (mmRows.length) {
    const r = mmRows[0];
    const items = [{ label: '5小时', remaining: clampPct(100 - Number(r.v1 || 0)), resetsAt: r.t1 || '' }];
    if (Number(r.v3 || 0) > 0) {
      items.push({ label: '每周', remaining: clampPct(100 - Number(r.v2 || 0)), resetsAt: r.t2 || '' });
    }
    providers.push({ id: 'minimax', name: 'MiniMax', kind: 'quota', source: 'onWatch 实时额度', activeRecently: true, items });
  }

  const mistralRows = byTag.mistral || [];
  if (mistralRows.length) {
    providers.push({
      id: 'mistral',
      name: 'Mistral',
      kind: 'quota',
      source: 'onWatch 实时额度',
      activeRecently: true,
      items: mistralRows.map((r) => ({
        label: String(r.name || '').replace(/_/g, ' ').slice(0, 14),
        remaining: clampPct(100 - Number(r.v1 || 0)),
        resetsAt: r.t1 || '',
      })),
    });
  }

  const claudeRows = byTag.claude || [];
  if (claudeRows.length) {
    providers.push({
      id: 'claude',
      name: 'Claude',
      kind: 'quota',
      source: 'onWatch 实时额度',
      activeRecently: true,
      items: claudeRows.map((r) => ({
        label: String(r.name || '').replace(/_/g, ' ').slice(0, 14),
        remaining: clampPct(100 - Number(r.v1 || 0)),
        resetsAt: r.t1 || '',
      })),
    });
  }

  return providers;
}

async function readOnWatchProviders() {
  if (!fs.existsSync(ONWATCH_DB_PATH)) return [];
  const tables = await onwatchTables();
  const branches = ONWATCH_BRANCHES.filter((b) => tables.has(b.table) && tables.has(b.snapshot));
  if (!branches.length) return [];

  // 合并查询：每个分支包一层子查询，保住各自的 ORDER BY / LIMIT。
  const merged = await runSqlite(
    `${branches.map((b) => `SELECT * FROM (${b.sql})`).join('\nUNION ALL\n')};`,
    ONWATCH_DB_PATH,
  );
  if (merged.ok) {
    const byTag = {};
    for (const r of merged.rows) {
      if (!r || !r.tag) continue;
      (byTag[r.tag] = byTag[r.tag] || []).push(r);
    }
    return buildOnWatchProviders(byTag);
  }

  // 回退：逐表查询（与合并前完全一致）。
  const byTag = {};
  for (const b of branches) {
    const rows = await runSqliteJson(`${b.sql};`, ONWATCH_DB_PATH);
    if (rows.length) byTag[b.tag] = rows;
  }
  return buildOnWatchProviders(byTag);
}

async function scanAllAI(opts = {}) {
  const hiddenSet = new Set(Array.isArray(opts.hiddenProviders) ? opts.hiddenProviders : []);
  const pinnedSet = new Set(Array.isArray(opts.pinnedProviders) ? opts.pinnedProviders : []);

  const all = opts.localOnly ? [] : await readOnWatchProviders();
  const activity = [];
  const existingIds = new Set(all.map((p) => p.id));

  // 原生本机探测：小米 MiMo、OpenCode、Claude Code、Codex（去重，不覆盖已有 onWatch 实时额度）
  const [mimo, opencode] = await Promise.all([
    readDrizzleUsageDb({
      id: 'mimo', name: '小米 MiMo', dbPath: MIMOCODE_DB_PATH, sourceLabel: '本机 MiMo 数据库',
    }),
    readDrizzleUsageDb({
      id: 'opencode', name: 'OpenCode', dbPath: OPENCODE_DB_PATH, sourceLabel: '本机 OpenCode 数据库',
    }),
  ]);
  const claude = opts.trackActivity || !existingIds.has('claude') ? readClaudeLocalUsage() : null;
  const codex = opts.trackActivity || !existingIds.has('codex') ? readCodexLocalUsage() : null;
  for (const local of [mimo, opencode, claude, codex]) {
    if (!local) continue;
    const { activity: progress, ...provider } = local;
    if (opts.trackActivity) activity.push({ id: local.id, name: local.name, ...progress });
    if (!existingIds.has(local.id)) all.push(provider);
  }

  // 生成设置页用的发现清单 + 按用户开关过滤后的能量环展示列表
  const discovered = all.map((p) => {
    const defaultShown = p.kind === 'quota' || p.activeRecently !== false;
    const enabled = hiddenSet.has(p.id) ? false : (pinnedSet.has(p.id) ? true : defaultShown);
    return {
      id: p.id,
      name: p.name,
      kind: p.kind || 'quota',
      source: p.source || '自动识别',
      activeRecently: p.activeRecently !== false,
      enabled,
    };
  });

  const enabledIdSet = new Set(discovered.filter((d) => d.enabled).map((d) => d.id));
  const providers = all.filter((p) => enabledIdSet.has(p.id));

  return {
    available: all.length > 0,
    providers,
    discovered,
    hasOnWatch: fs.existsSync(ONWATCH_DB_PATH),
    updatedAt: Date.now(),
    ...(opts.trackActivity ? { activity } : {}),
  };
}

module.exports = { scanAllAI };
