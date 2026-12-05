export function getJalaliYear(date: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-u-ca-persian', {
      year: 'numeric',
      timeZone: 'Asia/Tehran',
    });
    const formatted = formatter.format(date);
    const digits = formatted.replace(/\D/g, '');
    if (digits.length === 4) {
      return digits;
    }
  } catch {
    // Fallback if Intl calendar unavailable
  }

  return String(date.getUTCFullYear());
}

export function formatReturnTrackingCode(
  sequenceId: number,
  date: Date = new Date(),
): string {
  const year = getJalaliYear(date);
  const seq = String(Math.max(1, Math.floor(Number(sequenceId) || 1))).padStart(
    6,
    '0',
  );
  return `ZRT-${year}-${seq}`;
}
