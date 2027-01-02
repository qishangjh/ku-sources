#!/usr/bin/env node
'use strict';
/**
 * 抓取源库 CLI（默认只存不导出，除非显式 export）。
 *   node tools/db/cli.js import --url <URL> | --source <file.json>
 *   node tools/db/cli.js import-existing           # 一次性导入项目已有全部书源与历史校验结果
 *   node tools/db/cli.js list [--scope all|successful|due] [--days 3]
 *   node tools/db/cli.js stats [--days 3]
 *   node tools/db/cli.js validate --scope all|due|selected [--ids 1,2]
 *   node tools/db/cli.js export --scope selected|successful [--ids 1,2] [--out file.json]
 *   node tools/db/cli.js group --ids 1,2 --name "综合小说"
 *   node tools/db/cli.js dedupe [--threshold 0.86] [--include-preserved]
 *   node tools/db/cli.js apply-merge --ids 1,2,3 --source <合并后的书源.json> [--no-validate]  # 替换重复组并自动校验
 *   node tools/db/cli.js merge-client --file <客户端导出.json> [--group-only] [--dry-run]      # 合并手机客户端校验结果
 *   node tools/db/cli.js delete --ids 1,2
 *   node tools/db/cli.js migrate                                         # 查看/执行 schema 迁移
 *   node tools/db/cli.js backup [--reason manual]                        # 原生 VACUUM INTO 手动备份
 *   node tools/db/cli.js backups                                         # 备份列表
 *   node tools/db/cli.js prune-backups [--keep 20] [--max-age-days 0]    # 备份保留策略清理
 *   node tools/db/cli.js verify-backup --file backup-xxx.sqlite          # 备份完整性校验
 *   node tools/db/cli.js restore --file backup-xxx.sqlite --confirm      # 一键恢复（必须 --confirm）
 *   node tools/db/cli.js periodic-backup [--interval-hours 24]           # 距上次备份超时则创建
 *   node tools/db/cli.js jobs [--status failed] [--type validate] [--limit 50]
 *   node tools/db/cli.js job --id <jobId>                                # 查看任务与任务项
 *   node tools/db/cli.js jobs-cleanup [--days 7] [--keep-latest 0]
 */
const fs = require('node:fs');
const path = require('node:path');
const { LibraryStore } = require('./store');
const { JobManager } = require('./jobs');
const { importExistingSources } = require('./import-existing');
const { mapWithConcurrency } = require('./pool');
const { detectDuplicates } = require('./dedupe');
const { planClientMerge } = require('./client-merge');
const { extractFromInput } = require('../mvp/src/extract');
const { checkSource, validateS0 } = require('../mvp/src/check');
const { buildPrompt } = require('../mvp/src/prompt');
const { makeLogMd } = require('../mvp/src/log');

