const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth", "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first"];

function belowHundred(value: number): string {
  if (value < 10) return UNITS[value];
  if (value < 20) return TEENS[value - 10];
  const unit = value % 10;
  return unit === 0 ? TENS[Math.floor(value / 10)] : `${TENS[Math.floor(value / 10)]}-${UNITS[unit]}`;
}

function belowThousand(value: number): string {
  if (value < 100) return belowHundred(value);
  const remainder = value % 100;
  const hundreds = `${UNITS[Math.floor(value / 100)]} hundred`;
  return remainder === 0 ? hundreds : `${hundreds} and ${belowHundred(remainder)}`;
}

function numberWords(value: number): string {
  if (value < 1000) return belowThousand(value);
  const groups: Array<[number, string]> = [[10_000_000, "crore"], [100_000, "lakh"], [1000, "thousand"]];
  let remaining = value;
  const parts: string[] = [];
  for (const [size, name] of groups) {
    const amount = Math.floor(remaining / size);
    if (amount > 0) {
      parts.push(`${numberWords(amount)} ${name}`);
      remaining %= size;
    }
  }
  if (remaining > 0) parts.push(belowThousand(remaining));
  return parts.join(" ");
}

export function rupeesSpoken(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 100_000_000) {
    throw new RangeError("Amount must be a non-negative integer below one crore");
  }
  return `${numberWords(value)} rupees`;
}

export function ticketSpoken(ticket: string): string {
  const match = /^([A-Za-z])-?([A-Za-z])-?(\d{3})-?(\d{3})$/.exec(ticket.trim());
  if (!match) return ticket;
  const letters = `${match[1].toUpperCase()} ${match[2].toUpperCase()}`;
  const digits = (group: string) => group.split("").map((digit) => UNITS[Number(digit)]).join(" ");
  return `${letters}, ${digits(match[3])}, ${digits(match[4])}`;
}

function timeSpoken(date: Date): string {
  const hours = date.getUTCHours();
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  const period = hours < 12 ? "in the morning" : hours < 18 ? "in the afternoon" : "in the evening";
  return `${UNITS[hour] ?? (hour === 10 ? "ten" : hour === 11 ? "eleven" : "twelve")} ${period}`;
}

export function visitSpoken(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new RangeError("Invalid visit window");
  }
  const istStart = new Date(start.getTime() + 330 * 60 * 1000);
  const istEnd = new Date(end.getTime() + 330 * 60 * 1000);
  return `${WEEKDAYS[istStart.getUTCDay()]}, the ${ORDINALS[istStart.getUTCDate() - 1]} of ${MONTHS[istStart.getUTCMonth()]}, between ${timeSpoken(istStart)} and ${timeSpoken(istEnd)}`;
}

export function pincodeSpoken(pincode: string): string {
  return pincode.split("").map((digit) => UNITS[Number(digit)] ?? digit).join(" ");
}
