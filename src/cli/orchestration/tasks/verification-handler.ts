import type { CommandHandler } from '../../dispatch/dispatch'
import { getRequiredStringFlag } from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import { escapeTerminalControlCharacters } from '../../../shared/terminal/output/terminal-control-character-escape'
import {
  DEFAULT_VERIFICATION_WAIT_MS,
  MAX_VERIFICATION_WAIT_MS,
  type VerificationStatus
} from '../../../shared/orchestration/done-criteria'
import type { AutomationPrecheckResult } from '../../../shared/automations/history/automation-run'
import { printOrchestrationReceipt } from '../agent-view'
import { resolveCoordinatorTerminalHandle } from '../identity/terminal-identity'

export const verifyHandler: CommandHandler = async (ctx) => {
  const { client, flags, cwd } = ctx
  const dispatchId = getRequiredStringFlag(flags, 'dispatch-id')
  const raw = flags.has('wait-ms') ? getRequiredStringFlag(flags, 'wait-ms') : undefined
  const waitMs = raw === undefined ? DEFAULT_VERIFICATION_WAIT_MS : Number(raw)
  if ((raw !== undefined && !/^\d+$/.test(raw)) || waitMs > MAX_VERIFICATION_WAIT_MS) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--wait-ms must be an integer from 0 to 100000.'
    )
  }
  const callerTerminalHandle = await resolveCoordinatorTerminalHandle(flags, cwd, client)
  const result = await client.call<{
    dispatchId: string
    round: number
    status: VerificationStatus
    commands: AutomationPrecheckResult[]
    next?: string
  }>(
    'orchestration.verify',
    { dispatchId, waitMs, callerTerminalHandle },
    {
      timeoutMs: waitMs + 10_000
    }
  )
  const { status } = result.result
  if (status === 'failed' || status === 'unverifiable' || status === 'interrupted') {
    process.exitCode = 1
  }
  printOrchestrationReceipt(result, ctx, (receipt) =>
    escapeTerminalControlCharacters(
      [
        `Verification ${receipt.dispatchId} round ${receipt.round}: ${receipt.status}`,
        ...receipt.commands.flatMap(({ command, stdout, stderr, error }) =>
          [command, stdout, stderr, error].filter(Boolean)
        ),
        receipt.next
      ]
        .filter(Boolean)
        .join('\n')
    )
  )
}
