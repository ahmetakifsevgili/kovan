import { isDispatchAssignee } from '../../../../orchestration/db/dispatch-context/dispatch-lookup'
import { currentVerificationEvidence } from '../../../../orchestration/verification-gate/runner'
import { readTaskCriteria } from '../../../../orchestration/verification-gate/store'
import { withVerificationEvidence } from '../../../../orchestration/verification-gate/completion'
import { sendPointToPointMessage } from './send-point-to-point'
import { parseObjectPayload } from './message-payload'

type PointToPointArgs = Parameters<typeof sendPointToPointMessage>[0]

/** Reads the tree behind a success report first, because the send itself commits synchronously. */
export async function sendWithVerificationEvidence(
  args: PointToPointArgs
): Promise<ReturnType<typeof sendPointToPointMessage>> {
  const evidence = await workerDoneEvidence(args)
  return withVerificationEvidence(args.db.db, evidence, () => sendPointToPointMessage(args))
}

async function workerDoneEvidence({
  params,
  runtime,
  db,
  dispatchId,
  from,
  senderPaneKey
}: PointToPointArgs) {
  if (
    params.type !== 'worker_done' ||
    !dispatchId ||
    parseObjectPayload(params.payload ?? null).outcome !== 'succeeded'
  ) {
    return undefined
  }
  const dispatch = db.getDispatchContextById(dispatchId)
  return dispatch &&
    readTaskCriteria(db.db, dispatch.task_id) &&
    isDispatchAssignee(dispatch, from, senderPaneKey)
    ? await currentVerificationEvidence({ runtime, db, dispatch })
    : undefined
}
