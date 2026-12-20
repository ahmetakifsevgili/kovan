export const MAX_DONE_CRITERIA = 10
export const MAX_DONE_CRITERION_LENGTH = 2000
export const DEFAULT_VERIFICATION_WAIT_MS = 60_000
export const MAX_VERIFICATION_WAIT_MS = 100_000
// oxlint-disable-next-line no-control-regex -- a command must stay on one printable line.
export const DONE_CRITERION_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u

export function isDoneCriterion(command: string): boolean {
  return (
    command.trim().length > 0 &&
    command.length <= MAX_DONE_CRITERION_LENGTH &&
    !DONE_CRITERION_CONTROL.test(command)
  )
}

export type VerificationStatus = 'running' | 'passed' | 'failed' | 'unverifiable' | 'interrupted'
