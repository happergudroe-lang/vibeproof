// Intentionally rejects with no handler — vibeproof should report unhandled-rejection.
requestBillingSync();

function requestBillingSync() {
  return Promise.reject(new Error('billing sync failed'));
}
