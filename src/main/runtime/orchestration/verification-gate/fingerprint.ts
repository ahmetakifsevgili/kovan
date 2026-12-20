import { copyFile, lstat, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runAutomationPrecheck } from '../../../automations/dispatch/precheck-runner'
import { gitExecFileAsync } from '../../../git/command-runner/git-exec-file'
import { isNotGitRepositoryError } from '../../../git/worktrees/worktree-operation-options'
import type { VerificationTarget } from './workspace'

const FINGERPRINT_TIMEOUT = 45_000
const TREE_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

async function sshFingerprint(
  target: Extract<VerificationTarget, { type: 'ssh' }>,
  signal: AbortSignal
) {
  const result = await runAutomationPrecheck({
    target,
    signal,
    precheck: {
      timeoutSeconds: FINGERPRINT_TIMEOUT / 1000,
      command: [
        'unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_CEILING_DIRECTORIES',
        'if ! root=$(LC_ALL=C git rev-parse --show-toplevel 2>&1); then',
        "  case \"$root\" in 'fatal: not a git repository (or any of the parent directories): .git') if [ ! -e .git ] && [ ! -L .git ]; then printf '%s\\n' no-git; exit 0; fi ;; esac",
        '  printf "%s\\n" "$root" >&2; exit 1',
        'fi',
        'cd "$root" || exit 1',
        'scratch=$(mktemp -d) || exit 1',
        'trap \'rm -f "$scratch/index" "$scratch/index.lock"; rmdir "$scratch"\' EXIT',
        'index=$(git rev-parse --git-path index) || exit 1',
        'if [ -f "$index" ]; then cp -p "$index" "$scratch/index" || exit 1; fi',
        'export GIT_INDEX_FILE="$scratch/index"',
        'git add -A && git write-tree'
      ].join('\n')
    }
  })
  const output = result.stdout.trim()
  if (result.exitCode !== 0 || result.error || (output !== 'no-git' && !TREE_ID.test(output))) {
    throw new Error(
      result.error ?? (result.stderr.trim() || 'Could not verify the SSH working directory.')
    )
  }
  return output === 'no-git' ? null : output
}

export async function treeFingerprint(
  target: VerificationTarget,
  cancel?: AbortSignal
): Promise<string | null> {
  const timeout = AbortSignal.timeout(FINGERPRINT_TIMEOUT)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  if (target.type === 'ssh') {
    return sshFingerprint(target, signal)
  }
  if (!(await stat(target.cwd).catch(() => null))?.isDirectory()) {
    throw new Error('The Dispatch working directory is missing or is not a directory.')
  }
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C' }
  for (const name of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_COMMON_DIR',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_CEILING_DIRECTORIES'
  ]) {
    delete env[name]
  }
  const options = { cwd: target.cwd, env, timeout: FINGERPRINT_TIMEOUT, signal }
  const root = await gitExecFileAsync(['rev-parse', '--show-toplevel'], options).catch(
    async (error: unknown) => {
      if (isNotGitRepositoryError(error)) {
        try {
          await lstat(join(target.cwd, '.git'))
        } catch (markerError) {
          if (
            markerError instanceof Error &&
            'code' in markerError &&
            markerError.code === 'ENOENT'
          ) {
            return null
          }
        }
      }
      throw error
    }
  )
  if (!root) {
    return null
  }
  const scratch = await mkdtemp(join(tmpdir(), 'kovan-verification-'))
  const gitOptions = {
    ...options,
    cwd: root.stdout.trimEnd(),
    env: { ...env, GIT_INDEX_FILE: join(scratch, 'index') }
  }
  try {
    // The real index carries the stat cache, so only changed files are hashed again.
    const index = await gitExecFileAsync(['rev-parse', '--git-path', 'index'], {
      ...options,
      cwd: gitOptions.cwd
    })
    await copyFile(
      resolve(gitOptions.cwd, index.stdout.trimEnd()),
      gitOptions.env.GIT_INDEX_FILE
    ).catch((error: unknown) => {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error
      }
    })
    await gitExecFileAsync(['add', '-A'], gitOptions)
    const tree = (await gitExecFileAsync(['write-tree'], gitOptions)).stdout.trim()
    if (!TREE_ID.test(tree)) {
      throw new Error('Git returned an invalid tree identifier.')
    }
    return tree
  } finally {
    // A timed-out git can hold the lock briefly on Windows; a leftover temp dir must not fail the round.
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(
      () => undefined
    )
  }
}
