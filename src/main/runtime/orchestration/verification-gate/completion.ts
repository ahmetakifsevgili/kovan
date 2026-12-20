import type Database from '../../../sqlite/sync-database'
import { OrchestrationError } from '../orchestration-error'
import { latestVerification, readTaskCriteria, type VerificationRow } from './store'

const completionEvidence = new WeakMap<Database.Database, VerificationRow>()

export function withVerificationEvidence<T>(
  db: Database.Database,
  evidence: VerificationRow | undefined,
  operation: () => T
): T {
  if (!evidence) {
    return operation()
  }
  const previous = completionEvidence.get(db)
  completionEvidence.set(db, evidence)
  try {
    return operation()
  } finally {
    if (previous) {
      completionEvidence.set(db, previous)
    } else {
      completionEvidence.delete(db)
    }
  }
}

export function verificationRequired(db: Database.Database, taskId: string, dispatchId?: string) {
  if (!readTaskCriteria(db, taskId)) {
    return undefined
  }
  const evidence = completionEvidence.get(db)
  if (
    evidence?.status === 'passed' &&
    evidence.task_id === taskId &&
    (!dispatchId || evidence.dispatch_id === dispatchId) &&
    latestVerification(db, { dispatchId: evidence.dispatch_id })?.id === evidence.id
  ) {
    return undefined
  }
  const target = dispatchId ?? latestVerification(db, { taskId })?.dispatch_id
  return {
    code: 'verification_required' as const,
    reason: target
      ? `Task ${taskId} requires current passing evidence. Run \`orca orchestration verify --dispatch-id ${target}\` first.`
      : `Task ${taskId} requires current passing evidence. Start a Dispatch and run \`orca orchestration verify --dispatch-id <dispatch_id>\` first.`
  }
}

export function assertTaskVerification(db: Database.Database, taskId: string, dispatchId?: string) {
  const refusal = verificationRequired(db, taskId, dispatchId)
  if (refusal) {
    throw new OrchestrationError(refusal.code, refusal.reason, { taskId, dispatchId })
  }
}
