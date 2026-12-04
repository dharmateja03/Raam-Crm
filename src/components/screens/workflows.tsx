"use client";
import Link from "next/link";

import { useRef, useState, type FormEvent } from "react";
import { Download, FileSpreadsheet, Upload, Check, Eye, Plus, RotateCcw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { ImportRun } from "@/db/schema";
import { formatDate, formatMoney, safeSum, todayInIndia } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Blank, FormError, FormModal, FormSubmit, Money, PageHeader, Panel, ReasonModal, SelectInput, Status, TextField, fetchJson, useApp } from "@/components/shared";

const importNo = (id: number) => `IM-${String(id).padStart(4, "0")}`;

function ImportSummary({ run }: { run: ImportRun }) {
  return <div className="metrics">{[["Rows read", run.rowsTotal], ["Ready to import", run.rowsOk], ["With warnings", run.rowsWarning], ["With errors", run.rowsError]].map(([label, value]) => <div className="metric" key={label}><div className="metric-label">{label}</div><div className="metric-value tabular">{value}</div><div className="metric-note">{label === "With errors" ? "These rows will not be saved" : label === "With warnings" ? "Review before approval" : "\u00a0"}</div></div>)}</div>;
}

export function ImportsScreen() {
  const { state, actor, run, refresh, storage } = useApp();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [undoId, setUndoId] = useState<number | null>(null);
  const [partyRow, setPartyRow] = useState<number | null>(null);
  const [partyAction, setPartyAction] = useState("existing");
  const [partyId, setPartyId] = useState("");
  const [partyError, setPartyError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const selected = state.imports.find(i => i.id === selectedId);
  const readyUnmatched = selected?.preview.some(r => !r.errors.length && r.warnings.some(w => w.startsWith("W03:")));
  const filtered = selected?.preview.map((row, index) => ({ row, index })).filter(({ row }) => filter === "all" || filter === "errors" && row.errors.length > 0 || filter === "warnings" && !row.errors.length && row.warnings.length > 0 || filter === "ready" && !row.errors.length) ?? [];
  const perPage = 15;
  const pageRows = filtered.slice(page * perPage, (page + 1) * perPage);
  const selectedPartyRow = partyRow === null ? undefined : selected?.preview[partyRow];
  const partySuggestions = (selectedPartyRow?.data.suggestions ?? []) as { id: number; name: string; score: number }[];
  const mayEdit = actor.role === "accountant";

  function chooseFile(candidate?: File) {
    setError("");
    if (!candidate) return;
    if (!/\.xlsx$/i.test(candidate.name) || candidate.size > 10 * 1024 * 1024) { setError("Choose an .xlsx workbook no larger than 10 MB."); return; }
    setFile(candidate);
  }
  async function upload(event: FormEvent) {
    event.preventDefault(); if (!file) return;
    setPending(true); setError("");
    try {
      let result;
      if (storage) {
        const ticket = await fetchJson("/api/imports", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"ticket",filename:file.name,size:file.size})});
        const uploaded = await fetch(ticket.signedUrl,{method:"PUT",headers:{"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},body:file});
        if(!uploaded.ok)throw new Error("Private upload failed. Please try again.");
        result=await fetchJson("/api/imports",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({storagePath:ticket.path,filename:file.name})});
      } else {
        const body = new FormData(); body.set("file", file);
        result = await fetchJson("/api/imports", { method: "POST", body });
      }
      const record = result.result ?? result;
      await refresh(); setSelectedId(record.id); setFilter("all"); setPage(0);
      toast.success("Workbook checked. Review the preview before approval.");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to preview workbook."); }
    finally { setPending(false); }
  }
  async function action(body: Record<string, unknown>, message: string) {
    setPending(true); setError("");
    try { await run(body, message); } catch (e) { setError(e instanceof Error ? e.message : "Unable to complete the action."); }
    finally { setPending(false); }
  }

  return <>
    <PageHeader title="Excel imports" description="Check your workbook, review every issue, then save the ready rows."><Button variant="outline" asChild><a download href="/api/files?type=template"><Download data-icon="inline-start"/>Download template</a></Button></PageHeader>
    <div className="stack">
      {mayEdit && <Panel title="Import a workbook" description="Use the current template with Payments, Receipts, Transfers, and Bills and agreements."><form onSubmit={upload} className="panel-body" style={{ paddingTop: 0 }}>
        <div onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); chooseFile(e.dataTransfer.files[0]); }} style={{ border: `1px dashed ${dragging ? "var(--primary)" : "var(--border)"}`, borderRadius: 6, padding: "25px 22px", background: dragging ? "var(--accent)" : "var(--background)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 18, flexWrap: "wrap" }}>
          <div className="inline-actions"><FileSpreadsheet size={27} strokeWidth={1.4}/><div><div>{file ? file.name : "Choose an Excel workbook or drop it here"}</div><p className="form-note">{file ? `${(file.size / 1024).toFixed(1)} KB` : ".xlsx only, up to 10 MB. Nothing is saved until approval."}</p></div></div>
          <div className="inline-actions"><input ref={input} type="file" accept=".xlsx" aria-label="Excel workbook" className="sr-only" onChange={e => chooseFile(e.target.files?.[0])}/><Button variant="outline" type="button" onClick={() => input.current?.click()} disabled={pending}>Choose file</Button><Button type="submit" disabled={!file || pending}><Upload data-icon="inline-start"/>{pending ? "Checking..." : "Preview workbook"}</Button></div>
        </div>
        <FormError error={error}/>
      </form></Panel>}

      {selected && <div data-testid="import-preview" className="stack">
        <div className="inline-actions" style={{ justifyContent: "space-between" }}><div className="inline-actions"><h2>{importNo(selected.id)} preview</h2><Status value={selected.status}/><span className="muted">{selected.filename}</span></div><Button variant="ghost" onClick={() => setSelectedId(null)}>Close preview</Button></div>
        <ImportSummary run={selected}/>
        {selected.status === "PREVIEW" && readyUnmatched && <Alert><AlertDescription>Some ready rows have unmatched parties. Resolve their party choices before approving this import.</AlertDescription></Alert>}
        <Panel>
          <div className="toolbar"><SelectInput label="Preview filter" id="preview-filter" value={filter} onChange={value => { setFilter(value); setPage(0); }} options={[{ value: "all", label: "All rows" }, { value: "ready", label: "Ready rows" }, { value: "warnings", label: "Warnings" }, { value: "errors", label: "Errors" }]}/><span className="muted">{selected.rowsSkipped} blank rows skipped</span><div className="inline-actions" style={{ marginLeft: "auto" }}>{selected.rowsError > 0 && <Button variant="outline" asChild><a download href={`/api/files?type=errors&id=${selected.id}`}><Download data-icon="inline-start"/>Error workbook</a></Button>}{mayEdit && selected.status === "PREVIEW" && <><Button variant="outline" disabled={pending} onClick={() => action({ action: "discardImport", id: selected.id }, "Preview discarded")}>Discard preview</Button><Button disabled={pending || !selected.rowsOk || readyUnmatched} onClick={() => action({ action: "approveImport", id: selected.id }, "Ready rows imported")}><Check data-icon="inline-start"/>Approve {selected.rowsOk} ready rows</Button></>}{mayEdit && selected.status === "APPROVED" && <Button variant="outline" disabled={pending} onClick={() => setUndoId(selected.id)}><RotateCcw data-icon="inline-start"/>Undo import</Button>}</div></div>
          <div className="table-wrap"><table className="data-table"><thead><tr><th>Source</th><th>Description and party</th><th className="amount">Amount</th><th>Status</th><th>Review</th></tr></thead><tbody>{pageRows.map(({ row, index }) => <tr key={`${row.sheet}-${row.row}`}><td className="main-cell">{row.sheet}<small>Excel row {row.row}</small></td><td>{String(row.data.description || row.data.reference || "No description")}<small>{String(row.data.partyName || "Between company accounts")}</small></td><td className="amount">{typeof (row.data.amountPaise ?? row.data.grossPaise) === "number" ? <Money value={Number(row.data.amountPaise ?? row.data.grossPaise)}/> : "Invalid"}</td><td><Status value={row.errors.length ? "ERROR" : row.warnings.length ? "PREVIEW" : "CLASSIFIED"}/></td><td style={{ maxWidth: 380 }}>{row.errors.map((message, i) => <p className="negative" style={{ margin: "3px 0" }} key={i}>{message}</p>)}{row.warnings.map((message, i) => <p className="muted" style={{ margin: "3px 0" }} key={i}>{message}</p>)}{!row.errors.length && !row.warnings.length && <span className="muted">Ready to import</span>}{row.warnings.some(w => w.startsWith("W03:")) && selected.status === "PREVIEW" && <Button size="sm" variant="outline" onClick={() => { setPartyRow(index); setPartyAction("existing"); setPartyId(""); setPartyError(""); }}>Resolve party</Button>}</td></tr>)}{!pageRows.length && <tr><td colSpan={5} className="empty-row">No rows match this filter.</td></tr>}</tbody></table></div>
          <div className="table-footer"><span>{filtered.length ? page * perPage + 1 : 0}-{Math.min((page + 1) * perPage, filtered.length)} of {filtered.length} rows</span><div className="inline-actions"><Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={(page + 1) * perPage >= filtered.length} onClick={() => setPage(page + 1)}>Next</Button></div></div>
        </Panel>
      </div>}

      <Panel title="Import history" description="Uploads remain traceable, including discarded previews and undone imports.">
        {!state.imports.length ? <Blank title="No imports yet" description="Download the template, add a few records, and upload it for review."/> : <div className="table-wrap"><table className="data-table responsive-table"><thead><tr><th>Import</th><th>File</th><th>Created</th><th>Ready / errors</th><th>Status</th><th>Action</th></tr></thead><tbody>{state.imports.map(item => <tr key={item.id}><td data-label="Import" className="main-cell">{importNo(item.id)}</td><td data-label="File">{item.filename}</td><td data-label="Created">{formatDate(item.createdAt)}</td><td data-label="Ready / errors">{item.rowsOk} / {item.rowsError}</td><td data-label="Status"><Status value={item.status}/></td><td data-label="Action"><Button size="sm" variant="ghost" onClick={() => { setSelectedId(item.id); setFilter("all"); setPage(0); setError(""); }}><Eye data-icon="inline-start"/>Review</Button></td></tr>)}</tbody></table></div>}
      </Panel>
    </div>
    <ReasonModal open={undoId !== null} onClose={() => setUndoId(null)} title={`Undo ${undoId ? importNo(undoId) : "import"}`} description="This voids every payment, receipt, transfer, and bill created by the import. The original records and audit history are preserved. Later linked payments or an open CA batch may block the undo." label="Undo import" onConfirm={async reason => { await run({ action: "undoImport", id: undoId, reason }, "Import undone"); }}/>
    <FormModal open={partyRow !== null} onClose={() => setPartyRow(null)} title="Resolve unmatched party" description={`Choose how to record '${String(selectedPartyRow?.data.partyName ?? "")}'. This applies to matching names throughout this workbook.`}><form onSubmit={async e => { e.preventDefault(); if (!selected || partyRow === null) return; setPending(true); setPartyError(""); try { await run({ action: "decideParty", id: selected.id, rowIndex: partyRow, decision: { action: partyAction, ...(partyId ? { partyId: Number(partyId) } : {}) } }, "Party choice saved"); setPartyRow(null); } catch (e) { setPartyError(e instanceof Error ? e.message : "Unable to save party choice."); } finally { setPending(false); } }}><FieldGroup><SelectInput label="Action" id="party-action" value={partyAction} onChange={setPartyAction} options={[{ value: "existing", label: "Use an existing party" }, { value: "create", label: "Create a new party" }, { value: "alias", label: "Add spelling as an alias" }]}/>{partyAction !== "create" && <SelectInput label="Existing party" id="resolve-party" value={partyId} onChange={setPartyId} options={state.parties.filter(p => p.active).map(p => ({ value: p.id, label: p.name }))}/>} {!!partySuggestions.length && <p className="form-note">Suggested matches: {partySuggestions.map(p => p.name).join(", ")}. Suggestions are never applied automatically.</p>}{partyAction === "create" && <p className="form-note">The new party will be created only when the import is approved.</p>}</FieldGroup><FormError error={partyError}/><FormSubmit pending={pending} onCancel={() => setPartyRow(null)} label="Save party choice"/></form></FormModal>
  </>;
}

