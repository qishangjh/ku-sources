'use strict';
/**
 * 书源抓取工具专用本地小数据库（SQLite，Node 22+ 内置 node:sqlite，零额外依赖）。
 * 默认只存不导出：抓取/上传的源入库后不会自动写 sources/*.json，
 * 只有用户显式选择并调用 export 才产出 JSON。
 *
 * 表 book_sources 关键字段：
 *   identity_key         bookSourceUrl|bookSourceType（保留 #/## 后缀）
 *   source_json          完整书源 JSON（入库前脱敏断言）
 *   last_checked_at      最近一次校验时间（无论成败）
 *   last_validated_at    最近一次「校验成功」时间点（成功时自动写入当前时间）
 *   last_validated_at_ms 同上毫秒时间戳，用于「三天内未校验成功」筛选
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { assertNoPlaintextSecrets, redactDeep } = require('../mvp/src/prompt');

const DEFAULT_DB = process.env.BOOKSOURCE_DB || path.join(__dirname, 'data', 'library.sqlite');
const DAY_MS = 24 * 60 * 60 * 1000;
/** 校验不通过原因自动计入分组时的标签前缀；校验通过后自动清除，不影响用户自定义分组。 */
const AUTO_FAIL_PREFIX = '未通过:';
/** 手机客户端校验写入分组/注释的失效类标签（如 网站失效 / 搜索目录失效 / 校验超时），合并时从原分组中剔除。 */
const CLIENT_FAIL_TOKEN_RE = /失效|校验超时/;

