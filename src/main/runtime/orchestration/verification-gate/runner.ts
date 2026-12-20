import { runAutomationPrecheck } from '../../../automations/dispatch/precheck-runner'
import type { AutomationPrecheckResult } from '../../../../shared/automations/history/automation-run'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { DispatchContextRow } from '../db/orchestration-records'
import { runLifecycleWriteTransaction } from '../db/lifecycle-write-transaction-runner'
import { OrchestrationError } from '../orchestration-error'
import { treeFingerprint } from './fingerprint'
import { verificationWorkspace } from './workspace'
import {
  failedVerificationCount,
  finishVerification,
  latestVerification,
  readTaskCriteria,
  startVerification,
  type VerificationRow
} from './store'

const ROUND_LIMIT = 3
const active = new WeakMap<OrchestrationDb, Map<string, Promise<void>>>()
const polling = new WeakMap<OrchestrationDb, Set<string>>()

type DispatchVerification = {
  runtime: OrcaRuntimeService
  db: OrchestrationDb
  dispatch: DispatchContextRow
}

export async function currentVerificationEvidence({
  runtime,
  db,
  dispatch
}: DispatchVerification): Promise<VerificationRow | undefined> {
  if (!readTaskCriteria(db.db, dispatch.task_id)) {
    return undefined
  }
  const candidate = latestVerification(db.db, { dispatchId: dispatch.id })
  if (candidate?.status !== 'passed' || candidate.task_id !== dispatch.task_id) {
    return undefined
  }
  try {
    const target = await verificationWorkspace(runtime, db, dispatch)
    return (await treeFingerprint(target)) === candidate.tree_fingerprint ? candidate : undefined
  } catch {
    return undefined
  }
}

function exposeVerification(row: VerificationRow, limitReached: boolean) {
  return {
    id: row.id,
    dispatchId: row.dispatch_id,
    taskId: row.task_id,
    round: row.round,
    status: row.status,
    commands: JSON.parse(row.commands) as AutomationPrecheckResult[],
    startedAt: row.started_at,
    completedAt: row.completed_at,
    ...(limitReached
      ? {
          limitReached,
          next: `Run orca orchestration send --type worker_done --task-id ${row.task_id} --dispatch-id ${row.dispatch_id} --outcome failed --body "<failure summary>"`
        }
      : {})
  }
}

const TREE_KEEPS_CHANGING =
  'The working directory changed while the commands ran. Stop editing during verification, and ignore generated files in git.'

function verificationNote(error: string): AutomationPrecheckResult {
  const now = Date.now()
  return {
    command: '',
    exitCode: null,
    timedOut: false,
    durationMs: 0,
    stdout: '',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    error,
    startedAt: now,
    completedAt: now
  }
}

async function runVerification(
  { runtime, db, dispatch }: DispatchVerification,
  row: VerificationRow,
  criteria: string[]
): Promise<void> {
  const results: AutomationPrecheckResult[] = []
  const controller = new AbortController()
  const detach = db.onClose(() => controller.abort())
  let status: 'passed' | 'failed' | 'unverifiable' = 'unverifiable'
  let fingerprint: string | null = null
  try {
    const target = await verificationWorkspace(runtime, db, dispatch)
    let before = await treeFingerprint(target, controller.signal)
    // Commands may write files on their first pass, so a changed tree earns one re-run.
    for (let pass = 0; pass < 2; pass++) {
      results.length = 0
      for (const command of criteria) {
        if (controller.signal.aborted) {
          return
        }
        const result = await runAutomationPrecheck({
          target,
          precheck: { command, timeoutSeconds: 600 },
          signal: controller.signal
        })
        results.push(result)
        if (result.exitCode !== 0 || result.error || result.timedOut) {
          // A vanished directory cannot be reported as a command failure.
          await treeFingerprint(target, controller.signal)
          status = 'failed'
          return
        }
      }
      const after = await treeFingerprint(target, controller.signal)
      if (after === before) {
        fingerprint = after
        status = 'passed'
        return
      }
      before = after
    }
    status = 'failed'
    results.push(verificationNote(TREE_KEEPS_CHANGING))
  } catch (error) {
    results.push(verificationNote(String(error).slice(-2000)))
  } finally {
    detach()
    if (!controller.signal.aborted) {
      finishVerification(db.db, row.id, status, results, fingerprint)
    }
  }
}

export async function verifyDispatch(args: DispatchVerification, waitMs: number) {
  const { db, dispatch } = args
  const criteria = readTaskCriteria(db.db, dispatch.task_id)
  if (!criteria) {
    throw new OrchestrationError('invalid_argument', 'This Task has no done criteria.')
  }
  let awaitingResult = polling.get(db)
  if (!awaitingResult) {
    awaitingResult = new Set()
    polling.set(db, awaitingResult)
  }
  const polled = awaitingResult.delete(dispatch.id)
  const { row, start, limitReached } = runLifecycleWriteTransaction(
    db.db,
    'start_task_verification',
    () => {
      const latest = latestVerification(db.db, { dispatchId: dispatch.id })
      const limitReached = failedVerificationCount(db.db, dispatch.id) >= ROUND_LIMIT
      if (latest && (latest.status === 'running' || limitReached || polled)) {
        return { row: latest, start: false, limitReached }
      }
      return {
        row: startVerification(db.db, dispatch.task_id, dispatch.id),
        start: true,
        limitReached
      }
    }
  )
  let pending = active.get(db)
  if (!pending) {
    pending = new Map()
    active.set(db, pending)
  }
  if (start) {
    const running = runVerification(args, row, criteria)
      .catch((error: unknown) =>
        console.warn('[orchestration] verification could not be recorded', error)
      )
      .finally(() => pending.delete(dispatch.id))
    pending.set(dispatch.id, running)
  }
  const running = pending.get(dispatch.id)
  if (!running || waitMs === 0) {
    if (row.status === 'running') {
      awaitingResult.add(dispatch.id)
    }
    return exposeVerification(row, limitReached)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      running,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
  const latest = latestVerification(db.db, { dispatchId: dispatch.id }) ?? row
  if (latest.status === 'running') {
    awaitingResult.add(dispatch.id)
  } else {
    awaitingResult.delete(dispatch.id)
  }
  return exposeVerification(latest, failedVerificationCount(db.db, dispatch.id) >= ROUND_LIMIT)
}
