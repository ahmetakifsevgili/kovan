import { readTextOrFileFlag } from '../../arguments/command-body-input'
import { RuntimeClientError } from '../../runtime/connection/types'
import {
  DONE_CRITERION_CONTROL,
  isDoneCriterion,
  MAX_DONE_CRITERIA
} from '../../../shared/orchestration/done-criteria'

export async function readDoneCriteria(flags: Map<string, string | boolean>, cwd: string) {
  if (flags.get('spec-file') === '-' && flags.get('done-criteria-file') === '-') {
    throw new RuntimeClientError('invalid_argument', 'Only one input can be read from stdin.')
  }
  const text = await readTextOrFileFlag(flags, cwd, 'done-criteria', false)
  if (text === undefined) {
    return undefined
  }
  const commands = text
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim() || DONE_CRITERION_CONTROL.test(line))
  if (!commands.length || commands.length > MAX_DONE_CRITERIA || !commands.every(isDoneCriterion)) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Done criteria require 1 to 10 commands, one per line, each at most 2000 characters with no control characters.'
    )
  }
  return commands
}
