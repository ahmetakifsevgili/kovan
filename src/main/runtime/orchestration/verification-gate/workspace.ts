import { isAbsolute, posix } from 'node:path'
import type { runAutomationPrecheck } from '../../../automations/dispatch/precheck-runner'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { DispatchContextRow } from '../db/orchestration-records'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { isEphemeralSetupTerminalWorktreeId } from '../../../../shared/workspace-setup/ephemeral-setup-terminal-worktree-id'

export type VerificationTarget = Parameters<typeof runAutomationPrecheck>[0]['target']

export async function verificationWorkspace(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  dispatch: DispatchContextRow
): Promise<VerificationTarget> {
  const worker = db.getWorkerDispatch(dispatch.id)
  const workspaceId =
    worker?.worktree_id ??
    (dispatch.assignee_handle && runtime.getTerminalWorktreeIdForHandle(dispatch.assignee_handle))
  const physicalId = workspaceId ? physicalWorkspaceOf(workspaceId) : undefined
  if (
    !physicalId ||
    physicalId === FLOATING_TERMINAL_WORKTREE_ID ||
    isEphemeralSetupTerminalWorktreeId(physicalId)
  ) {
    throw new Error('The Dispatch has no working directory.')
  }
  const { path, connectionId } = await runtime.resolveTerminalWorkspaceLaunchScope(
    `id:${physicalId}`,
    undefined,
    { readOnly: true }
  )
  if (!(connectionId ? posix.isAbsolute(path) : isAbsolute(path))) {
    throw new Error('The Dispatch has no working directory.')
  }
  // cmd.exe silently changes to a Windows directory when its cwd is a UNC path.
  if (!connectionId && process.platform === 'win32' && /^[\\/]{2}/.test(path)) {
    throw new Error('Verification requires a Windows drive path or an SSH working directory.')
  }
  return connectionId ? { type: 'ssh', cwd: path, connectionId } : { type: 'local', cwd: path }
}
