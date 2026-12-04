import { formatMoney } from "./money";
export function entityLabel(value:string):string {
 return ({txn:"Transaction",obligation:"Bill / agreement",site:"Site",party:"Party",account:"Account",costHead:"Cost head",cost_head:"Cost head",ca_batch:"CA export",import_run:"Import",user:"User",demo_seed:"Demo data"} as Record<string,string>)[value]||value.replaceAll("_"," ");
}
export function fieldLabel(value:string):string {
 return ({grossPaise:"Gross amount",tdsPaise:"TDS",netPaise:"Net cash",amountPaise:"Amount",openingBalancePaise:"Opening balance",txnDate:"Date",siteId:"Site",partyId:"Party",accountId:"Account",toAccountId:"To account",costHeadId:"Cost head",costNature:"Payment category",receiptType:"Receipt type",obligationId:"Bill or agreement",booksStatus:"Books status",voucherNo:"Voucher number",instrumentRef:"UTR / reference",voidReason:"Void reason",description:"Description",remarks:"Remarks"} as Record<string,string>)[value]||value.replace(/([A-Z])/g," $1").replace(/^./,s=>s.toUpperCase());
}
export function auditValue(value:string|null,field:string|null):string {
 if(value===null||value==="")return "Empty";
 if(field?.endsWith("Paise")&&/^-?\d+$/.test(value)&&Number.isSafeInteger(Number(value)))return formatMoney(Number(value));
 return value;
}
