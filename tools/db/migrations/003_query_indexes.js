'use strict';
/** 迁移 003：列表筛选、批量校验与任务查询相关索引（P2 性能优化）。 */
module.exports = {
  version: 3,
  name: 'query_indexes',
  up(db) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_bs_name ON book_sources(name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_bs_updated ON book_sources(updated_at);
      CREATE INDEX IF NOT EXISTS idx_bs_checked ON book_sources(last_checked_at);
      CREATE INDEX IF NOT EXISTS idx_bs_verdict ON book_sources(verdict, disposition);
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, type);
      CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at);
      CREATE INDEX IF NOT EXISTS idx_job_items_job ON job_items(job_id, status, seq);
      CREATE INDEX IF NOT EXISTS idx_backup_created ON backup_records(created_at);
    `);
  },
};
