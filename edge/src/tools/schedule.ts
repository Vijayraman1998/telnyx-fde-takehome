const IST_OFFSET_MS = 330 * 60 * 1000;

export interface InstallationSlot {
  slot_id: string;
  start: string;
  end: string;
}

function istNow(now: Date): Date {
  return new Date(now.getTime() + IST_OFFSET_MS);
}

function isWeekday(date: Date): boolean {
  return date.getUTCDay() !== 0 && date.getUTCDay() !== 6;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function atIst(key: string, hour: number): string {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, 0, 0) - IST_OFFSET_MS).toISOString();
}

function nextWorkingDays(now: Date, count: number): string[] {
  const today = istNow(now);
  const days: string[] = [];
  for (let offset = 1; days.length < count; offset += 1) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset));
    if (isWeekday(day)) days.push(dateKey(day));
  }
  return days;
}

export function installationSlots(now = new Date()): InstallationSlot[] {
  return nextWorkingDays(now, 3).flatMap((day) => [
    { slot_id: `${day}-10-13`, start: atIst(day, 10), end: atIst(day, 13) },
    { slot_id: `${day}-14-17`, start: atIst(day, 14), end: atIst(day, 17) },
  ]);
}

export function complaintWindow(now = new Date(), priority = false): { start: string; end: string } {
  const ist = istNow(now);
  let day: string;
  let startHour = 10;
  let endHour = 13;

  if (priority && ist.getUTCHours() < 12 && isWeekday(ist)) {
    day = dateKey(ist);
    startHour = 14;
    endHour = 17;
  } else {
    day = nextWorkingDays(now, 1)[0];
  }

  return { start: atIst(day, startHour), end: atIst(day, endHour) };
}
