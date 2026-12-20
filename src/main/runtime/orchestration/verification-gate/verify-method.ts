import { DEFAULT_VERIFICATION_WAIT_MS } from '../../../../shared/orchestration/done-criteria'
import { VerifyParams } from '../../../../shared/rpc-contract/orchestration/done-criteria-params'
import { defineOrchestrationMethod } from '../../rpc/methods/orchestration/access/orchestration-method-access'
import {
  coordinatedRunAccess,
  taskUpdateAccess
} from '../../rpc/methods/orchestration/access/run-access-rules'
import { OrchestrationError } from '../orchestration-error'
import { verifyDispatch } from './runner'

export const VERIFY_METHOD = defineOrchestrationMethod({
  name: 'orchestration.verify',
  permission: 'workspace',
  share: 'not-shared',
  params: VerifyParams,
  access: {
    kind: 'writes',
    caller: 'callerTerminalHandle',
    callerPane: 'senderPaneKey',
    targets: { dispatchId: 'dispatch' },
    rule: ({ params, ctx, caller }) => {
      const db = ctx.runtime.getOrchestrationDb()
      const dispatch = db.getDispatchContextById(params.dispatchId)
      if (!dispatch) {
        throw new OrchestrationError(
          'dispatch_not_found',
          `Dispatch ${params.dispatchId} was not found.`
        )
      }
      const input = { ctx, caller, params: { run: dispatch.run_id } }
      try {
        coordinatedRunAccess(input)
      } catch {
        const grant = taskUpdateAccess({
          ...input,
          params: { ...input.params, id: dispatch.task_id, note: 'verification' }
        })
        if (grant.kind !== 'note' || grant.dispatch.id !== dispatch.id) {
          throw new OrchestrationError(
            'sender_not_assignee',
            `This caller does not own Dispatch ${dispatch.id}.`
          )
        }
      }
      if (dispatch.status !== 'pending' && dispatch.status !== 'dispatched') {
        throw new OrchestrationError(
          'dispatch_inactive',
          `Dispatch ${dispatch.id} is no longer active.`
        )
      }
      return dispatch
    }
  },
  handler: (params, { runtime }, dispatch) =>
    verifyDispatch(
      { runtime, db: runtime.getOrchestrationDb(), dispatch },
      params.waitMs ?? DEFAULT_VERIFICATION_WAIT_MS
    )
})
