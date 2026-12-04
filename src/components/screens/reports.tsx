"use client";
import Link from "next/link";

import { useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Plus } from "lucide-react";
import type { Account, AppState, Obligation, Txn } from "@/db/schema";
import { useApp, PageHeader, Panel, Metric, Money, Status, Blank, SelectInput, TextField, FormModal } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { accountBalance, obligationBalance, sitePaid, siteReceived } from "@/lib/reports";
import { formatDate, formatMoney, safeSum, todayInIndia } from "@/lib/money";

function url(path: string, values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => { if (value !== undefined && value !== "") params.set(key, String(value)); });
  return `${path}${params.size ? `?${params}` : ""}`;
}
function shownTransactions(state: AppState, siteId?: number, from = "", to = todayInIndia()) {
  return state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus !== "NOT_CLASSIFIED" && t.siteId !== null && (!siteId || t.siteId === siteId) && (!from || t.txnDate >= from) && t.txnDate <= to);
}
function shownObligations(state: AppState, siteId?: number, to = todayInIndia()) {
  return state.obligations.filter(o => o.status === "ACTIVE" && (!siteId || o.siteId === siteId) && o.oblDate <= to);
}
function stillOwed(obligations: Obligation[], state: AppState, to?: string) {
  return safeSum(obligations.map(o => obligationBalance(o, state, to).stillOwed));
}
function Figure({ value, href, children }: { value: number; href: string; children?: ReactNode }) {
  return <Link className="text-link tabular" href={href}>{children || <Money value={value} />}</Link>;
}
function SiteName({ id, state }: { id: number; state: AppState }) {
  const site = state.sites.find(s => s.id === id);
  return <><span className="site-code">{site?.code || "Unclassified"}</span><small>{site?.name}</small></>;
}
function DateRange({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (value: string) => void; setTo: (value: string) => void }) {
  return <><div style={{ width: 155 }}><TextField label="From" name="report-from" type="date" value={from} onChange={setFrom} /></div><div style={{ width: 155 }}><TextField label="Through" name="report-through" type="date" value={to} onChange={setTo} /></div></>;
}
function RecentRows({ rows, state }: { rows: Txn[]; state: AppState }) {
  if (!rows.length) return <Blank title="No transactions in this view" description="Choose another site or record your first transaction." />;
  return <div className="table-wrap"><table className="data-table responsive-table"><thead><tr><th>Date</th><th>Party / description</th><th>Site</th><th>Kind</th><th className="amount">Gross</th></tr></thead><tbody>{rows.map(t => <tr key={t.id}><td data-label="Date">{formatDate(t.txnDate)}</td><td data-label="Party / description"><Link className="main-cell text-link" href={`/ledger?txn=${t.id}`}>{state.parties.find(p => p.id === t.partyId)?.name || (t.kind === "TRANSFER" ? "Internal transfer" : t.payeeRaw || "Unassigned party")}</Link><small>{t.description}</small></td><td data-label="Site">{t.siteId ? <span className="site-code">{state.sites.find(s => s.id === t.siteId)?.code}</span> : <span className="muted">Company transfer</span>}</td><td data-label="Kind"><Status value={t.kind} /></td><td data-label="Gross" className="amount"><Figure value={t.grossPaise} href={`/ledger?txn=${t.id}`} /></td></tr>)}</tbody></table></div>;
}

