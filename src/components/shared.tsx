"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { LoaderCircle, Plus } from "lucide-react";
import type { Actor, AppState } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldLabel, FieldGroup } from "@/components/ui/field";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { formatMoney } from "@/lib/money";

export type UiState = AppState & { quality?: {code:string;title:string;detail:string;txnId?:number;obligationId?:number}[] };
type AppContextValue = { state: UiState; storage:boolean; actor: Actor; refresh: () => Promise<void>; run: (body: Record<string,unknown>, message?:string) => Promise<unknown>; };
export const AppContext = createContext<AppContextValue | null>(null);
export function useApp() { const ctx = useContext(AppContext); if (!ctx) throw new Error("Application context missing"); return ctx; }
export function PageHeader({ title, description, children }: { title:string; description:string; children?:ReactNode }) { return <div className="page-heading"><div><h1>{title}</h1><p className="subtitle">{description}</p></div><div className="inline-actions">{children}</div></div>; }
export function Panel({ title, description, action, children, className="" }: { title?:string; description?:string; action?:ReactNode; children:ReactNode; className?:string }) { return <section className={`panel ${className}`}>{title && <div className="panel-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>}{children}</section>; }
export function Money({ value }: {value:number}) { return <span className={value<0 ? "tabular negative" : "tabular"}>{formatMoney(value)}</span>; }
export function Status({ value }: {value:string}) { const label = value.replaceAll("_"," ").toLowerCase(); const type = ["VOID","OVERPAID","ERROR","NOT_CLASSIFIED"].includes(value) ? "bad" : ["OPEN","PART_PAID","IN_EXPORT_BATCH","PREVIEW"].includes(value) ? "warn" : ["SETTLED","CONFIRMED","CONFIRMED_BY_CA","APPROVED","ACTIVE","CLASSIFIED"].includes(value) ? "good" : ""; return <span className={`tag ${type}`} style={{textTransform:"capitalize"}}>{label}</span>; }
export function Metric({ label,value,note,href }: {label:string;value:number;note?:ReactNode;href?:string}) { const content=<><div className="metric-label">{label}</div><div className="metric-value"><Money value={value}/></div><div className="metric-note">{note || "\u00a0"}</div></>; return href ? <a className="metric" href={href}>{content}</a> : <div className="metric">{content}</div>; }
export function Blank({ title="No records found", description="Try another filter or add your first record." }: {title?:string;description?:string}) { return <Empty><EmptyHeader><EmptyTitle>{title}</EmptyTitle><EmptyDescription>{description}</EmptyDescription></EmptyHeader></Empty>; }
export type Option = { value:string|number; label:string };
export function SelectInput({ value,onChange,options,label,id,placeholder="Select...",className="",disabled=false }: {value:string|number;onChange:(value:string)=>void;options:Option[];label?:string;id?:string;placeholder?:string;className?:string;disabled?:boolean}) {
  const control=<Select value={String(value || "__blank")} onValueChange={v=>onChange(v==="__blank"?"":v)} disabled={disabled}><SelectTrigger id={id} aria-label={label || placeholder} className={className}><SelectValue placeholder={placeholder}/></SelectTrigger><SelectContent position="popper"><SelectGroup>{!options.some(o=>String(o.value)==="__blank"||o.label===placeholder) && <SelectItem value="__blank">{placeholder}</SelectItem>}{options.map(o=><SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>)}</SelectGroup></SelectContent></Select>;
  return label ? <Field><FieldLabel htmlFor={id}>{label}</FieldLabel>{control}</Field> : control;
}
export function TextField({label,name,value,onChange,type="text",required=false,placeholder,help,disabled=false}: {label:string;name:string;value?:string|number;onChange?:(value:string)=>void;type?:string;required?:boolean;placeholder?:string;help?:string;disabled?:boolean}) { return <Field><FieldLabel htmlFor={name}>{label}{required?" *":""}</FieldLabel><Input id={name} name={name} type={type} value={value} onChange={onChange ? e=>onChange(e.target.value) : undefined} required={required} placeholder={placeholder} disabled={disabled}/>{help && <p className="form-note">{help}</p>}</Field>; }
export function TextAreaField({label,name,value,onChange,required=false}: {label:string;name:string;value?:string;onChange?:(value:string)=>void;required?:boolean}) { return <Field><FieldLabel htmlFor={name}>{label}{required?" *":""}</FieldLabel><Textarea id={name} name={name} value={value} onChange={onChange ? e=>onChange(e.target.value) : undefined} required={required}/></Field>; }
export function FormModal({ open,onClose,title,description,children }: {open:boolean;onClose:()=>void;title:string;description:string;children:ReactNode}) { return <Dialog open={open} onOpenChange={v=>!v&&onClose()}><DialogContent className="sm:max-w-[650px]"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>{children}</DialogContent></Dialog>; }
export function FormSubmit({ pending,disabled=false,onCancel,label="Save record" }: {pending:boolean;disabled?:boolean;onCancel:()=>void;label?:string}) { return <div className="form-actions"><Button variant="outline" type="button" onClick={onCancel}>Cancel</Button><Button type="submit" disabled={pending||disabled}>{pending&&<LoaderCircle data-icon="inline-start" className="animate-spin"/>}{pending?"Saving...":label}</Button></div>; }
export function FormError({error}:{error:string}) { return error ? <Alert variant="destructive" className="mt-4"><AlertDescription>{error}</AlertDescription></Alert> : null; }
export function ReasonModal({ open,onClose,title,description,onConfirm,label="Confirm" }: {open:boolean;onClose:()=>void;title:string;description:string;onConfirm:(reason:string)=>Promise<void>;label?:string}) { const [reason,setReason]=useState("");const [pending,setPending]=useState(false);const [error,setError]=useState("");return <FormModal open={open} onClose={onClose} title={title} description={description}><form onSubmit={async e=>{e.preventDefault();setPending(true);setError("");try{await onConfirm(reason);setReason("");onClose();}catch(e){setError(e instanceof Error?e.message:"Unable to complete action");}finally{setPending(false)}}}><FieldGroup><TextAreaField name="reason" label="Reason" value={reason} onChange={setReason} required/></FieldGroup><FormError error={error}/><FormSubmit pending={pending} onCancel={onClose} label={label}/></form></FormModal>; }
export function AddButton({children="Add record",onClick}: {children?:ReactNode;onClick:()=>void}) { return <Button onClick={onClick}><Plus data-icon="inline-start"/>{children}</Button>; }
export async function fetchJson(url:string,options?:RequestInit) { const response=await fetch(url,options); const data=await response.json();if(!response.ok)throw new Error(data.error||"The request could not be completed.");return data; }
export function notifyError(error:unknown) { toast.error(error instanceof Error?error.message:"Unable to complete request."); }
