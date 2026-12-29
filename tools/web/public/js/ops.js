/** 任务与备份运维面板：接入 /api/jobs、/api/backup、/api/meta，支持刷新重连、取消/重试与二次确认恢复 */
import { $, api, esc, toast } from './utils.js';
import { actions } from './bridge.js';

const ACTIVE = new Set(['queued', 'running']);
let pollTimer = null;
let restoreTarget = '';

function fmtTime(s) {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleString('zh-CN', { hour12: false });
}

function fmtBytes(n) {
  if (!Number.isFinite(Number(n))) return '—';
  const b = Number(n);
  return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(2) + ' MB';
}

function statusLabel(s) {
  return ({ queued: '排队中', running: '进行中', succeeded: '已完成', failed: '失败', cancelled: '已取消' })[s] || s || '—';
}

function ensurePolling(activeCount) {
  if (activeCount > 0 && !pollTimer) {
    pollTimer = setInterval(async () => {
      try { await loadJobs(); } catch (_) { /* 轮询失败不打断界面 */ }
    }, 1500);
  } else if (activeCount === 0 && pollTimer) {
    clearInterval(pollTimer); pollTimer = null;
    actions.refreshLib?.().catch(() => {});
  }
}

export async function loadMeta() {
  const meta = await api('/api/meta');
  $('ops-meta').innerHTML = [
    `Schema：${esc(meta.schema?.schema_version ?? meta.schema?.version ?? meta.schema?.user_version ?? '—')}`,
    `运行库：${esc(meta.runtime_db || '—')}`,
    `备份目录：${esc(meta.backup_dir || '—')}`,
    `自动备份：${meta.auto_backup ? '开启' : '关闭'}（保留 ${esc(meta.backup_keep ?? '—')} 份）`,
    `降级状态：${meta.degraded ? '是（' + esc((meta.degraded_reasons || []).join('、')) + '）' : '否'}`,
  ].map((x) => `<div>${x}</div>`).join('');
  return meta;
}

export async function loadJobs() {
  const data = await api('/api/jobs?limit=50');
  const jobs = data.jobs || [];
  const active = jobs.filter((j) => ACTIVE.has(j.status)).length;
  $('ops-job-active').textContent = `共 ${data.total ?? jobs.length} 条 · 进行中 ${active}`;
  $('nav-ops-count').textContent = String(data.total ?? jobs.length);
  if (!jobs.length) {
    $('ops-jobs').innerHTML = '<div class="ops-item ops-item-meta">暂无持久化任务；可提交异步校验任务。</div>';
    ensurePolling(0);
    return data;
  }
  $('ops-jobs').innerHTML = jobs.map((j) => {
    const pct = j.total ? Math.round((j.completed || 0) / j.total * 100) : 0;
    const canCancel = ACTIVE.has(j.status);
    const canRetry = j.status === 'failed' || j.status === 'cancelled';
    return `<div class="ops-item" data-job-id="${esc(j.id)}">
      <div class="ops-item-head"><span class="ops-item-title">#${esc(j.id)} · ${esc(j.type)} · ${esc(statusLabel(j.status))}</span>
        <span class="ops-badge">${pct}%</span></div>
      <div class="ops-item-meta">${j.completed || 0}/${j.total || 0} 条 · 成功 ${j.success || 0} / 失败 ${j.failed || 0} · ${esc(fmtTime(j.created_at))}${j.current_item ? ' · 当前：' + esc(j.current_item) : ''}</div>
      ${j.error ? `<div class="ops-item-meta">错误：${esc(typeof j.error === 'string' ? j.error : (j.error.message || '未知'))}</div>` : ''}
      <div class="ops-item-actions">
        ${canCancel ? `<button class="btn" data-op="cancel" data-id="${esc(j.id)}">取消任务</button>` : ''}
        ${canRetry ? `<button class="btn" data-op="retry" data-id="${esc(j.id)}">重试任务</button>` : ''}
      </div>
    </div>`;
  }).join('');
  ensurePolling(active);
  return data;
}