function arg(name, def = '') {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
function idsArg() {
  return String(arg('ids', '')).split(',').map((x) => Number(x.trim())).filter(Number.isInteger);
}
function brief(row) {
  return {
    id: row.id, name: row.name, url: row.url, type: row.type,
    disposition: row.disposition, verdict: row.verdict,
    successful: row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid',
    last_checked_at: row.last_checked_at, last_validated_at: row.last_validated_at,
    notes: row.notes, template: row.template,
  };
}

async function validateOne(store, row, timeoutMs, preserveSuccess = true, scriptProbe = false) {
  const s0 = validateS0(row.source);
  const result = s0.length
    ? { verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true,
        stage_matrix: {}, all_four_pass: false, kuyue_groups: [], steps: [], log: [{ at: new Date().toISOString(), phase: 'S0', message: '契约校验失败: ' + s0.join('; ') }],
        evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0 }
    : await checkSource(row.source, { timeoutMs, scriptProbe });
  const logMd = makeLogMd(row.source, result, row.notes ? [row.notes] : []);
  const promptMd = buildPrompt({ source: row.source, result, extractNotes: row.notes ? [row.notes] : [] });
  const failGroup = (Array.isArray(result.kuyue_groups) && result.kuyue_groups.find(Boolean)) || result.error_kind || result.verdict || '';
  const updated = store.recordValidation(row.id, result, { logMd, promptMd, failGroup, preserveSuccess });
  return { id: row.id, name: row.name, verdict: updated.verdict, disposition: updated.disposition,
    all_four_pass: updated.all_four_pass, last_validated_at: updated.last_validated_at };
}

async function main() {
  const cmd = process.argv[2] || 'stats';
  const store = new LibraryStore();
  try {
    if (cmd === 'import') {
      const url = arg('url');
      const sourceFile = arg('source');
      let source, notes = [], template = '', origin = 'cli';
      if (sourceFile) {
        const parsed = JSON.parse(fs.readFileSync(sourceFile, 'utf-8'));
        source = Array.isArray(parsed) ? parsed[0] : parsed;
        origin = 'upload';
      } else if (url) {
        const info = await extractFromInput({ url, useTemplate: arg('template', 'auto') !== 'off' });
        source = info.draft;
        notes = info.notes;
        template = info.template || 'generic';
        origin = 'url';
      } else {
        throw new Error('用法：import --url <URL> | --source <单条书源.json>');
      }
      const saved = store.upsert({ source, origin, notes, template });
      console.log(JSON.stringify({ action: 'imported', ...brief(saved), rules_changed: saved.rules_changed }, null, 2));
      return 0;
    }
    if (cmd === 'import-existing') {
      console.log(JSON.stringify(importExistingSources({ store }), null, 2));
      return 0;
    }
    if (cmd === 'list' || cmd === 'stats') {
      const days = Number(arg('days', 3));
      const scope = arg('scope', 'all');
      if (cmd === 'stats') console.log(JSON.stringify(store.stats(days), null, 2));
      else console.log(JSON.stringify(store.list({ scope, days }).map(brief), null, 2));
      return 0;
    }
    if (cmd === 'validate') {
      const scope = arg('scope', 'all');
      const days = Number(arg('days', 3));
      let rows = scope === 'due' ? store.selectDue(days)
        : scope === 'selected' ? store.selectByIds(idsArg())
          : store.list();
      if (!rows.length) { console.log(JSON.stringify({ scope, total: 0, results: [] }, null, 2)); return 0; }
      const timeoutMs = Number(arg('timeout', 10000));
      const workers = Math.max(1, Math.min(24, Number(arg('workers', 4))));
      const scriptProbe = process.argv.includes('--script-probe');
      const results = await mapWithConcurrency(rows, workers, async (row) => {
        try { return await validateOne(store, row, timeoutMs, true, scriptProbe); }
        catch (e) { return { id: row.id, name: row.name, error: String(e.message || e) }; }
      });
      console.log(JSON.stringify({ scope, total: rows.length, workers,
        successful: results.filter((r) => r.disposition === 'ENABLE' && r.verdict === 'valid').length,
        results }, null, 2));
      return 0;
    }
    if (cmd === 'export') {
      const scope = arg('scope', 'selected');
      const items = scope === 'successful' ? store.selectSuccessful() : store.selectByIds(idsArg());
      const out = store.exportJson(items);
      const outFile = arg('out');
      const text = JSON.stringify(out, null, 2) + '\n';
      if (outFile) {
        fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
        fs.writeFileSync(outFile, text, 'utf-8');
        console.log(JSON.stringify({ exported: out.length, scope, out: outFile }, null, 2));
      } else {
        process.stdout.write(text);
      }
      return 0;
    }
    if (cmd === 'dedupe') {
      const threshold = Math.max(0.5, Math.min(1, Number(arg('threshold', 0.86))));
      const result = detectDuplicates(
        store.listForFilter({ sort: 'manual', summary: true, withSource: true }).map((r) => ({ ...brief(r), source: r.source })),
        { threshold },
      );
      const groups = arg('include-preserved') ? result.groups : result.groups.filter((g) => !g.preserved_collision);
      console.log(JSON.stringify({ threshold, groups, summary: {
        total_groups: groups.length,
        recommended_delete_count: groups.reduce((s, g) => s + g.recommended_delete_ids.length, 0),
        preserved_collision_hidden: result.groups.length - groups.length,
      } }, null, 2));
      return 0;
    }
    if (cmd === 'apply-merge') {
      const sourceFile = arg('source');
      if (!sourceFile) throw new Error('用法：apply-merge --ids 1,2,3 --source <合并后的书源.json> [--no-validate]');
      const parsed = JSON.parse(fs.readFileSync(sourceFile, 'utf-8'));
      const source = Array.isArray(parsed) ? parsed[0] : parsed;
      const s0 = validateS0(source);
      if (s0.length) throw new Error('合并书源契约校验未通过：' + s0.join('；') + '，源库未改动');
      const rep = store.replaceGroupWithMerged({ ids: idsArg(), source, origin: 'merge' });
      const out = { action: 'applied-merge', replaced_ids: rep.replaced_ids, deleted_ids: rep.deleted_ids,
        kept_id: rep.kept_id, baseline_protected: rep.baseline_protected, ...brief(store.get(rep.item.id)) };
      if (!process.argv.includes('--no-validate')) {
        out.validation = await validateOne(store, store.get(rep.item.id), Number(arg('timeout', 10000)), rep.baseline_protected);
      }
      console.log(JSON.stringify(out, null, 2));
      return 0;
    }
    if (cmd === 'merge-client') {
      const file = arg('file');
      if (!file) throw new Error('用法：merge-client --file <客户端导出.json> [--group-only] [--dry-run]');
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const sources = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.sources) ? parsed.sources : [parsed]);
      const plan = planClientMerge(sources, store.listLite(), { groupOnly: process.argv.includes('--group-only') });
      const dryRun = process.argv.includes('--dry-run');
      const sourceLabel = 'client:' + path.basename(file);
      const applied = dryRun ? null : store.applyClientValidation(plan.entries, { source: sourceLabel });
      const appliedBrief = applied ? { ...applied, ids: undefined, updated_ids_count: applied.ids.length } : null;
      console.log(JSON.stringify({
        action: dryRun ? 'merge-client-plan' : 'merge-client',
        file, dry_run: dryRun,
        summary: plan.summary,
        applied: appliedBrief,
        unmatched: plan.unmatched,
        stats: store.stats(Number(arg('days', 7))),
      }, null, 2));
      return 0;
    }
    if (cmd === 'group') {
      const name = arg('name');
      const changed = idsArg().map((id) => {
        try { return store.updateGroup(id, name); } catch (e) { return { id, error: e.message }; }
      });
      console.log(JSON.stringify({ updated: changed.filter((x) => x.id && !x.error).length, items: changed.map((x) => brief(x)) }, null, 2));
      return 0;
    }
    if (cmd === 'delete') {
      const count = store.delete(idsArg());
      console.log(JSON.stringify({ deleted: count }, null, 2));
      return 0;
    }
    if (cmd === 'migrate') {
      console.log(JSON.stringify({ schema: store.schemaInfo(), migration_report: store.migrationReport }, null, 2));
      return 0;
    }
    if (cmd === 'backup') {
      const meta = store.createBackup({ reason: arg('reason', 'manual'), triggerOp: 'cli', keep: Number(arg('keep', 0)) || undefined });
      console.log(JSON.stringify(meta, null, 2));
      return 0;
    }
    if (cmd === 'backups') {
      console.log(JSON.stringify({ backup_dir: store.backupDir, count: store.listBackups().length, backups: store.listBackups() }, null, 2));
      return 0;
    }
    if (cmd === 'prune-backups') {
      const keep = Number(arg('keep', 20)) || 20;
      const maxAgeDays = Number(arg('max-age-days', 0)) || 0;
      const r = store.pruneBackups({ keep, maxAgeDays });
      console.log(JSON.stringify({ ...r, keep, max_age_days: maxAgeDays }, null, 2));
      return 0;
    }
    if (cmd === 'verify-backup') {
      const file = arg('file');
      if (!file) throw new Error('用法：verify-backup --file <备份文件名或路径>');
      console.log(JSON.stringify(store.verifyBackup(file), null, 2));
      return 0;
    }
    if (cmd === 'restore') {
      const file = arg('file');
      if (!file) throw new Error('用法：restore --file <备份文件名或路径> --confirm');
      const r = store.restoreFromBackup(file, { confirm: process.argv.includes('--confirm') });
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }
    if (cmd === 'periodic-backup') {
      const r = store.createPeriodicBackup({ intervalHours: Number(arg('interval-hours', 24)) || 24, reason: arg('reason', 'periodic'), triggerOp: 'cli-periodic' });
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }
    if (cmd === 'jobs' || cmd === 'job' || cmd === 'jobs-cleanup') {
      const jobs = new JobManager(store);
      if (cmd === 'jobs') {
        const status = arg('status') ? arg('status').split(',').map((x) => x.trim()).filter(Boolean) : null;
        const out = jobs.listJobs({ type: arg('type') || null, status, limit: Number(arg('limit', 50)) || 50, offset: Number(arg('offset', 0)) || 0 });
        console.log(JSON.stringify(out, null, 2));
        return 0;
      }
      if (cmd === 'job') {
        const id = arg('id');
        if (!id) throw new Error('用法：job --id <jobId>');
        const job = jobs.getJob(id, { withItems: true });
        if (!job) throw new Error('任务不存在：' + id);
        console.log(JSON.stringify(job, null, 2));
        return 0;
      }
      const r = jobs.cleanupJobs({ olderThanDays: Number(arg('days', 7)), keepLatest: Number(arg('keep-latest', 0)) || 0 });
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }
    throw new Error(`未知命令：${cmd}`);
  } finally { store.close(); }
}

main().catch((e) => { console.error('错误：' + e.message); process.exit(2); });