export function OverviewScreen() {
  const { state, actor } = useApp();
  const params = useSearchParams();
  const [siteValue, setSiteValue] = useState(params.get("site") || "all");
  const selectedSite = siteValue === "all" ? undefined : Number(siteValue);
  const [showMonthlyTable, setShowMonthlyTable] = useState(false);
  const today = todayInIndia();
  const selected = state.sites.find(s => s.id === selectedSite);
  const rows = shownTransactions(state, selectedSite);
  const bills = shownObligations(state, selectedSite);
  const activeAccounts = state.accounts.filter(a => a.active);
  const cash = safeSum(activeAccounts.map(a => accountBalance(a, state)));
  const restricted = safeSum(activeAccounts.filter(a => a.reraRole === "DESIGNATED").map(a => accountBalance(a, state)));
  const unsent = state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus === "CLASSIFIED" && !t.batchId);
  const corrections = state.txns.filter(t => t.status === "VOID" && t.booksStatus === "CONFIRMED_BY_CA" && !t.reversalBatchId);
  const unclassified = state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus === "NOT_CLASSIFIED");
  const months = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() - 11 + index);
    const key = date.toISOString().slice(0, 7);
    const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    return { key, end, label: new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(date), amount: sitePaid(rows.filter(t => t.txnDate.startsWith(key))) };
  });
  const chartMax = Math.max(...months.map(m => Math.abs(m.amount)), 1);
  const topVendors = state.parties.map(p => ({ party: p, owed: stillOwed(bills.filter(o => o.partyId === p.id), state) })).filter(v => v.owed > 0).sort((a, b) => b.owed - a.owed).slice(0, 5);
  const overviewSites = state.sites.filter(s => s.status !== "ARCHIVED" && (!selectedSite || s.id === selectedSite));
  return <>
    <PageHeader title="Overview" description="A clear view of your projects, payments, and balances.">
      <SelectInput value={siteValue} onChange={setSiteValue} placeholder="All sites" options={[{ value: "all", label: "All sites" }, ...state.sites.filter(s => s.status !== "ARCHIVED").map(s => ({ value: s.id, label: `${s.code} · ${s.name}` }))]} className="w-[205px]" />
      {actor.role === "accountant" && <Button asChild><Link href="/entry"><Plus data-icon="inline-start" />Add entry</Link></Button>}
    </PageHeader>
    <div className="metrics">
      <Metric label="Paid to date" value={sitePaid(rows)} note={selected ? selected.name : "Across all sites"} href={url("/ledger", { site: selectedSite, measure: "paid" })} />
      <Metric label="Still owed" value={stillOwed(bills, state)} note="From active bills and agreements" href={url("/obligations", { site: selectedSite, outstanding: 1 })} />
      <Metric label="Received to date" value={siteReceived(rows)} note="Excludes vendor refunds" href={url("/ledger", { site: selectedSite, measure: "received" })} />
      <Metric label="Company cash and bank" value={cash} note={<>Restricted (RERA): {formatMoney(restricted)}</>} href="/accounts" />
    </div>
    {(unsent.length > 0 || corrections.length > 0 || unclassified.length > 0) && <div className="notice"><span>{unsent.length} classified entries ({formatMoney(safeSum(unsent.map(t => t.grossPaise)))}, gross) awaiting CA handover{corrections.length ? `, ${corrections.length} correction${corrections.length === 1 ? "" : "s"} waiting` : ""}. {unclassified.length > 0 && <>{unclassified.length} entr{unclassified.length === 1 ? "y needs" : "ies need"} classification.</>}</span><Link href={actor.role === "accountant" ? "/quality" : unclassified.length ? "/ledger?books=NOT_CLASSIFIED" : "/ledger?books=CLASSIFIED"}>{actor.role === "accountant" ? "Review records" : "View entries"}</Link></div>}
    <div className="stack">
      <div className="two-col">
        <Panel title={selected ? `${selected.name} at a glance` : "Sites at a glance"} description="Site cost and outstanding vendor commitments" action={<Link className="text-link" href="/sites">View sites</Link>}>
          <div className="table-wrap"><table className="data-table responsive-table"><thead><tr><th>Site</th><th className="amount">Paid</th><th className="amount">Still owed</th><th className="amount">Received</th></tr></thead><tbody>{overviewSites.map(site => {
            const siteRows = rows.filter(t => t.siteId === site.id); const owed = stillOwed(bills.filter(o => o.siteId === site.id), state);
            return <tr key={site.id}><td data-label="Site"><Link className="main-cell text-link" href={`/sites/${site.id}`}>{site.name}</Link><small>{site.code} · {site.type === "COMPANY" ? "Company" : site.type === "CONTRACTING" ? "Contracting" : "Development"}</small></td><td data-label="Paid" className="amount"><Figure value={sitePaid(siteRows)} href={`/ledger?site=${site.id}&measure=paid`} /></td><td data-label="Still owed" className="amount"><Figure value={owed} href={`/obligations?site=${site.id}&outstanding=1`} /></td><td data-label="Received" className="amount"><Figure value={siteReceived(siteRows)} href={`/ledger?site=${site.id}&measure=received`} /></td></tr>;
          })}</tbody></table></div>
          <div className="table-footer"><span>Paid includes site costs. Company overhead stays in the ledger.</span></div>
        </Panel>
        <Panel title="Vendors still owed" description={selected ? selected.name : "Largest outstanding balances across sites"} action={<Link className="text-link" href="/vendors">View vendors</Link>}>
          {!topVendors.length ? <Blank title="No outstanding balances" description="All recorded bills in this view are settled." /> : <table className="data-table"><thead><tr><th>Vendor</th><th className="amount">Still owed</th></tr></thead><tbody>{topVendors.map(({ party, owed }) => <tr key={party.id}><td><Link className="main-cell text-link" href={`/vendors/${party.id}`}>{party.name}</Link></td><td className="amount"><Figure value={owed} href={url("/obligations", { party: party.id, site: selectedSite, outstanding: 1 })} /></td></tr>)}</tbody></table>}
        </Panel>
      </div>
      <Panel title="Monthly site payments" description="Gross site-cost payments less vendor refunds, over the last 12 months" action={<Button variant="ghost" size="sm" onClick={() => setShowMonthlyTable(!showMonthlyTable)}>{showMonthlyTable ? "Show chart" : "Show table"}</Button>}>
        {showMonthlyTable ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Month</th><th className="amount">Paid</th></tr></thead><tbody>{months.map(month => <tr key={month.key}><td>{month.key}</td><td className="amount"><Figure value={month.amount} href={url("/ledger", { site: selectedSite, measure: "paid", from: `${month.key}-01`, to: month.end })} /></td></tr>)}</tbody></table></div> : <div className="panel-body"><div className="chart" role="img" aria-label="Monthly site payments. Use Show table for the exact amounts.">{months.map(month => <Link key={month.key} className="chart-col" title={`${month.label} ${month.key.slice(0, 4)}: ${formatMoney(month.amount)}`} href={url("/ledger", { site: selectedSite, measure: "paid", from: `${month.key}-01`, to: month.end })}><div className="chart-bar" style={{ height: `${Math.max(Math.abs(month.amount) / chartMax * 100, 1)}%` }} /><span>{month.label}</span></Link>)}</div></div>}
      </Panel>
      <Panel title="Recent transactions" description="The latest 10 active entries" action={<Link className="text-link" href={url("/ledger", { site: selectedSite })}>View ledger</Link>}><RecentRows rows={state.txns.filter(t => t.status === "ACTIVE" && (!selectedSite || t.siteId === selectedSite)).sort((a, b) => b.txnDate.localeCompare(a.txnDate) || b.id - a.id).slice(0, 10)} state={state} /></Panel>
      {selectedSite && <p className="form-note">Cash and bank balances remain company-wide because funds are pooled across projects.</p>}
    </div>
  </>;
}

