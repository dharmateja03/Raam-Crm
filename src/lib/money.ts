/** Monetary amounts are integer paise. Decimal conversion never multiplies a float. */
export function checkedInteger(value: bigint | number, label = "Amount"): number {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error(`E05: ${label} exceeds the supported integer range.`);
    return value;
  }
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new Error(`E05: ${label} exceeds the supported integer range.`);
  return result;
}

export function parseMoney(input: string | number, allowZero = false): number {
  const raw = String(input).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{2,3})+)(?:\.\d{1,2})?$/.test(raw)) {
    throw new Error("E05: Enter an amount in rupees with at most two decimal places.");
  }
  const [whole, fraction = ""] = raw.replaceAll(",", "").split(".");
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (paise === 0n && !allowZero) throw new Error("E05: Amount must be above zero.");
  return checkedInteger(paise);
}

export function formatMoney(paise: number): string {
  const value = BigInt(checkedInteger(paise));
  const absolute = value < 0n ? -value : value;
  const whole = (absolute / 100n).toLocaleString("en-IN");
  const fraction = absolute % 100n;
  return `${value < 0n ? "-" : ""}₹${whole}${fraction === 0n ? "" : `.${String(fraction).padStart(2, "0")}`}`;
}

export function moneyInput(paise: number): string {
  const value = BigInt(checkedInteger(paise));
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function safeSum(numbers: number[]): number {
  return checkedInteger(numbers.reduce((total, value) => total + BigInt(checkedInteger(value)), 0n), "Total");
}

export function roundRatio(numerator: number, denominator: number, multiplier = 10_000): number {
  if (denominator <= 0) throw new Error("A positive denominator is required.");
  const n = BigInt(checkedInteger(numerator)) * BigInt(checkedInteger(multiplier));
  const d = BigInt(checkedInteger(denominator));
  const sign = n < 0n ? -1n : 1n;
  const absolute = n < 0n ? -n : n;
  return checkedInteger(sign * ((2n * absolute + d) / (2n * d)));
}

export function financialYear(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

export function normalise(name: string): string {
  return name.toLocaleLowerCase("en-IN").replace(/[^\p{L}\p{N}]/gu, "");
}

export function normaliseSite(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9/]/g, "");
}

export function todayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function formatDate(date: string): string {
  if (!date) return "";
  const parsed = new Date(date.length === 10 ? `${date}T00:00:00Z` : date);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(parsed).replaceAll(" ", "-");
}