export async function loadBackups() {
  const data = await api('/api/backup');
  const list = data.backups || [];
  const totalBytes = list.reduce((s, b) => s + (Number(b.bytes) || 0), 0);
  $('ops-backup-count').textContent = `共 ${list.length} 份 · 占盘 ${fmtBytes(totalBytes)} · 保留 ${esc(data.keep ?? '—')}`;
  if (!list.length) {
    $('ops-backups').innerHTML = '<div class="ops-item ops-item-meta">暂无备份；点击「创建备份」生成运行库快照。</div>';
    return data;
  }
  $('ops-backups').innerHTML = list.map((b) => `<div class="ops-item">
    <div class="ops-item-head"><span class="ops-item-title">${esc(b.filename)}</span><span class="ops-badge">${esc(b.integrity || '—')}</span></div>
    <div class="ops-item-meta">${esc(fmtBytes(b.bytes))} · ${esc(fmtTime(b.created_at))} · ${esc(b.reason || 'manual')} · schema ${esc(b.schema_version ?? '—')}</div>
    <div class="ops-item-actions">
      <button class="btn" data-op="verify" data-file="${esc(b.filename)}">校验</button>
      <button class="btn danger" data-op="restore" data-file="${esc(b.filename)}">恢复（二次确认）</button>
    </div>
  </div>`).join('');
  return data;
}

async function submitValidateJob() {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const res = await api('/api/jobs', {
    type: 'validate', scope: 'due', days: 3, workers: 4,
    idempotencyKey: 'ops-due3-' + day,
  });
  toast(res.deduped ? '已附着到进行中的异步校验任务' : `已提交异步校验任务 #${res.job?.id}`, 'ok');
  await loadJobs();
}

async function handleJobOp(op, id) {
  const res = await api(`/api/jobs/${encodeURIComponent(id)}/${op}`, {});
  toast(op === 'cancel' ? '已请求取消任务' : '已重试任务', 'ok');
  await loadJobs();
  return res;
}

async function handleBackupOp(op, filename) {
  if (op === 'verify') {
    const res = await api('/api/backup/verify', { filename });
    toast(res.ok ? '备份校验通过' : '备份校验未通过', res.ok ? 'ok' : 'err');
    return res;
  }
  if (op === 'restore') {
    restoreTarget = filename;
    $('restore-target').textContent = '目标备份：' + filename;
    $('restore-confirm-input').value = '';
    $('restore-modal').classList.add('open');
    return null;
  }
  return null;
}

function closeRestoreModal() {
  $('restore-modal').classList.remove('open');
  restoreTarget = '';
}

export function initOps() {
  $('ops-refresh').addEventListener('click', refreshAll);
  $('ops-job-list-refresh').addEventListener('click', () => loadJobs().then(() => toast('任务列表已刷新', 'ok')).catch((e) => toast(e.message, 'err')));
  $('ops-job-validate').addEventListener('click', () => submitValidateJob().catch((e) => toast(e.message, 'err')));
  $('ops-backup-create').addEventListener('click', () => api('/api/backup', { reason: 'manual-web', triggerOp: 'ops-manual' })
    .then((r) => toast('已创建备份：' + r.backup?.filename, 'ok'))
    .then(loadBackups).catch((e) => toast(e.message, 'err')));
  $('ops-backup-prune').addEventListener('click', () => api('/api/backup/prune', {})
    .then((r) => toast(`已清理旧备份，剩余 ${r.backups?.length ?? 0} 份`, 'ok'))
    .then(loadBackups).catch((e) => toast(e.message, 'err')));

  $('ops-jobs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-op]');
    if (!btn) return;
    const op = btn.dataset.op;
    if (op === 'cancel' || op === 'retry') handleJobOp(op, btn.dataset.id).catch((err) => toast(err.message, 'err'));
  });
  $('ops-backups').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-op]');
    if (!btn) return;
    handleBackupOp(btn.dataset.op, btn.dataset.file).catch((err) => toast(err.message, 'err'));
  });

  $('restore-close').addEventListener('click', closeRestoreModal);
  $('restore-cancel').addEventListener('click', closeRestoreModal);
  $('restore-confirm').addEventListener('click', () => {
    if ($('restore-confirm-input').value.trim() !== 'RESTORE') {
      toast('请输入 RESTORE 以确认恢复', 'err');
      return;
    }
    const target = restoreTarget;
    api('/api/backup/restore', { filename: target, confirm: true })
      .then(() => { closeRestoreModal(); toast('已从备份恢复运行库', 'ok'); return refreshAll(); })
      .catch((err) => toast('恢复失败：' + err.message, 'err'));
  });

  refreshAll().catch((err) => toast('运维面板初始化失败：' + err.message, 'err'));
}

export async function refreshAll() {
  await Promise.all([loadMeta(), loadJobs(), loadBackups()]);
}

actions.initOps = initOps;