export function SitesScreen({ siteId }: { siteId?: number }) {
  const { state, actor } = useApp();
  const params = useSearchParams();
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState(params.get("from") || "");
  const [to, setTo] = useState(params.get("to") || todayInIndia());
  const [exposureHead, setExposureHead] = useState<number | null>(null);
  const site = state.sites.find(s => s.id === siteId);
  const validTo = to || todayInIndia();
  const allRows = shownTransactions(state, siteId, "", validTo);
  const periodRows = shownTransactions(state, siteId, from, validTo);
  const bills = shownObligations(state, siteId, validTo);
  const filteredSites = state.sites.filter(s => s.status !== "ARCHIVED" && `${s.code} ${s.name}`.toLowerCase().includes(search.toLowerCase()));
  const headRows = state.costHeads.map(head => ({ head, paid: sitePaid(periodRows.filter(t => t.costHeadId === head.id)), cumulativePaid: sitePaid(allRows.filter(t => t.costHeadId === head.id)), owed: stillOwed(bills.filter(o => o.costHeadId === head.id), state, validTo) })).filter(row => row.head.active || row.paid || row.owed || row.cumulativePaid);
  const exposure = headRows.find(row => row.head.id === exposureHead);
  if (siteId && !site) return <Blank title="Site not found" description="Choose a site from the Sites list." />;
  if (!siteId) return <>
    <PageHeader title="Sites" description="Project costs, receipts, and outstanding commitments.">{actor.role === "accountant" && <Button asChild><Link href="/settings?tab=sites"><Plus data-icon="inline-start" />Manage sites</Link></Button>}</PageHeader>
    <Panel title="All sites" description={`${filteredSites.length} sites in this view`}><div className="toolbar"><Input type="search" aria-label="Search sites" placeholder="Search sites..." value={search} onChange={e => setSearch(e.target.value)} /></div>
      {!filteredSites.length ? <Blank title="No matching sites" description="Try another search or add a site in Settings." /> : <div className="table-wrap"><table className="data-table responsive-table"><thead><tr><th>Site</th><th>Type</th><th>Status</th><th className="amount">Paid to date</th><th className="amount">Still owed</th><th className="amount">Received</th></tr></thead><tbody>{filteredSites.map(s => <tr key={s.id}><td data-label="Site"><Link className="main-cell text-link" href={`/sites/${s.id}`}>{s.name}</Link><small>{s.code}{s.reraFlag ? " · RERA project" : ""}</small></td><td data-label="Type">{s.type === "COMPANY" ? "Company" : s.type === "CONTRACTING" ? "Contracting" : "Development"}</td><td data-label="Status"><Status value={s.status} /></td><td data-label="Paid" className="amount"><Figure value={sitePaid(shownTransactions(state, s.id))} href={`/ledger?site=${s.id}&measure=paid`} /></td><td data-label="Still owed" className="amount"><Figure value={stillOwed(shownObligations(state, s.id), state)} href={`/obligations?site=${s.id}&outstanding=1`} /></td><td data-label="Received" className="amount"><Figure value={siteReceived(shownTransactions(state, s.id))} href={`/ledger?site=${s.id}&measure=received`} /></td></tr>)}</tbody></table></div>}
    </Panel>
  </>;
  return <>
    <PageHeader title={site!.name} description={`${site!.code} · ${site!.type === "CONTRACTING" ? "Contracting" : site!.type === "COMPANY" ? "Company" : "Development"}${site!.reraFlag ? " · RERA project" : ""}`}><Button variant="outline" asChild><Link href="/sites">All sites</Link></Button><Button variant="outline" asChild><Link href={url("/ledger", { site: siteId, from, to: validTo })}><Download data-icon="inline-start" />View ledger</Link></Button></PageHeader>
    <div className="metrics"><Metric label={from ? "Paid in period" : "Paid to date"} value={sitePaid(periodRows)} href={url("/ledger", { site: siteId, measure: "paid", from, to: validTo })} note={`Through ${formatDate(validTo)}`} /><Metric label="Still owed" value={stillOwed(bills, state, validTo)} href={url("/obligations", { site: siteId, outstanding: 1, to: validTo })} note="Balance at selected end date" /><Metric label={from ? "Received in period" : "Received to date"} value={siteReceived(periodRows)} href={url("/ledger", { site: siteId, measure: "received", from, to: validTo })} note="Excludes vendor refunds" /><Metric label="Exposure to date" value={safeSum([sitePaid(allRows), stillOwed(bills, state, validTo)])} href="#cost-heads" note="Cumulative paid plus still owed" /></div>
    <Panel title="Cost by head" description="Payments in the selected period; commitments and exposure at its end date" className="mb-6"><div className="toolbar"><DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />{from && to && from > to && <span className="negative form-note">From must be on or before Through.</span>}</div>
      <div className="table-wrap" id="cost-heads"><table className="data-table responsive-table"><thead><tr><th>Cost head</th><th>Group</th><th className="amount">{from ? "Paid in period" : "Paid to date"}</th><th className="amount">Still owed</th><th className="amount">Exposure to date</th></tr></thead><tbody>{headRows.map(({ head, paid, cumulativePaid, owed }) => <tr key={head.id}><td data-label="Cost head" className="main-cell">{head.name}<small>{head.code}</small></td><td data-label="Group" className="muted">{head.groupName.charAt(0) + head.groupName.slice(1).toLowerCase()}</td><td data-label="Paid" className="amount"><Figure value={paid} href={url("/ledger", { site: siteId, costHead: head.id, measure: "paid", from, to: validTo })} /></td><td data-label="Still owed" className="amount"><Figure value={owed} href={url("/obligations", { site: siteId, costHead: head.id, outstanding: 1, to: validTo })} /></td><td data-label="Exposure" className="amount"><button className="text-link" onClick={() => setExposureHead(head.id)}><Money value={safeSum([cumulativePaid, owed])} /></button></td></tr>)}</tbody><tfoot><tr><td colSpan={2}><strong>Total</strong></td><td className="amount"><Figure value={sitePaid(periodRows)} href={url("/ledger", { site: siteId, measure: "paid", from, to: validTo })} /></td><td className="amount"><Figure value={stillOwed(bills, state, validTo)} href={url("/obligations", { site: siteId, outstanding: 1, to: validTo })} /></td><td className="amount"><Money value={safeSum([sitePaid(allRows), stillOwed(bills, state, validTo)])} /></td></tr></tfoot></table></div>
      <div className="table-footer"><span>Exposure includes payments before the From date. Later corrections can restate historic balances.</span></div>
    </Panel>
    <Panel title="Recent site transactions" action={<Link className="text-link" href={url("/ledger", { site: siteId, from, to: validTo })}>View all</Link>}><RecentRows rows={periodRows.sort((a, b) => b.txnDate.localeCompare(a.txnDate) || b.id - a.id).slice(0, 10)} state={state} /></Panel>
    <FormModal open={!!exposure} onClose={() => setExposureHead(null)} title={exposure ? `${exposure.head.name}: exposure` : "Exposure"} description={`Cumulative site cost plus unpaid commitments through ${formatDate(validTo)}.`}>{exposure && <div className="stack"><dl className="detail-grid"><div><dt>Paid to date</dt><dd><Figure value={exposure.cumulativePaid} href={url("/ledger", { site: siteId, costHead: exposure.head.id, measure: "paid", to: validTo })} /></dd></div><div><dt>Still owed</dt><dd><Figure value={exposure.owed} href={url("/obligations", { site: siteId, costHead: exposure.head.id, outstanding: 1, to: validTo })} /></dd></div><div><dt>Total exposure</dt><dd><Money value={safeSum([exposure.cumulativePaid, exposure.owed])} /></dd></div></dl><p className="form-note">Open either component to inspect its supporting records. Overpayments remain in Paid and are not added a second time.</p><Button variant="outline" onClick={() => setExposureHead(null)}>Close breakdown</Button></div>}</FormModal>
  </>;
}

