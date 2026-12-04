import { describe, expect, it } from "vitest";
import { checkedInteger, financialYear, formatDate, formatMoney, moneyInput, normalise, normaliseSite, parseMoney, roundRatio, safeSum } from "../src/lib/money";

describe("R1 money precision and display", () => {
  it("T01 parses rupees into integer paise and displays Indian grouping", () => {
    expect(parseMoney("1,234.5")).toBe(123450);
    expect(formatMoney(123456700)).toBe("₹12,34,567");
    expect(formatMoney(123456750)).toBe("₹12,34,567.50");
    expect(formatMoney(-500000)).toBe("-₹5,000");
    expect(formatMoney(1)).toBe("₹0.01");
  });
  it.each(["100.005", "0", "-1", "NaN", "Infinity", "1e5", "1.2.3", "", "abc"])("T01 rejects invalid payment amount %s", value => {
    expect(() => parseMoney(value)).toThrow("E05");
  });
  it("parses numbers using their decimal representation, without float multiplication", () => {
    expect(parseMoney(0.29)).toBe(29);
    expect(parseMoney(1234.56)).toBe(123456);
    expect(parseMoney("12,34,567.89")).toBe(123456789);
    expect(parseMoney("0", true)).toBe(0);
  });
  it("rejects unsafe integers before arithmetic can lose precision", () => {
    expect(() => parseMoney("90071992547409.92")).toThrow("E05");
    expect(() => checkedInteger(1.5)).toThrow("E05");
    expect(() => safeSum([Number.MAX_SAFE_INTEGER, 1])).toThrow("E05");
    expect(safeSum([Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 1])).toBe(1);
  });
  it("T27 rounds half up with integer intermediate arithmetic", () => {
    expect(roundRatio(37_000_000, 60_000_000)).toBe(6167);
    expect(roundRatio(1, 8, 100)).toBe(13);
    expect(roundRatio(-1, 8, 100)).toBe(-13);
    expect(() => roundRatio(100, 0)).toThrow();
  });
  it("formats form values reversibly without hiding paise", () => {
    expect(moneyInput(123456)).toBe("1234.56");
    expect(moneyInput(-1)).toBe("-0.01");
    expect(parseMoney(moneyInput(123456))).toBe(123456);
  });
  it("T14 derives financial year at the April boundary", () => {
    expect(financialYear("2026-03-31")).toBe("2025-26");
    expect(financialYear("2026-04-01")).toBe("2026-27");
  });
  it("T15 normalises payee names and site aliases deterministically", () => {
    expect(["S.R. Constructions", "SR CONSTRUCTIONS", "s r constructions"].map(normalise)).toEqual(["srconstructions", "srconstructions", "srconstructions"]);
    expect(normaliseSite("A/S.")).toBe("A/S");
  });
  it("formats dates without shifting an ISO ledger date", () => {
    expect(formatDate("2025-04-01")).toBe("01-Apr-2025");
  });
});
