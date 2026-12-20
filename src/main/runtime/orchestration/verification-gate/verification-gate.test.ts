import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gitExecFileAsync } from '../../../git/command-runner/git-exec-file'
import { createOrchestrationRpcHarness } from '../../rpc/methods/orchestration/rpc-test-harness'
import { DoneCriteriaParams } from '../../../../shared/rpc-contract/orchestration/done-criteria-params'
import { WorkerStartParams } from '../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import { latestVerification, readTaskCriteria, startVerification } from './store'

const PASS = 'node -e "process.exit(0)"'
const FAIL = 'node -e "console.error(42); process.exit(1)"'
const WORKER = 'term_worker'
const OTHER = 'term_other'
const WORKER_PANE = 'tab_worker:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTHER_PANE = 'tab_other:cccccccc-cccc-4ccc-8ccc-cccccccccccc'

describe('Task verification gate', () => {
  const harness = createOrchestrationRpcHarness()
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'kovan-gate-test-'))
  })

  afterEach(async () => {
    harness.cleanup()
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })

  function setup(cwd = root, database = ':memory:') {
    const state = harness.setup(true, null, database)
    const { runtime } = state
    vi.mocked(runtime.getTerminalPaneKey).mockImplementation((handle) => {
      if (handle === WORKER) {
        return WORKER_PANE
      }
      if (handle === OTHER) {
        return OTHER_PANE
      }
      return handle === 'term_coord' ? harness.coordinatorPaneKey : null
    })
    vi.spyOn(runtime, 'resolveTerminalWorkspaceLaunchScope').mockResolvedValue({
      id: 'repo::workspace',
      path: cwd,
      connectionId: null,
      repo: null,
      folderWorkspace: null
    })
    return state
  }

  function start(state: ReturnType<typeof setup>, criteria?: string[], handle = WORKER) {
    const { db } = state
    const task = db.createTask({ spec: 'Implement the Task', doneCriteria: criteria })
    const { dispatch } = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      startOptions: { agent: 'codex' }
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle,
      paneKey: handle === WORKER ? WORKER_PANE : OTHER_PANE,
      processIncarnation: `runtime_test:${handle}:1`,
      worktreeId: 'repo::workspace',
      effects: [],
      setupState: 'not_applicable'
    })
    db.markWorkerDispatchReady(dispatch.id)
    return { task, dispatch }
  }

  function verify(
    state: ReturnType<typeof setup>,
    dispatchId: string,
    caller = WORKER,
    waitMs = 60_000
  ) {
    return harness.call(
      'orchestration.verify',
      { dispatchId, callerTerminalHandle: caller, waitMs },
      state.ctx
    )
  }

  function report(
    state: ReturnType<typeof setup>,
    { task, dispatch }: ReturnType<typeof start>,
    outcome = 'succeeded'
  ) {
    return harness.call(
      'orchestration.send',
      {
        from: WORKER,
        to: `run:${state.activeRunId}`,
        type: 'worker_done',
        subject: 'Worker result',
        body: 'Worker result',
        payload: JSON.stringify({ taskId: task.id, dispatchId: dispatch.id, outcome })
      },
      state.ctx
    )
  }

  it('preserves ordinary completion on Tasks without criteria', async () => {
    const state = setup()
    await expect(report(state, start(state))).resolves.toMatchObject({
      lifecycle: { action: 'completed' }
    })
    expect(state.runtime.resolveTerminalWorkspaceLaunchScope).not.toHaveBeenCalled()
  })

  it('holds dependents and worker state until the worker supplies passing evidence', async () => {
    const state = setup()
    const { db } = state
    const worker = start(state, [PASS])
    const child = db.createTask({ spec: 'Dependent task', deps: [worker.task.id] })
    expect(
      db.settleWorkerReport({
        taskId: worker.task.id,
        dispatchId: worker.dispatch.id,
        outcome: 'succeeded',
        result: 'done'
      })
    ).toMatchObject({ action: 'rejected', code: 'verification_required' })
    await expect(report(state, worker)).resolves.toMatchObject({
      lifecycle: { action: 'rejected', code: 'verification_required' }
    })
    expect(db.getTask(worker.task.id)?.status).toBe('dispatched')
    expect(db.getDispatchContextById(worker.dispatch.id)?.status).toBe('dispatched')
    expect(db.getWorkerDispatch(worker.dispatch.id)?.state).toBe('ready')
    expect(db.getTask(child.id)?.status).toBe('pending')
    await expect(verify(state, worker.dispatch.id)).resolves.toMatchObject({ status: 'passed' })
    await expect(report(state, worker)).resolves.toMatchObject({
      lifecycle: { action: 'completed' }
    })
    expect(db.getTask(child.id)?.status).toBe('ready')
  })

  it('stops at the first failed command and refuses a fourth round', async () => {
    const state = setup()
    const worker = start(state, [FAIL, PASS])
    for (const round of [1, 2, 3]) {
      const receipt = await verify(state, worker.dispatch.id)
      expect(receipt).toMatchObject({ status: 'failed', round, commands: [{ exitCode: 1 }] })
    }
    await expect(verify(state, worker.dispatch.id)).resolves.toMatchObject({
      status: 'failed',
      round: 3,
      limitReached: true,
      next: expect.stringContaining('--outcome failed')
    })
    await expect(report(state, worker, 'failed')).resolves.toMatchObject({
      lifecycle: { action: 'failed' }
    })
  })

  it('rejects changed tree content and accepts committing the same content', async () => {
    const git = (args: string[]) => gitExecFileAsync(args, { cwd: root })
    const commit = () =>
      git([
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-m',
        'Tracked'
      ])
    await git(['init'])
    await writeFile(join(root, 'file.txt'), 'initial\n')
    await git(['add', '-A'])
    await commit()

    const state = setup()
    const worker = start(state, [PASS])
    await expect(verify(state, worker.dispatch.id)).resolves.toMatchObject({ status: 'passed' })
    await writeFile(join(root, 'file.txt'), 'changed\n')
    await expect(report(state, worker)).resolves.toMatchObject({
      lifecycle: { action: 'rejected', code: 'verification_required' }
    })
    await expect(verify(state, worker.dispatch.id)).resolves.toMatchObject({ status: 'passed' })
    expect((await git(['diff', '--cached', '--name-only'])).stdout.trim()).toBe('')
    await git(['add', '-A'])
    await commit()
    await expect(report(state, worker)).resolves.toMatchObject({
      lifecycle: { action: 'completed' }
    })
  })

  it('rejects manual completion and a verify request from a different worker', async () => {
    const state = setup()
    const worker = start(state, [PASS])
    start(state, [PASS], OTHER)
    await expect(
      harness.call(
        'orchestration.taskUpdate',
        {
          id: worker.task.id,
          status: 'completed'
        },
        state.ctx
      )
    ).rejects.toMatchObject({ code: 'verification_required' })
    await expect(verify(state, worker.dispatch.id, OTHER)).rejects.toMatchObject({
      code: 'sender_not_assignee'
    })
    await expect(verify(state, worker.dispatch.id, 'term_coord')).resolves.toMatchObject({
      status: 'passed'
    })
  })

  it.each(['missing', 'file'])('cannot verify a %s working directory', async (kind) => {
    const cwd = join(root, 'workspace')
    if (kind === 'file') {
      await writeFile(cwd, '')
    }
    const state = setup(cwd)
    const worker = start(state, [PASS])
    await expect(verify(state, worker.dispatch.id)).resolves.toMatchObject({
      status: 'unverifiable'
    })
  })

  it('joins a running Dispatch round when polled', async () => {
    const state = setup()
    const worker = start(state, [PASS])
    await expect(verify(state, worker.dispatch.id, WORKER, 0)).resolves.toMatchObject({
      status: 'running',
      round: 1
    })
    await expect(verify(state, worker.dispatch.id)).resolves.toMatchObject({
      status: 'passed',
      round: 1
    })
  })

  it('reopens an older database and interrupts unfinished rounds without charging them', async () => {
    const state = setup(root, join(root, 'orchestration.db'))
    const oldTask = state.db.createTask({ spec: 'Existing Task' })
    state.db.db.exec('DROP TABLE kovan_task_verifications; DROP TABLE kovan_task_criteria;')
    state.db = harness.reopenDatabase()
    expect(state.db.getTask(oldTask.id)?.spec).toBe('Existing Task')
    // Reopening replaces the harness's createTask shim, so explicitly pass the persisted Run.
    const task = state.db.createTask({
      runId: state.activeRunId,
      spec: 'New criteria',
      doneCriteria: [PASS]
    })
    const { dispatch } = state.db.createStartingWorkerDispatch({
      taskId: task.id,
      creator: { kind: 'system' },
      maxDepth: 10,
      startOptions: {}
    })
    startVerification(state.db.db, task.id, dispatch.id)
    state.db = harness.reopenDatabase()
    expect(latestVerification(state.db.db, { dispatchId: dispatch.id })).toMatchObject({
      status: 'interrupted',
      round: 1
    })
    expect(startVerification(state.db.db, task.id, dispatch.id)).toMatchObject({
      status: 'running',
      round: 1
    })
  })

  it('fails a round whose commands keep changing the tree and passes once they settle', async () => {
    await gitExecFileAsync(['init'], { cwd: root })
    const state = setup()
    const settles = start(state, [`node -e "require('fs').writeFileSync('once.txt', 'x')"`])
    await expect(verify(state, settles.dispatch.id)).resolves.toMatchObject({ status: 'passed' })
    const changes = start(state, [`node -e "require('fs').appendFileSync('each.txt', 'x')"`], OTHER)
    await expect(verify(state, changes.dispatch.id, OTHER)).resolves.toMatchObject({
      status: 'failed',
      commands: [{ exitCode: 0 }, { error: expect.stringContaining('directory changed') }]
    })
  })

  it('stops the running command when the database closes', async () => {
    const state = setup(root, join(root, 'orchestration.db'))
    const marker = join(root, 'pid.txt')
    const worker = start(state, [
      `node -e "require('fs').writeFileSync('pid.txt', String(process.pid)); setInterval(() => {}, 1000)"`
    ])
    await verify(state, worker.dispatch.id, WORKER, 0)
    const pid = await vi.waitFor(
      async () => {
        const text = await readFile(marker, 'utf8')
        expect(text).not.toBe('')
        return Number(text)
      },
      { timeout: 15_000, interval: 100 }
    )
    harness.reopenDatabase()
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), {
      timeout: 15_000,
      interval: 100
    })
  }, 40_000)

  it('forgets criteria and evidence when Tasks are reset', () => {
    const state = setup()
    const worker = start(state, [PASS])
    startVerification(state.db.db, worker.task.id, worker.dispatch.id)
    state.db.resetTasks()
    expect(readTaskCriteria(state.db.db, worker.task.id)).toBeUndefined()
    expect(latestVerification(state.db.db, { taskId: worker.task.id })).toBeUndefined()
  })

  it('validates command boundaries and refuses criteria on paired or existing-Task starts', async () => {
    expect(DoneCriteriaParams.safeParse(Array<string>(10).fill('x'.repeat(2000))).success).toBe(
      true
    )
    for (const criteria of [
      [],
      Array<string>(11).fill(PASS),
      ['x'.repeat(2001)],
      ['  '],
      ['node\t-e'],
      ['x\ny']
    ]) {
      expect(DoneCriteriaParams.safeParse(criteria).success).toBe(false)
    }
    const input = { from: 'term_coord', doneCriteria: [PASS] }
    expect(WorkerStartParams.safeParse({ ...input, task: 'task_existing' }).success).toBe(false)
    expect(WorkerStartParams.safeParse({ ...input, spec: 'new task', on: 'peer' }).success).toBe(
      false
    )
    const state = setup()
    await expect(
      harness.call(
        'orchestration.taskCreate',
        {
          spec: 'new task',
          doneCriteria: []
        },
        state.ctx
      )
    ).rejects.toThrow()
    expect(() => state.db.createTask({ spec: 'new task', doneCriteria: [] })).toThrow()
    expect(state.db.listTasks()).toEqual([])
    await expect(
      harness.call(
        'orchestration.taskCreate',
        { spec: 'new task', doneCriteria: [PASS] },
        state.ctx
      )
    ).resolves.toMatchObject({ task: { spec: 'new task', status: 'ready' } })
    await expect(harness.call('orchestration.taskList', {}, state.ctx)).resolves.toMatchObject({
      tasks: [{ doneCriteria: [PASS], verification: null }]
    })
  })
})