export function VendorsScreen({ partyId }: { partyId?: number }) {
  const { state, actor } = useApp();
  const params = useSearchParams();
  const [siteValue, setSiteValue] = useState(params.get("site") || "all");
  const [search, setSearch] = useState("");
  const [asOf, setAsOf] = useState(params.get("to") || todayInIndia());
  const selectedSite = siteValue === "all" ? undefined : Number(siteValue);
  const to = asOf || todayInIndia();
  const bills = shownObligations(state, selectedSite, to);
  const vendorRows = state.parties.filter(p => p.active && (["SUPPLIER", "CONTRACTOR", "LANDOWNER"].includes(p.kind) || bills.some(o => o.partyId === p.id)) && p.name.toLowerCase().includes(search.toLowerCase())).map(p => {
    const owned = bills.filter(o => o.partyId === p.id); const balances = owned.map(o => obligationBalance(o, state, to));
    return { party: p, bills: owned, owed: safeSum(balances.map(b => b.stillOwed)), overpaid: safeSum(balances.map(b => b.overpaid)), paid: sitePaid(shownTransactions(state, selectedSite, "", to).filter(t => t.partyId === p.id)), unlinked: state.txns.filter(t => t.status === "ACTIVE" && t.kind === "PAYMENT" && t.costNature === "SITE_COST" && t.partyId === p.id && !t.obligationId && (!selectedSite || t.siteId === selectedSite) && t.txnDate <= to) };
  }).sort((a, b) => b.owed - a.owed || a.party.name.localeCompare(b.party.name));
  const selectedParty = state.parties.find(p => p.id === partyId);
  const selectedBills = bills.filter(o => o.partyId === partyId);
  const selectedRows = state.txns.filter(t => t.partyId === partyId && t.status === "ACTIVE" && (!selectedSite || t.siteId === selectedSite) && t.txnDate <= to);
  const unlinked = selectedRows.filter(t => t.kind === "PAYMENT" && t.costNature === "SITE_COST" && !t.obligationId);
  const balanceRows = selectedBills.map(bill => ({ bill, ...obligationBalance(bill, state, to) }));
  if (partyId && !selectedParty) return <Blank title="Vendor not found" description="Choose a vendor from the Vendors list." />;
  return <>
    <PageHeader title={selectedParty ? selectedParty.name : "Vendors"} description={selectedParty ? "Bills, linked payments, refunds, and outstanding balances." : "See who is still owed and which payments need linking."}>{partyId && <Button variant="outline" asChild><Link href="/vendors">All vendors</Link></Button>}{actor.role === "accountant" && <Button asChild><Link href={url("/obligations", { party: partyId })}><Plus data-icon="inline-start" />Bills and agreements</Link></Button>}</PageHeader>
    {partyId && <div className="metrics"><Metric label="Still owed" value={safeSum(balanceRows.map(b => b.stillOwed))} href={url("/obligations", { party: partyId, site: selectedSite, outstanding: 1, to })} note="Unpaid bills and agreements" /><Metric label="Overpaid" value={safeSum(balanceRows.map(b => b.overpaid))} href={url("/obligations", { party: partyId, site: selectedSite, to })} note="Shown separately from amounts owed" /><Metric label="Paid to date" value={sitePaid(selectedRows.filter(t => t.booksStatus !== "NOT_CLASSIFIED"))} href={url("/ledger", { party: partyId, site: selectedSite, measure: "paid", to })} note="Site payments less vendor refunds" /><Metric label="Vendor balance" value={safeSum(balanceRows.map(b => b.owed))} href={url("/obligations", { party: partyId, site: selectedSite, to })} note="Still owed less overpaid" /></div>}
    <Panel title={selectedParty ? "Vendor statement" : "Vendor balances"} description={`Balances through ${formatDate(to)}. Payments made later do not settle this earlier balance.`}>
      <div className="toolbar">{!partyId && <Input type="search" aria-label="Search vendors" placeholder="Search vendors..." value={search} onChange={e => setSearch(e.target.value)} />}<SelectInput value={siteValue} onChange={setSiteValue} placeholder="All sites" options={[{ value: "all", label: "All sites" }, ...state.sites.filter(s => s.type !== "COMPANY" && s.status !== "ARCHIVED").map(s => ({ value: s.id, label: s.code }))]} className="w-[165px]" /><div style={{ width: 155 }}><TextField label="Balance date" name="vendor-balance-date" type="date" value={asOf} onChange={setAsOf} /></div></div>
      {!partyId ? !vendorRows.length ? <Blank title="No matching vendors" description="Try a different search or site filter." /> : <div className="table-wrap"><table className="data-table responsive-table"><thead><tr><th>Vendor</th><th>Open bills</th><th className="amount">Paid to date</th><th className="amount">Still owed</th><th className="amount">Overpaid</th><th>Unlinked payments</th></tr></thead><tbody>{vendorRows.map(({ party, bills: owned, owed, overpaid, paid, unlinked: direct }) => <tr key={party.id}><td data-label="Vendor"><Link className="main-cell text-link" href={url(`/vendors/${party.id}`, { site: selectedSite, to })}>{party.name}</Link><small>{party.kind.toLowerCase()}</small></td><td data-label="Open bills"><Link className="text-link" href={url("/obligations", { party: party.id, site: selectedSite, outstanding: 1, to })}>{owned.filter(o => obligationBalance(o, state, to).stillOwed > 0).length}</Link></td><td data-label="Paid" className="amount"><Figure value={paid} href={url("/ledger", { party: party.id, site: selectedSite, measure: "paid", to })} /></td><td data-label="Still owed" className="amount"><Figure value={owed} href={url("/obligations", { party: party.id, site: selectedSite, outstanding: 1, to })} /></td><td data-label="Overpaid" className="amount"><Figure value={overpaid} href={url("/obligations", { party: party.id, site: selectedSite, to })} /></td><td data-label="Unlinked payments">{direct.length ? <Link className="text-link" href={url(`/vendors/${party.id}`, { site: selectedSite, to })}>{direct.length} to review</Link> : <span className="muted">None</span>}</td></tr>)}</tbody></table></div> : !selectedBills.length ? <Blank title="No bills or agreements recorded" description="Direct payments appear below. Add a bill or agreement to track an amount owed." /> : <div className="table-wrap"><table className="data-table responsive-table"><thead><tr><th>Reference</th><th>Site</th><th className="amount">Agreed / billed</th><th className="amount">Linked payments</th><th className="amount">Refunded</th><th className="amount">Balance</th><th>Status</th></tr></thead><tbody>{balanceRows.map(({ bill, paid, refunded, owed, status }) => <tr key={bill.id}><td data-label="Reference"><Link className="main-cell text-link" href={url("/obligations", { party: partyId, site: bill.siteId, obligation:bill.id, to })}>{bill.reference}</Link><small>{bill.kind.toLowerCase()} · {formatDate(bill.oblDate)}</small></td><td data-label="Site"><SiteName id={bill.siteId} state={state} /></td><td data-label="Agreed / billed" className="amount"><Figure value={bill.amountPaise} href={url("/obligations", { party: partyId, site: bill.siteId, obligation:bill.id, to })} /></td><td data-label="Linked payments" className="amount"><Figure value={paid} href={url("/ledger", { obligation: bill.id, kind: "PAYMENT", to })} /></td><td data-label="Refunded" className="amount"><Figure value={refunded} href={url("/ledger", { obligation: bill.id, receiptType: "VENDOR_REFUND", to })} /></td><td data-label="Balance" className="amount"><Figure value={owed} href={url("/obligations", { party: partyId, site: bill.siteId, obligation:bill.id, to })} /></td><td data-label="Status"><Status value={status} /></td></tr>)}</tbody></table></div>}
      <div className="table-footer"><span>Unlinked payments count as paid, but do not reduce a bill until linked. Overpayments remain separate.</span></div>
    </Panel>
    {partyId && <div className="stack" style={{ marginTop: 24 }}><Panel title="Unlinked payments" description="These payments have not been applied to a bill or agreement" action={actor.role === "accountant" && unlinked.length ? <Link className="text-link" href={url("/obligations", { party: partyId, site: selectedSite })}>Link to a bill</Link> : undefined}><RecentRows rows={unlinked.sort((a, b) => b.txnDate.localeCompare(a.txnDate))} state={state} /></Panel><Panel title="Payments and refunds" description="All active vendor payments and refunds through the selected date"><RecentRows rows={selectedRows.filter(t => t.kind === "PAYMENT" || t.receiptType === "VENDOR_REFUND").sort((a, b) => b.txnDate.localeCompare(a.txnDate))} state={state} /></Panel></div>}
  </>;
}

