/** A fresh id per user action, so a retried request is applied only once (architecture §6.1). */
export function newOperationId(): string {
  return crypto.randomUUID();
}
