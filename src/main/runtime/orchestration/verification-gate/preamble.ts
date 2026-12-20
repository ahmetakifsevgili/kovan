export function verificationPreamble(
  cli: string,
  dispatchId: string,
  commands: readonly string[] | undefined
): string {
  if (!commands) {
    return ''
  }
  return [
    '',
    '',
    '=== DONE CRITERIA ===',
    ...commands.map((command) => `  ${command}`),
    '',
    'These criteria govern when you can report this Task as succeeded.',
    `Run ${cli} orchestration verify --dispatch-id ${dispatchId} before reporting success.`,
    'If verification is still running, call verify again. Send worker_done --outcome succeeded only after it passes.',
    'If the third round fails, send worker_done --outcome failed with the last output.'
  ].join('\n')
}
