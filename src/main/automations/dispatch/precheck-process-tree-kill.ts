import { spawn, type ChildProcess } from 'node:child_process'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { childProcessHasExited } from '@orca/process-host/process-tree-termination'
import { admitSelfInitiatedTreeKill } from '../../pty/process-retirement/own-chromium-tree-kill-guard'

export function killWindowsPrecheckProcessTree(child: ChildProcess): void {
  const pid = child.pid
  // An exited root's pid may be reused before close; only the handle kill is safe then.
  if (
    !pid ||
    childProcessHasExited(child) ||
    !admitSelfInitiatedTreeKill({
      pid,
      site: 'automation-precheck-timeout',
      scope: 'win-taskkill-tree'
    })
  ) {
    child.kill()
    return
  }
  try {
    // Shell prechecks can leave descendants running after the root exits.
    const killer = spawn(windowsSystem32Binary('taskkill.exe'), ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true
    })
    killer.on('error', () => child.kill())
    killer.unref()
  } catch {
    child.kill()
  }
}
