import type Database from '../../../../sqlite/sync-database'
import { ensureMutationReceiptCapacity } from './mutation-receipt-capacity'

export function insertPendingMutationReceipt(
  db: Database.Database,
  receipt: { callerFingerprint: string; requestId: string; method: string; payloadHash: string }
): void {
  ensureMutationReceiptCapacity(db)
  db.prepare(
    `INSERT INTO mutation_receipts (
       caller_fingerprint, request_id, method, payload_hash, state
     ) VALUES (?, ?, ?, ?, 'pending')`
  ).run(receipt.callerFingerprint, receipt.requestId, receipt.method, receipt.payloadHash)
}