export function ExportsScreen() {
  const { state, actor, run } = useApp();
  const today = todayInIndia();
  const [open, setOpen] = useState(false);
  const [periodFrom, setPeriodFrom] = useState(`${Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0)}-04-01`);
  const [periodTo, setPeriodTo] = useState(today);
  const [siteId, setSiteId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [voidId, setVoidId] = useState<number | null>(null);
  const [detailsId, setDetailsId] = useState<number | null>(null);
  const corrections = state.txns.filter(t => t.status === "VOID" && t.batchId && !t.reversalBatchId && state.batches.find(b => b.id === t.batchId)?.status === "CONFIRMED");
  const unsent = state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus === "CLASSIFIED" && !t.batchId);
  const unclassified = state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus === "NOT_CLASSIFIED");
  const preview = unsent.filter(t => t.txnDate >= periodFrom && t.txnDate <= periodTo && (!siteId || t.siteId === Number(siteId)) && (!accountId || t.accountId === Number(accountId) || t.toAccountId === Number(accountId)));
  const details = state.batches.find(b => b.id === detailsId);
  const confirming = state.batches.find(b => b.id === confirmId);
  const mayEdit = actor.role === "accountant";

  return <>
    <PageHeader title="CA exports" description="Prepare a fixed Excel handover and keep track of what the CA has received.">{mayEdit && <Button onClick={() => { setOpen(true); setError(""); }}><Plus data-icon="inline-start"/>Create export batch</Button>}</PageHeader>
    <div className="metrics">{[["Not yet in a batch", unsent.length, "Classified transactions"], ["Corrections waiting", corrections.length, "Included in the next batch"], ["Needs classification", unclassified.length, "Cannot be exported yet"], ["Confirmed batches", state.batches.filter(b => b.status === "CONFIRMED").length, "Acknowledged by the CA"]].map(([label, value, note]) => <div className="metric" key={label}><div className="metric-label">{label}</div><div className="metric-value tabular">{value}</div><div className="metric-note">{note}</div></div>)}</div>
    <div className="notice"><span>Open batches lock their transactions. Confirmed records are corrected by voiding and entering a replacement.</span><Link href="/ledger" className="text-link">View ledger</Link></div>
    <Panel title="Batch history" description="Every download returns the original file, including after confirmation or batch voiding.">
      {!state.batches.length ? <Blank title="No CA batches yet" description="Create a batch to preview and export classified transactions."/> : <div className="table-wrap"><table className="data-table responsive-table"><thead><tr><th>Batch</th><th>Period</th><th>Rows</th><th className="amount">Gross total</th><th>Status</th><th>Actions</th></tr></thead><tbody>{state.batches.map(batch => <tr key={batch.id}><td data-label="Batch"><button className="text-link" onClick={() => setDetailsId(batch.id)}>{batch.batchNo}</button><small>{batch.correctionCount ? `${batch.correctionCount} correction${batch.correctionCount === 1 ? "" : "s"}` : "No corrections"}</small></td><td data-label="Period">{formatDate(batch.periodFrom)}<small>to {formatDate(batch.periodTo)}</small></td><td data-label="Rows">{batch.rowCount}</td><td data-label="Gross total" className="amount"><Money value={batch.grossPaise}/></td><td data-label="Status"><Status value={batch.status}/></td><td data-label="Actions"><div className="inline-actions"><Button size="sm" variant="outline" asChild><a download href={`/api/files?type=batch&id=${batch.id}`} aria-label={`Download ${batch.batchNo}`}><Download data-icon="inline-start"/>Excel</a></Button>{mayEdit && batch.status === "OPEN" && <><Button size="sm" variant="ghost" onClick={() => { setConfirmId(batch.id); setError(""); }}>Confirm</Button><Button size="sm" variant="ghost" onClick={() => setVoidId(batch.id)}>Void</Button></>}</div></td></tr>)}</tbody></table></div>}
    </Panel>
    <FormModal open={open} onClose={() => setOpen(false)} title="Create CA export batch" description="Review the period, filters, and totals. Creating the batch freezes its file and locks the selected records."><form onSubmit={async e => { e.preventDefault(); setPending(true); setError(""); try { await run({ action: "createBatch", input: { periodFrom, periodTo, ...(siteId ? { siteId: Number(siteId) } : {}), ...(accountId ? { accountId: Number(accountId) } : {}) } }, "CA export batch created"); setOpen(false); } catch (e) { setError(e instanceof Error ? e.message : "Unable to create batch."); } finally { setPending(false); } }}><FieldGroup className="forms-grid"><TextField name="period-from" label="From date" type="date" value={periodFrom} onChange={setPeriodFrom} required/><TextField name="period-to" label="To date" type="date" value={periodTo} onChange={setPeriodTo} required/><SelectInput id="export-site" label="Site" placeholder="All sites" value={siteId} onChange={setSiteId} options={state.sites.map(s => ({ value: s.id, label: s.name }))}/><SelectInput id="export-account" label="Account" placeholder="All accounts" value={accountId} onChange={setAccountId} options={state.accounts.map(a => ({ value: a.id, label: a.name }))}/></FieldGroup><div className="panel" style={{ marginTop: 22 }}><div className="panel-heading"><h2>Export preview</h2><span>{preview.length} transaction{preview.length === 1 ? "" : "s"}</span></div><table className="data-table"><thead><tr><th>Kind</th><th className="amount">Gross</th><th className="amount">TDS</th><th className="amount">Net</th></tr></thead><tbody>{["PAYMENT", "RECEIPT", "TRANSFER"].map(kind => { const rows = preview.filter(t => t.kind === kind); return <tr key={kind}><td>{kind === "PAYMENT" ? "Payments" : kind === "RECEIPT" ? "Receipts" : "Transfers"}</td><td className="amount"><Money value={safeSum(rows.map(t => t.grossPaise))}/></td><td className="amount"><Money value={safeSum(rows.map(t => t.tdsPaise))}/></td><td className="amount"><Money value={safeSum(rows.map(t => t.netPaise))}/></td></tr>; })}</tbody></table><div className="table-footer"><span>{corrections.length} pending correction{corrections.length === 1 ? "" : "s"}, across all periods and sites</span><span>{unclassified.length} unclassified, excluded</span></div></div><p className="form-note" style={{ marginTop: 12 }}>The workbook contains Summary, Transactions, Corrections, and Ledger map sheets.</p><FormError error={error}/><div className="form-actions"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" disabled={pending || (!preview.length && !corrections.length) || periodFrom > periodTo}>{pending ? "Creating..." : "Create and lock batch"}</Button></div></form></FormModal>
    <FormModal open={confirmId !== null} onClose={() => setConfirmId(null)} title={`Confirm ${confirming?.batchNo ?? "CA batch"}`} description="Record confirmation only after the CA has entered this batch into their books. This confirmation is permanent."><div className="notice"><ShieldCheck size={18}/><span>{confirming?.rowCount ?? 0} transaction{confirming?.rowCount === 1 ? "" : "s"} and {confirming?.correctionCount ?? 0} correction{confirming?.correctionCount === 1 ? "" : "s"} will be marked confirmed.</span></div><FormError error={error}/><div className="form-actions"><Button variant="outline" onClick={() => setConfirmId(null)}>Cancel</Button><Button disabled={pending} onClick={async () => { setPending(true); setError(""); try { await run({ action: "confirmBatch", id: confirmId }, "CA confirmation recorded"); setConfirmId(null); } catch (e) { setError(e instanceof Error ? e.message : "Unable to confirm batch."); } finally { setPending(false); } }}>{pending ? "Confirming..." : "Record CA confirmation"}</Button></div></FormModal>
    <ReasonModal open={voidId !== null} onClose={() => setVoidId(null)} title="Void open CA batch" description="This unlocks the batch's transactions and returns its corrections to the waiting list. Its original Excel file is preserved." label="Void batch" onConfirm={async reason => { await run({ action: "voidBatch", id: voidId, reason }, "CA batch voided"); }}/>
    <FormModal open={detailsId !== null} onClose={() => setDetailsId(null)} title={details?.batchNo ?? "Batch details"} description="The checksum identifies the exact frozen file. Re-downloading does not regenerate it.">{details && <><dl className="detail-grid"><div><dt>Status</dt><dd><Status value={details.status}/></dd></div><div><dt>Generated</dt><dd>{formatDate(details.createdAt)}</dd></div><div><dt>Transactions</dt><dd>{details.rowCount}</dd></div><div><dt>Corrections</dt><dd>{details.correctionCount}</dd></div><div><dt>Gross total</dt><dd>{formatMoney(details.grossPaise)}</dd></div><div><dt>Confirmed on</dt><dd>{details.confirmedAt ? formatDate(details.confirmedAt) : "Not confirmed"}</dd></div></dl><p className="form-note">SHA-256</p><code style={{ display: "block", overflowWrap: "anywhere", background: "var(--muted)", borderRadius: 4, padding: 12, fontSize: 12, marginTop: 7 }}>{details.fileSha256}</code>{details.voidReason && <p className="form-note" style={{ marginTop: 14 }}>Void reason: {details.voidReason}</p>}<div className="form-actions"><Button variant="outline" onClick={() => setDetailsId(null)}>Close</Button><Button asChild><a download href={`/api/files?type=batch&id=${details.id}`}><Download data-icon="inline-start"/>Download Excel</a></Button></div></>}</FormModal>
  </>;
}
