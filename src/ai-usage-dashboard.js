export function formatAiUsageUsdMicros(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value)) throw new TypeError('AI usage amount must be an unsigned microdollar string.');
  const micros = BigInt(value);
  const dollars = micros / 1_000_000n;
  const cents = (micros % 1_000_000n) / 10_000n;
  return `$${dollars.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`;
}

export function aiUsageProgressPercent(summary) {
  if (!summary || !/^(0|[1-9][0-9]{0,19})$/.test(summary.monthlyBudgetMicros)
    || !/^(0|[1-9][0-9]{0,19})$/.test(summary.committedMicros)) throw new TypeError('AI usage summary is invalid.');
  const budget = BigInt(summary.monthlyBudgetMicros);
  if (budget === 0n) return 0;
  const committed = BigInt(summary.committedMicros);
  return Number(committed * 10_000n / budget) / 100;
}

export function formatAiUsageReservationStatus(summary) {
  if (!summary || !/^(0|[1-9][0-9]{0,19})$/.test(summary.activeReservations)
    || !/^(0|[1-9][0-9]{0,19})$/.test(summary.providerStartedReservations)
    || !/^(0|[1-9][0-9]{0,19})$/.test(summary.providerStartedReservedMicros)
    || !/^(0|[1-9][0-9]{0,19})$/.test(summary.settledReservations)) {
    throw new TypeError('AI usage reservation status is invalid.');
  }
  const held = formatAiUsageUsdMicros(summary.providerStartedReservedMicros);
  return `${summary.activeReservations} active · ${summary.providerStartedReservations} provider-started awaiting settlement (${held} held) · ${summary.settledReservations} settled · USD · provider execution disabled.`;
}
