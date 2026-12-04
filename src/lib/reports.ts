import type { Account, AppState, Obligation, Txn } from "@/db/schema";
import { safeSum, todayInIndia } from "@/lib/money";

export function obligationBalance(obligation: Obligation, state: Pick<AppState, "txns">, asOf = todayInIndia()) {
  if (obligation.status !== "ACTIVE" || obligation.oblDate > asOf) {
    return { paid: 0, refunded: 0, owed: 0, stillOwed: 0, overpaid: 0, status: obligation.status === "VOID" ? "VOID" : "NOT_YET_DUE" };
  }
  const linked = state.txns.filter(t => t.status === "ACTIVE" && t.obligationId === obligation.id && t.txnDate <= asOf);
  const paid = safeSum(linked.filter(t => t.kind === "PAYMENT").map(t => t.grossPaise));
  const refunded = safeSum(linked.filter(t => t.kind === "RECEIPT" && t.receiptType === "VENDOR_REFUND").map(t => t.grossPaise));
  const owed = safeSum([obligation.amountPaise, -paid, refunded]);
  const status = owed < 0 ? "OVERPAID" : owed === 0 ? "SETTLED" : paid === 0 && refunded === 0 ? "OPEN" : "PART_PAID";
  return { paid, refunded, owed, stillOwed: Math.max(owed, 0), overpaid: Math.max(-owed, 0), status };
}

export function accountBalance(account: Account, state: Pick<AppState, "txns">, asOf = todayInIndia()): number {
  if (asOf < account.openingDate) return 0;
  const movements: number[] = [account.openingBalancePaise];
  for (const txn of state.txns) {
    if (txn.status !== "ACTIVE" || txn.txnDate > asOf || txn.txnDate < account.openingDate) continue;
    if (txn.kind === "RECEIPT" && txn.accountId === account.id) movements.push(txn.netPaise);
    if (txn.kind === "PAYMENT" && txn.accountId === account.id) movements.push(-txn.netPaise);
    if (txn.kind === "TRANSFER") {
      if (txn.accountId === account.id) movements.push(-txn.netPaise);
      if (txn.toAccountId === account.id) movements.push(txn.netPaise);
    }
  }
  return safeSum(movements);
}

export function sitePaid(txns: Txn[]): number {
  return safeSum(txns.filter(t => t.status === "ACTIVE" && t.booksStatus !== "NOT_CLASSIFIED").map(t => t.kind === "PAYMENT" && t.costNature === "SITE_COST" ? t.grossPaise : t.kind === "RECEIPT" && t.receiptType === "VENDOR_REFUND" ? -t.grossPaise : 0));
}

export function siteReceived(txns: Txn[]): number {
  return safeSum(txns.filter(t => t.status === "ACTIVE" && t.booksStatus !== "NOT_CLASSIFIED" && t.kind === "RECEIPT" && t.receiptType !== "VENDOR_REFUND").map(t => t.grossPaise));
}
