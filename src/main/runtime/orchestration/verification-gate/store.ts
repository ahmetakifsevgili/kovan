import { randomUUID } from 'node:crypto'
import type Database from '../../../sqlite/sync-database'
import type { AutomationPrecheckResult } from '../../../../shared/automations/history/automation-run'
import type { VerificationStatus } from '../../../../shared/orchestration/done-criteria'
import { DoneCriteriaParams } from '../../../../shared/rpc-contract/orchestration/done-criteria-params'

export type VerificationRow = {
  id: string
  task_id: string
  dispatch_id: string
  round: number
  status: VerificationStatus
  commands: string
  tree_fingerprint: string | null
  started_at: string
  completed_at: string | null
}

// No foreign keys: a later migration that rebuilds `tasks` would cascade and silently open the gate.
export function installVerificationGate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kovan_task_criteria (
      task_id TEXT PRIMARY KEY,
      commands TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS kovan_task_verifications (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      dispatch_id TEXT NOT NULL,
      round INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('running','passed','failed','unverifiable','interrupted')),
      commands TEXT NOT NULL DEFAULT '[]',
      tree_fingerprint TEXT,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS kovan_verifications_dispatch ON kovan_task_verifications(dispatch_id);
    CREATE INDEX IF NOT EXISTS kovan_verifications_task ON kovan_task_verifications(task_id);
    CREATE UNIQUE INDEX IF NOT EXISTS kovan_verifications_running
      ON kovan_task_verifications(dispatch_id) WHERE status = 'running';
    UPDATE kovan_task_verifications SET status = 'interrupted', completed_at = datetime('now')
      WHERE status = 'running';
    DELETE FROM kovan_task_verifications WHERE task_id NOT IN (SELECT id FROM tasks);
    DELETE FROM kovan_task_criteria WHERE task_id NOT IN (SELECT id FROM tasks);
  `)
}

export function writeTaskCriteria(db: Database.Database, taskId: string, commands: string[]): void {
  db.prepare('INSERT INTO kovan_task_criteria (task_id, commands) VALUES (?, ?)').run(
    taskId,
    JSON.stringify(DoneCriteriaParams.parse(commands))
  )
}

export function readTaskCriteria(db: Database.Database, taskId: string): string[] | undefined {
  const row = db.prepare('SELECT commands FROM kovan_task_criteria WHERE task_id = ?').get(taskId)
  return typeof row?.commands === 'string' ? JSON.parse(row.commands) : undefined
}

export function latestVerification(
  db: Database.Database,
  scope: { taskId: string } | { dispatchId: string }
): VerificationRow | undefined {
  const key = 'taskId' in scope ? 'task_id' : 'dispatch_id'
  const id = 'taskId' in scope ? scope.taskId : scope.dispatchId
  return db
    .prepare(`SELECT * FROM kovan_task_verifications WHERE ${key} = ? ORDER BY rowid DESC LIMIT 1`)
    .get(id) as VerificationRow | undefined
}

export function failedVerificationCount(db: Database.Database, dispatchId: string): number {
  return Number(
    db
      .prepare(`SELECT count(*) AS count FROM kovan_task_verifications
    WHERE dispatch_id = ? AND status IN ('failed', 'unverifiable')`)
      .get(dispatchId)?.count
  )
}

export function startVerification(
  db: Database.Database,
  taskId: string,
  dispatchId: string
): VerificationRow {
  const id = randomUUID()
  return db
    .prepare(`INSERT INTO kovan_task_verifications (id, task_id, dispatch_id, round, status)
    SELECT ?, ?, ?, coalesce(max(round), 0) + 1, 'running'
    FROM kovan_task_verifications WHERE dispatch_id = ? AND status <> 'interrupted'
    RETURNING *`)
    .get(id, taskId, dispatchId, dispatchId) as VerificationRow
}

export function finishVerification(
  db: Database.Database,
  id: string,
  status: Exclude<VerificationStatus, 'running'>,
  results: AutomationPrecheckResult[],
  fingerprint: string | null
): void {
  db.prepare(`UPDATE kovan_task_verifications
    SET status = ?, commands = ?, tree_fingerprint = ?, completed_at = datetime('now')
    WHERE id = ? AND status = 'running'`).run(status, JSON.stringify(results), fingerprint, id)
}

export function taskVerificationSummary(db: Database.Database, taskId: string) {
  const doneCriteria = readTaskCriteria(db, taskId)
  if (!doneCriteria) {
    return {}
  }
  const latest = latestVerification(db, { taskId })
  return {
    doneCriteria,
    verification: latest
      ? { status: latest.status, dispatchId: latest.dispatch_id, round: latest.round }
      : null
  }
}