function splitGroups(name) {
  return String(name || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}
function stripAutoFailTags(list) {
  return list.filter((g) => !g.startsWith(AUTO_FAIL_PREFIX));
}
function mergeFailGroup(currentGroup, failGroup, ok) {
  const base = stripAutoFailTags(splitGroups(currentGroup));
  if (ok) return base.join(',');
  if (!failGroup) return currentGroup || '';
  const tag = AUTO_FAIL_PREFIX + String(failGroup).trim().slice(0, 40);
  if (!base.includes(tag)) base.push(tag);
  return base.join(',').slice(0, 160);
}

function identityKey(source) {
  return `${String(source?.bookSourceUrl || '').trim().toLowerCase()}|${source?.bookSourceType}`;
}

function sourceHash(source) {
  return crypto.createHash('sha256').update(JSON.stringify(source)).digest('hex').slice(0, 16);
}

function isEmptyRuleValue(v) {
  return v === undefined || v === null || v === '' || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
}
/** 合并后是否完整保留了成功基线的关键规则（允许补齐空字段，不允许覆盖或删除已有非空规则）。 */
const BASELINE_RULE_KEYS = ['searchUrl', 'ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore', 'exploreUrl', 'enabledExplore'];
function rulesCompatible(base, merged) {
  return BASELINE_RULE_KEYS.every((k) => {
    const a = base && base[k];
    const b = merged && merged[k];
    if (isEmptyRuleValue(a)) return true;
    if (typeof a === 'object' && !Array.isArray(a)) {
      // 逐子字段比对：基线中每个非空子字段必须原样保留，允许补齐原本为空的子字段
      return Object.entries(a).every(([sub, av]) => isEmptyRuleValue(av) || (b && JSON.stringify(b[sub]) === JSON.stringify(av)));
    }
    return JSON.stringify(a) === JSON.stringify(b);
  });
}
function isRowSuccessItem(row) {
  return Boolean(row && row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid');
}

function isSuccess(result) {
  return Boolean(result && result.verdict === 'valid' && result.disposition === 'ENABLE');
}

function assertSafeText(text) {
  assertNoPlaintextSecrets(String(text ?? ''));
  return String(text ?? '');
}

class LibraryStore {
  constructor(dbPath = DEFAULT_DB) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS book_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        identity_key TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        type INTEGER NOT NULL DEFAULT 0,
        group_name TEXT NOT NULL DEFAULT '',
        source_json TEXT NOT NULL,
        source_hash TEXT NOT NULL,
        origin TEXT NOT NULL DEFAULT 'web',
        notes TEXT NOT NULL DEFAULT '',
        template TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_checked_at TEXT,
        last_validated_at TEXT,
        last_validated_at_ms INTEGER,
        verdict TEXT,
        disposition TEXT,
        all_four_pass INTEGER,
        report_json TEXT,
        log_md TEXT,
        prompt_md TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_bs_validated ON book_sources(last_validated_at_ms);
      CREATE INDEX IF NOT EXISTS idx_bs_disposition ON book_sources(disposition);
    `);
  }

  close() { this.db.close(); }

  upsert({ source, origin = 'web', notes = '', template = '' }) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('source 必须是单条书源对象');
    const key = identityKey(source);
    if (!source.bookSourceUrl) throw new Error('source.bookSourceUrl 缺失，无法计算 identity_key');
    // 规范书源数据保真存储：规则内可能出现站点 API 的 token= 代码（非用户凭据）；
    // 元数据与报告摘要仍强制脱敏断言，避免 PAT/Cookie 落库。
    const json = JSON.stringify(source);
    const hash = sourceHash(source);
    const now = new Date().toISOString();
    const safeNotes = assertSafeText(Array.isArray(notes) ? notes.join('；') : notes);
    const safeTpl = assertSafeText(template);
    const existing = this.getByKey(key);
    if (existing) {
      const changed = existing.source_hash !== hash;
      this.db.prepare(`
        UPDATE book_sources SET name=?, url=?, type=?, group_name=?, source_json=?, source_hash=?,
          origin=?, notes=?, template=?, updated_at=?,
          last_validated_at=CASE WHEN ? THEN NULL ELSE last_validated_at END,
          last_validated_at_ms=CASE WHEN ? THEN NULL ELSE last_validated_at_ms END,
          verdict=CASE WHEN ? THEN 'stale' ELSE verdict END,
          disposition=CASE WHEN ? THEN 'REVIEW' ELSE disposition END
        WHERE identity_key=?
      `).run(
        String(source.bookSourceName || ''), String(source.bookSourceUrl || ''), Number(source.bookSourceType ?? 0),
        String(source.bookSourceGroup || ''), json, hash, String(origin), safeNotes, safeTpl, now,
        changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, key
      );
      return { ...this.getByKey(key), updated: true, rules_changed: changed };
    }
    this.db.prepare(`
      INSERT INTO book_sources (identity_key, name, url, type, group_name, source_json, source_hash,
        origin, notes, template, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(key, String(source.bookSourceName || ''), String(source.bookSourceUrl || ''),
      Number(source.bookSourceType ?? 0), String(source.bookSourceGroup || ''), json, hash,
      String(origin), safeNotes, safeTpl, now, now);
    return { ...this.getByKey(key), updated: false, rules_changed: false };
  }

  rowToItem(row) {
    if (!row) return null;
    const { source_json, report_json, log_md, prompt_md, ...rest } = row;
    return {
      ...rest,
      source: JSON.parse(source_json),
      result: report_json ? JSON.parse(report_json) : null,
      log_md: log_md || '',
      prompt_md: prompt_md || '',
      all_four_pass: row.all_four_pass === null ? null : Boolean(row.all_four_pass),
    };
  }

  get(id) {
    return this.rowToItem(this.db.prepare('SELECT * FROM book_sources WHERE id=?').get(Number(id)));
  }

  getByKey(key) {
    return this.rowToItem(this.db.prepare('SELECT * FROM book_sources WHERE identity_key=?').get(String(key)));
  }

  list({ search = '', scope = 'all', days = 3 } = {}) {
    let rows = this.db.prepare('SELECT * FROM book_sources ORDER BY updated_at DESC, id DESC').all().map((r) => this.rowToItem(r));
    if (search) {
      const q = String(search).toLowerCase();
      rows = rows.filter((r) => [r.name, r.url, r.identity_key, r.group_name].some((v) => String(v || '').toLowerCase().includes(q)));
    }
    if (scope === 'successful') rows = rows.filter((r) => r.last_validated_at_ms !== null && r.disposition === 'ENABLE' && r.verdict === 'valid');
    if (scope === 'due') rows = rows.filter((r) => this.isDue(r, days));
    return rows;
  }

  isDue(item, days = 3) {
    const cutoff = Date.now() - Number(days) * DAY_MS;
    return item.last_validated_at_ms === null || item.last_validated_at_ms < cutoff;
  }

  selectDue(days = 3) { return this.list({ scope: 'due', days }); }
  selectSuccessful() { return this.list({ scope: 'successful' }); }

  selectByIds(ids) {
    const set = new Set((ids || []).map(Number).filter(Number.isInteger));
    return this.list().filter((r) => set.has(r.id));
  }

  recordValidation(id, result, { logMd = '', promptMd = '', failGroup = '', preserveSuccess = true } = {}) {
    const now = new Date().toISOString();
    const ok = isSuccess(result);
    assertSafeText(JSON.stringify(result));
    const row = this.get(Number(id));
    if (!row) return null;
    // 基线成功保护：已校验成功的书源是确定成功的；低准确率校验器的失败结果只作诊断记录，
    // 不得清空成功时间点、降级状态或写入「未通过:」标签（合并重复时尤其重要）。
    const wasSuccess = row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid';
    const protectedBaseline = Boolean(preserveSuccess && wasSuccess && !ok);
    const effectiveOk = ok || protectedBaseline;
    const report = protectedBaseline ? { ...result, baseline_protected: true, baseline_note: '已有成功基线受保护，本次失败仅作诊断' } : result;
    // 校验不通过的原因计入分组（group_name 列自动标签 `未通过:原因`）；不污染 source_json 里的 bookSourceGroup，
    // 导出到 KUreader 的 JSON 保持干净；下次校验通过会自动移除该标签。
    const group = protectedBaseline ? stripAutoFailTags(splitGroups(row.group_name)).join(',')
      : mergeFailGroup(row.group_name, failGroup, ok);
    this.db.prepare(`
      UPDATE book_sources SET last_checked_at=?,
        last_validated_at=?, last_validated_at_ms=?,
        verdict=?, disposition=?, all_four_pass=?, report_json=?, log_md=?, prompt_md=?, updated_at=?,
        group_name=?
      WHERE id=?
    `).run(now, effectiveOk ? (protectedBaseline ? row.last_validated_at : now) : null,
      effectiveOk ? (protectedBaseline ? row.last_validated_at_ms : Date.now()) : null,
      effectiveOk ? 'valid' : String(result.verdict || 'unknown'),
      effectiveOk ? 'ENABLE' : String(result.disposition || 'REVIEW'),
      effectiveOk ? 1 : 0, JSON.stringify(report), String(logMd || ''), String(promptMd || ''), now,
      group, Number(id));
    return this.get(Number(id));
  }

  /** 编辑书源后保存回源库：规则变更会清除成功时间并标记 stale；保留已有自动失败分组标签。 */
  updateSource(id, source) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('source 必须是单条书源对象');
    const row = this.get(Number(id));
    if (!row) throw new Error('记录不存在：' + id);
    if (!source.bookSourceUrl) throw new Error('source.bookSourceUrl 缺失，无法计算 identity_key');
    const key = identityKey(source);
    if (key !== row.identity_key) {
      const conflict = this.getByKey(key);
      if (conflict && conflict.id !== row.id) {
        throw Object.assign(new Error(`已存在相同站点地址与类型的书源 #${conflict.id}，无法保存为重复身份`), { status: 409 });
      }
    }
    const json = JSON.stringify(source);
    const hash = sourceHash(source);
    const changed = hash !== row.source_hash;
    const now = new Date().toISOString();
    const autoTags = splitGroups(row.group_name).filter((g) => g.startsWith(AUTO_FAIL_PREFIX));
    const group = [String(source.bookSourceGroup || '').trim(), ...autoTags].filter(Boolean).join(',').slice(0, 160);
    this.db.prepare(`
      UPDATE book_sources SET identity_key=?, name=?, url=?, type=?, group_name=?, source_json=?, source_hash=?, updated_at=?,
        last_validated_at=CASE WHEN ? THEN NULL ELSE last_validated_at END,
        last_validated_at_ms=CASE WHEN ? THEN NULL ELSE last_validated_at_ms END,
        verdict=CASE WHEN ? THEN 'stale' ELSE verdict END,
        disposition=CASE WHEN ? THEN 'REVIEW' ELSE disposition END
      WHERE id=?
    `).run(key, String(source.bookSourceName || ''), String(source.bookSourceUrl || ''), Number(source.bookSourceType ?? 0),
      group, json, hash, now,
      changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, Number(id));
    return { ...this.get(Number(id)), rules_changed: changed };
  }

  /**
   * 用「合并结果」替换一组重复书源（合并工作流收口）：
   * - 组内若已有相同 identity_key 的记录则原地更新（保留 id 与历史），其余旧记录删除；
   * - 组内没有相同身份键时先删除旧记录，再按新身份入库；
   * - 只改本机源库，不触碰 sources/*.json；校验状态由调用方随后刷新。
   */
  replaceGroupWithMerged({ ids = [], source, origin = 'merge', preserveSuccess = true } = {}) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('source 必须是单条书源对象');
    if (!source.bookSourceUrl) throw new Error('source.bookSourceUrl 缺失，无法计算 identity_key');
    const oldRows = (ids || []).map(Number).filter(Number.isInteger).map((id) => this.get(id)).filter(Boolean);
    const key = identityKey(source);
    const keep = oldRows.find((r) => r.identity_key === key) || null;
    // 基线保护优先看即将原地保留的那条记录自身是否成功，避免误用组内其他身份的成功源
    const baseline = (keep && isRowSuccessItem(keep)) ? keep : oldRows.find(isRowSuccessItem) || null;
    const deletedIds = oldRows.filter((r) => !keep || r.id !== keep.id).map((r) => r.id);
    const deleted = deletedIds.length ? this.delete(deletedIds) : 0;
    const saved = keep ? this.updateSource(keep.id, source) : this.upsert({ source, origin });
    // 基线成功保护：组内已有确定成功的书源且合并未改动其关键规则时，保留成功时间点与状态，
    // 不因规则外字段补齐或低准确率校验器误判而降级。
    let baselineProtected = false;
    if (preserveSuccess && baseline && baseline.identity_key === key && rulesCompatible(baseline.source, source)) {
      const baseGroup = stripAutoFailTags(splitGroups(String(source.bookSourceGroup || ''))).join(',');
      this.db.prepare(`
        UPDATE book_sources SET last_validated_at=?, last_validated_at_ms=?,
          verdict='valid', disposition='ENABLE', all_four_pass=1, group_name=? WHERE id=?
      `).run(baseline.last_validated_at, baseline.last_validated_at_ms,
        mergeFailGroup(baseGroup, '', true), saved.id);
      baselineProtected = true;
    }
    return {
      item: this.get(saved.id),
      replaced_ids: oldRows.map((r) => r.id),
      deleted_ids: deletedIds,
      deleted_count: deleted,
      kept_id: keep ? keep.id : null,
      baseline_protected: baselineProtected,
      baseline_id: baseline ? baseline.id : null,
    };
  }

  /**
   * 历史数据回填：早期校验失败的记录分组里还没有 `未通过:<原因>` 标签时补写；
   * 若已有笼统的「未通过:部分链路失败」而新原因更具体（如「部分链路失败（目录）」），也升级为具体原因。
   * labelFn(result, row) 返回失败原因文本；只改 group_name 列，不写书源 JSON，幂等可重跑。
   */
  backfillFailGroups(labelFn) {
    if (typeof labelFn !== 'function') return 0;
    const rows = this.list();
    const stmt = this.db.prepare('UPDATE book_sources SET group_name=? WHERE id=?');
    const GENERIC_PARTIAL = AUTO_FAIL_PREFIX + '部分链路失败';
    let updated = 0;
    for (const r of rows) {
      if (!r.last_checked_at) continue;
      if (r.disposition === 'ENABLE' && r.verdict === 'valid') continue;
      const label = labelFn(r.result || { verdict: r.verdict, disposition: r.disposition, all_four_pass: r.all_four_pass }, r);
      if (!label) continue;
      const cur = String(r.group_name || '');
      const autoTags = splitGroups(cur).filter((g) => g.startsWith(AUTO_FAIL_PREFIX));
      if (autoTags.length) {
        const moreSpecific = autoTags.length === 1 && autoTags[0] === GENERIC_PARTIAL
          && label !== '部分链路失败' && String(label).startsWith('部分链路失败');
        if (!moreSpecific) continue;
        const base = stripAutoFailTags(splitGroups(cur)).join(',');
        const group = mergeFailGroup(base, label, false);
        if (group && group !== cur) { stmt.run(group, r.id); updated += 1; }
        continue;
      }
      const group = mergeFailGroup(cur, label, false);
      if (group && group !== cur) { stmt.run(group, r.id); updated += 1; }
    }
    return updated;
  }

  /** 从历史校验报告回填元数据；不覆盖库中已有的更新时间与成功时间点。 */
  importValidation(id, rec) {
    const ok = isSuccess(rec);
    const checkedAt = rec.checked_at || null;
    const ms = ok && checkedAt ? Date.parse(checkedAt) : null;
    const summary = {
      verdict: rec.verdict, disposition: rec.disposition, error_kind: rec.error_kind,
      all_four_pass: Boolean(rec.all_four_pass), checked_at: checkedAt,
      human_explanation: rec.human_explanation, suggestion: rec.suggestion,
      prior_tags: rec.prior_tags, latency_ms: rec.latency_ms, http_status: rec.http_status,
      source_id: rec.source_id, rules_hash: rec.rules_hash,
    };
    assertSafeText(JSON.stringify(summary));
    this.db.prepare(`
      UPDATE book_sources SET
        last_checked_at=COALESCE(last_checked_at, ?),
        last_validated_at=CASE WHEN last_validated_at IS NULL THEN ? ELSE last_validated_at END,
        last_validated_at_ms=CASE WHEN last_validated_at_ms IS NULL THEN ? ELSE last_validated_at_ms END,
        verdict=?,
        disposition=?,
        all_four_pass=?,
        report_json=CASE WHEN report_json IS NULL THEN ? ELSE report_json END
      WHERE id=?
    `).run(checkedAt, ok ? checkedAt : null, Number.isFinite(ms) ? ms : null,
      String(rec.verdict || 'unknown'), String(rec.disposition || 'REVIEW'),
      rec.all_four_pass ? 1 : 0, JSON.stringify(summary), Number(id));
    return this.get(id);
  }

  /**
   * 合并手机客户端（酷阅 / Legado）导出的校验结果（由 tools/db/client-merge.js 解析规划后调用）：
   * - entries: [{ id, ok, failGroups: string[], clientGroup, clientError }]
   * - 成功：verdict=valid / disposition=ENABLE，写成功时间点，并清除 `未通过:` 标签；
   * - 失败：verdict=unknown / disposition=REVIEW，error_kind 与分组标签写客户端给出的失败原因
   *   （如「网站失效」「搜索目录失效」「校验超时」），替换掉旧的自动失败标签；
   * - 只更新校验状态与分组标签列，不改书源 JSON 与规则；校验报告标注 source=client 便于区分来源。
   */
  applyClientValidation(entries, { source = 'client', checkedAt = null } = {}) {
    const now = checkedAt || new Date().toISOString();
    const ms = Date.parse(now);
    const stmt = this.db.prepare(`
      UPDATE book_sources SET last_checked_at=?, last_validated_at=?, last_validated_at_ms=?,
        verdict=?, disposition=?, all_four_pass=?, report_json=?, log_md=?, prompt_md=?, updated_at=?, group_name=?,
        source_json=?, source_hash=?
      WHERE id=?
    `);
    const updatedIds = [];
    let success = 0, failed = 0, skipped = 0;
    for (const e of entries || []) {
      const row = this.get(Number(e.id));
      if (!row) { skipped += 1; continue; }
      const ok = Boolean(e.ok);
      const rawGroups = Array.isArray(e.failGroups) ? e.failGroups.map((g) => String(g || '').trim()).filter(Boolean) : [];
      const groups = ok ? [] : (rawGroups.length ? rawGroups : ['客户端校验未通过']);
      const label = ok ? '' : groups[0].slice(0, 40);
      const clientError = redactDeep(String(e.clientError || '')).slice(0, 200);
      const clientGroup = redactDeep(String(e.clientGroup || '')).slice(0, 160);
      const result = {
        verdict: ok ? 'valid' : 'unknown',
        disposition: ok ? 'ENABLE' : 'REVIEW',
        error_kind: ok ? null : label,
        authoritative: true,
        source,
        all_four_pass: ok,
        failed_stages: [],
        failed_stage_labels: [],
        kuyue_groups: groups,
        stage_matrix: {},
        checked_at: now,
        duration_ms: 0,
        human_explanation: ok
          ? '手机客户端校验通过（分组未标记失效）'
          : `手机客户端校验未通过：${groups.join('、')}`,
        client: { group: clientGroup, error: clientError },
      };
      assertSafeText(JSON.stringify(result));
      // 旧分组里可能残留客户端历史写入的失效标签（如「游戏,待验证,校验超时」），合并时统一剔除，
      // 再用本次客户端结果决定是否追加 `未通过:<原因>`；书源 JSON 的 bookSourceGroup 同步为干净分组。
      const baseTokens = stripAutoFailTags(splitGroups(row.group_name)).filter((g) => !CLIENT_FAIL_TOKEN_RE.test(g));
      const base = baseTokens.join(',');
      const group = ok ? base : mergeFailGroup(base, label, false);
      const srcGroupTokens = splitGroups(row.source.bookSourceGroup);
      const cleanSrcGroupTokens = srcGroupTokens.filter((g) => !CLIENT_FAIL_TOKEN_RE.test(g));
      let sourceJson = JSON.stringify(row.source);
      let sourceHashValue = row.source_hash;
      if (cleanSrcGroupTokens.length !== srcGroupTokens.length) {
        const nextSource = { ...row.source, bookSourceGroup: cleanSrcGroupTokens.join(',') };
        sourceJson = JSON.stringify(nextSource);
        sourceHashValue = sourceHash(nextSource);
      }
      const logMd = [
        '# 手机客户端校验结果',
        '',
        `- 来源：${source}`,
        `- 导入时间：${now}`,
        `- 结果：${ok ? '通过（未标记失效）' : '未通过'}`,
        ok ? null : `- 失败原因：${groups.join('、')}`,
        clientGroup ? `- 客户端分组：${clientGroup}` : null,
        clientError ? `- 客户端报错：${clientError}` : null,
      ].filter((x) => x !== null).join('\n') + '\n';
      stmt.run(now, ok ? now : null, ok ? ms : null,
        result.verdict, result.disposition, ok ? 1 : 0,
        JSON.stringify(result), logMd, '', now, group, sourceJson, sourceHashValue, row.id);
      if (ok) success += 1; else failed += 1;
      updatedIds.push(row.id);
    }
    return {
      source, checked_at: now,
      total: (entries || []).length, updated: success + failed,
      success, failed, skipped, ids: updatedIds,
    };
  }

  /** 修改分组：分组不属于规则字段，不清除已校验成功时间点。 */
  updateGroup(id, groupName) {
    const row = this.get(Number(id));
    if (!row) throw new Error('记录不存在：' + id);
    const group = assertSafeText(String(groupName ?? '').trim()).slice(0, 120);
    const source = { ...row.source, bookSourceGroup: group };
    const json = JSON.stringify(source);
    const now = new Date().toISOString();
    this.db.prepare('UPDATE book_sources SET group_name=?, source_json=?, source_hash=?, updated_at=? WHERE id=?')
      .run(group, json, sourceHash(source), now, Number(id));
    return this.get(Number(id));
  }

  delete(ids) {
    const set = (ids || []).map(Number).filter(Number.isInteger);
    if (!set.length) return 0;
    const stmt = this.db.prepare('DELETE FROM book_sources WHERE id=?');
    let count = 0;
    for (const id of set) count += stmt.run(id).changes;
    return count;
  }

  exportJson(items) {
    const out = (items || []).map((r) => (typeof r === 'number' ? this.get(r)?.source : r.source || r));
    return out.filter(Boolean);
  }

  stats(days = 3) {
    const rows = this.list();
    const successful = rows.filter((r) => r.last_validated_at_ms !== null && r.disposition === 'ENABLE' && r.verdict === 'valid');
    const due = rows.filter((r) => this.isDue(r, days));
    const lastChecked = rows.map((r) => r.last_checked_at).filter(Boolean).sort().pop() || null;
    return {
      total: rows.length,
      successful: successful.length,
      due_not_successful_within_days: due.length,
      days,
      last_checked_at: lastChecked,
      db_path: this.dbPath,
    };
  }
}

module.exports = { LibraryStore, DEFAULT_DB, DAY_MS, identityKey, sourceHash, isSuccess, AUTO_FAIL_PREFIX, mergeFailGroup };
