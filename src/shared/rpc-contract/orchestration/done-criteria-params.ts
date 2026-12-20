import { z } from 'zod'
import {
  isDoneCriterion,
  MAX_DONE_CRITERIA,
  MAX_VERIFICATION_WAIT_MS
} from '../../orchestration/done-criteria'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const DoneCriteriaParams = lazyZodSchema(() =>
  z
    .array(
      z
        .string()
        .refine(
          isDoneCriterion,
          'Each done criterion must be a single nonblank command of at most 2000 characters with no control characters.'
        )
    )
    .min(1)
    .max(MAX_DONE_CRITERIA)
)

export const VerifyParams = lazyZodSchema(() =>
  z.object({
    dispatchId: z.string().min(1),
    waitMs: z.number().int().min(0).max(MAX_VERIFICATION_WAIT_MS).optional(),
    callerTerminalHandle: z.string().min(1).optional(),
    senderPaneKey: z.string().min(1).optional()
  })
)