export function AccountsScreen() {
  const { state, actor } = useApp();
  const params = useSearchParams();
  const [asOf, setAsOf] = useState(params.get("to") || todayInIndia());
  const [detailId, setDetailId] = useState<number | null>(null);
  const to = asOf || todayInIndia();
  const activeAccounts = state.accounts.filter(a => a.active);
  const balances = useMemo(() => activeAccounts.map(account => ({ account, balance: accountBalance(account, state, to) })), [activeAccounts, state, to]);
  const total = safeSum(balances.map(row => row.balance));
  const restricted = safeSum(balances.filter(row => row.account.reraRole === "DESIGNATED").map(row => row.balance));
  const selected = state.accounts.find(a => a.id === detailId);
  const movements = selected ? state.txns.filter(t => t.status === "ACTIVE" && (t.accountId === selected.id || t.toAccountId === selected.id) && t.txnDate >= selected.openingDate && t.txnDate <= to) : [];
  const received = selected ? safeSum(movements.filter(t => t.kind === "RECEIPT" && t.accountId === selected.id).map(t => t.netPaise)) : 0;
  const paid = selected ? safeSum(movements.filter(t => t.kind === "PAYMENT" && t.accountId === selected.id).map(t => t.netPaise)) : 0;
  const transferredIn = selected ? safeSum(movements.filter(t => t.kind === "TRANSFER" && t.toAccountId === selected.id).map(t => t.netPaise)) : 0;
  const transferredOut = selected ? safeSum(movements.filter(t => t.kind === "TRANSFER" && t.accountId === selected.id).map(t => t.netPaise)) : 0;
  const opening = selected && to >= selected.openingDate ? selected.openingBalancePaise : 0;
  const selectedBalance = selected ? accountBalance(selected, state, to) : 0;
  const breakdownLink = (account: Account, kind?: string) => url("/ledger", { account: account.id, kind, basis:"net", sign:kind==="PAYMENT"?"minus":undefined, from: account.openingDate, to });
  return <>
    <PageHeader title="Accounts" description="Cash and bank balances, with restricted project funds shown separately.">{actor.role === "accountant" && <Button variant="outline" asChild><Link href="/settings?tab=accounts">Manage accounts</Link></Button>}</PageHeader>
    <div className="metrics"><Metric label="Company cash and bank" value={total} href="#account-balances" note={`As of ${formatDate(to)}`} /><Metric label="Restricted (RERA)" value={restricted} href="#account-balances" note="Designated accounts only" /><Metric label="Outside designated accounts" value={safeSum([total, -restricted])} href="#account-balances" note="Total less designated balances" /><Metric label="Cash on hand" value={safeSum(balances.filter(row => row.account.type === "CASH").map(row => row.balance))} href="#account-balances" note="Based on recorded cash entries" /></div>
    <Panel title="Account balances" description="Opening balance plus receipts and transfers in, less payments and transfers out"><div className="toolbar"><div style={{ width: 170 }}><TextField label="Balance date" name="account-balance-date" type="date" value={asOf} onChange={setAsOf} /></div><p className="form-note">Select a balance to inspect its full calculation.</p></div>
      {!balances.length ? <Blank title="No accounts yet" description="Add a bank or cash account in Settings." /> : <div className="table-wrap" id="account-balances"><table className="data-table responsive-table"><thead><tr><th>Account</th><th>Type</th><th>Project role</th><th className="amount">Opening balance</th><th className="amount">Balance</th><th>Records</th></tr></thead><tbody>{balances.map(({ account, balance }) => <tr key={account.id}><td data-label="Account"><button className="main-cell text-link" onClick={() => setDetailId(account.id)}>{account.name}</button><small>Opened {formatDate(account.openingDate)}</small></td><td data-label="Type">{account.type === "CASH" ? "Cash" : account.type === "BANK_CURRENT" ? "Current bank" : "Other bank"}</td><td data-label="Project role">{account.reraRole === "NONE" ? <span className="muted">Company-wide</span> : <><Status value={account.reraRole} /><small>{state.sites.find(s => s.id === account.siteId)?.code}</small></>}</td><td data-label="Opening balance" className="amount"><button className="text-link" onClick={() => setDetailId(account.id)}><Money value={account.openingBalancePaise} /></button></td><td data-label="Balance" className="amount"><button className="text-link" onClick={() => setDetailId(account.id)}><Money value={balance} /></button></td><td data-label="Records"><Link className="text-link" href={breakdownLink(account)}>View movements</Link></td></tr>)}</tbody></table></div>}
      <div className="table-footer"><span>Cash movements use net amounts after TDS. No bank-statement reconciliation is included in Phase 1.</span></div>
    </Panel>
    <FormModal open={!!selected} onClose={() => setDetailId(null)} title={selected?.name || "Account balance"} description={`Balance calculation through ${formatDate(to)}. Opening values and ledger movements are shown separately.`}>{selected && <div className="stack"><table className="data-table"><tbody><tr><td>Opening balance<small>{formatDate(selected.openingDate)}</small></td><td className="amount"><Money value={opening} /></td></tr><tr><td>Receipts, net of TDS</td><td className="amount"><Figure value={received} href={breakdownLink(selected, "RECEIPT")} /></td></tr><tr><td>Transfers in</td><td className="amount"><Figure value={transferredIn} href={url("/ledger", { account: selected.id, kind: "TRANSFER", direction: "in", basis:"net", from: selected.openingDate, to })} /></td></tr><tr><td>Payments, net of TDS</td><td className="amount"><Figure value={-paid} href={breakdownLink(selected, "PAYMENT")} /></td></tr><tr><td>Transfers out</td><td className="amount"><Figure value={-transferredOut} href={url("/ledger", { account: selected.id, kind: "TRANSFER", direction: "out", basis:"net", sign:"minus", from: selected.openingDate, to })} /></td></tr><tr><td><strong>Closing balance</strong></td><td className="amount"><strong><Money value={selectedBalance} /></strong></td></tr></tbody></table><p className="form-note">Opening balance is a master-data input. {to < selected.openingDate ? "This account had not opened by the selected date." : "Unclassified payments still affect cash because the money moved."}</p><Button variant="outline" onClick={() => setDetailId(null)}>Close breakdown</Button></div>}</FormModal>
  </>;
}
