import { chromium,expect, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import { mkdir,writeFile } from "node:fs/promises";
import path from "node:path";

async function main(){
const base=process.env.E2E_BASE_URL||"http://127.0.0.1:3000";
const out=path.resolve(process.cwd(),process.env.SCREENSHOT_DIR||"docs/screenshots");
const shots:{file:string;screen:string;state:string;url:string}[]=[];
const browser=await chromium.launch();
const context=await browser.newContext({baseURL:base,viewport:{width:1440,height:1000},reducedMotion:"reduce"});
const page=await context.newPage();
page.setDefaultTimeout(15000);
await mkdir(out,{recursive:true});
async function capture(file:string,screen:string,state:string,fullPage=false){
 await page.evaluate(()=>document.fonts.ready);
 await page.screenshot({path:path.join(out,`${file}.png`),fullPage,animations:"disabled"});
 shots.push({file:`${file}.png`,screen,state,url:new URL(page.url()).pathname+new URL(page.url()).search});
 await writeFile(path.join(out,"manifest.json"),JSON.stringify(shots,null,2));
 console.log(`Captured ${file}`);
}
async function go(url:string,heading:string){await page.goto(url);await expect(page.getByRole("heading",{name:heading,exact:true,includeHidden:true})).toBeVisible();}
async function close(){await page.keyboard.press("Escape");await expect(page.locator('[role="dialog"][data-state="open"]')).toHaveCount(0);}
async function dropdown(locator:ReturnType<Page["getByRole"]>,file:string,screen:string){await locator.click();await expect(page.getByRole("listbox")).toBeVisible();await capture(file,screen,"Dropdown open");await page.keyboard.press("Escape");await expect(page.getByRole("listbox")).toHaveCount(0);}
try {
 await go("/login","Welcome back");await capture("01-sign-in","Sign in","Default");
 await page.getByLabel("Email address").fill("accountant@demo.local");await page.getByLabel("Password",{exact:true}).fill("DemoLedger123!");await page.getByRole("button",{name:"Sign in",exact:true}).click();await expect(page.getByRole("heading",{name:"Overview",exact:true})).toBeVisible();
 await capture("02-overview","Overview","Closed / default");await capture("02-overview-full-page","Overview","Full page",true);
 await dropdown(page.getByRole("combobox",{name:"All sites",exact:true}),"02-overview-site-dropdown-open","Overview");
 await page.getByRole("button",{name:"Account menu",exact:true}).click();await expect(page.getByRole("menu")).toBeVisible();await capture("02-overview-account-menu-open","Overview","Account menu open");await page.keyboard.press("Escape");
 await page.getByRole("button",{name:"Show table",exact:true}).click();await page.getByRole("heading",{name:"Monthly site payments",exact:true}).evaluate(el=>el.scrollIntoView({block:"start"}));await capture("02-overview-monthly-table","Overview","Chart data table");
 await go("/ledger","Ledger");await capture("03-ledger","Ledger","Closed / default");await dropdown(page.getByRole("combobox",{name:"All types",exact:true}),"03-ledger-type-dropdown-open","Ledger");
 const dataResponse=await page.request.get("/api/state");const state=await dataResponse.json();
 const demoSite=state.sites.find((s:{code:string})=>s.code==="DEMO-A");const vendor=state.parties.find((p:{name:string})=>p.name==="Aster Masonry");
 const txn=state.txns.find((t:{status:string;batchId:number|null})=>t.status==="ACTIVE"&&!t.batchId);
 await go(`/ledger?txn=${txn.id}`,"Ledger");await expect(page.getByRole("dialog")).toBeVisible();await capture("03-ledger-detail-open","Ledger","Transaction side panel open");await close();await capture("03-ledger-detail-closed","Ledger","Transaction side panel closed");
 await page.getByRole("button",{name:"Add entry",exact:true}).click();await expect(page.getByRole("dialog",{name:"Record an entry",exact:true})).toBeVisible();await capture("04-payment-entry-open","Entry form","Payment dialog open");await page.getByRole("dialog",{name:"Record an entry",exact:true}).evaluate(el=>{el.scrollTop=el.scrollHeight;});await capture("04-payment-entry-bottom","Entry form","Payment dialog: description and save controls");await page.getByRole("dialog",{name:"Record an entry",exact:true}).evaluate(el=>{el.scrollTop=0;});await dropdown(page.locator("#entrySite"),"04-entry-site-dropdown-open","Entry form");
 await page.getByRole("button",{name:"Create a party",exact:true}).click();await expect(page.getByRole("dialog",{name:"Create a party",exact:true})).toBeVisible();await capture("04-entry-new-party-open","Entry form","Nested create-party dialog open");await page.getByRole("dialog",{name:"Create a party",exact:true}).getByRole("button",{name:"Cancel",exact:true}).click();
 await page.getByRole("radio",{name:"Receipt",exact:true}).or(page.getByRole("button",{name:"Receipt",exact:true})).click();await capture("04-receipt-entry-open","Entry form","Receipt mode");await page.getByRole("dialog",{name:"Record an entry",exact:true}).evaluate(el=>{el.scrollTop=el.scrollHeight;});await capture("04-receipt-entry-bottom","Entry form","Receipt dialog: description and save controls");await page.getByRole("dialog",{name:"Record an entry",exact:true}).evaluate(el=>{el.scrollTop=0;});
 await page.getByRole("radio",{name:"Transfer",exact:true}).or(page.getByRole("button",{name:"Transfer",exact:true})).click();await capture("04-transfer-entry-open","Entry form","Transfer mode");await close();await capture("04-entry-closed","Entry form","Entry dialog closed");
 await go("/sites","Sites");await capture("05-sites","Sites","List");await go(`/sites/${demoSite.id}`,demoSite.name);await capture("05-site-cost","Site cost","Default");
 const exposureRow=page.getByRole("row").filter({hasText:"Civil and masonry work"});await exposureRow.getByRole("button").click();await expect(page.getByRole("dialog")).toBeVisible();await capture("05-site-exposure-open","Site cost","Exposure breakdown open");await close();await capture("05-site-exposure-closed","Site cost","Exposure breakdown closed");
 await go("/vendors","Vendors");await capture("06-vendors","Vendors","List");await dropdown(page.getByRole("combobox",{name:"All sites",exact:true}),"06-vendors-site-dropdown-open","Vendors");await go(`/vendors/${vendor.id}`,vendor.name);await capture("06-vendor-statement","Vendor statement","Obligations and linked payments",true);
 await go("/obligations","Bills & agreements");await capture("07-bills-agreements","Bills and agreements","Closed / default");await page.getByRole("button",{name:"Add bill or agreement",exact:true}).click();await capture("07-bill-editor-open","Bills and agreements","Add dialog open");await dropdown(page.locator("#billKind"),"07-bill-kind-dropdown-open","Bills and agreements");await close();
 await page.getByRole("button",{name:"Link",exact:true}).first().click();await capture("07-bill-link-dialog-open","Bills and agreements","Link payments dialog open");await close();await page.getByRole("button",{name:"Void",exact:true}).first().click();await capture("07-bill-void-dialog-open","Bills and agreements","Void reason dialog open");await close();
 await go("/imports","Excel imports");await capture("08-imports","Excel imports","Closed / default");
 const template=await page.request.get("/api/files?type=template");const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await template.body() as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
 const sheet=workbook.getWorksheet("Payments")!;const account=state.accounts.find((a:{reraRole:string;type:string})=>a.reraRole==="NONE"&&a.type==="BANK_CURRENT");const head=state.costHeads.find((h:{code:string})=>h.code==="CIVIL");
 sheet.getRow(2).values=[new Date("2026-11-20T00:00:00Z"),demoSite.code,account.name,vendor.name,"SITE_COST",head.code,25000,250,"","ONLINE","DEMO-UTR-101","DEMO-V-101","Synthetic masonry part payment","",""];
 sheet.getRow(3).values=[new Date("2026-11-21T00:00:00Z"),demoSite.code,account.name,"Aster Masonri","SITE_COST",head.code,12000,0,"","ONLINE","","DEMO-V-102","Synthetic vendor spelling to review","",""];
 sheet.getRow(4).values=[new Date("2026-11-22T00:00:00Z"),"UNKNOWN",account.name,vendor.name,"SITE_COST",head.code,8000,0,"","ONLINE","","DEMO-V-103","Synthetic row with unknown site","",""];
 const bytes=Buffer.from(await workbook.xlsx.writeBuffer());await writeFile(path.resolve(out,"../sample-import.xlsx"),bytes);
 await page.getByLabel("Excel workbook").setInputFiles({name:"Synthetic-review-example.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:bytes});await page.getByRole("button",{name:"Preview workbook",exact:true}).click();await expect(page.getByTestId("import-preview")).toBeVisible();await page.locator('[data-sonner-toast] button[data-close-button]').click().catch(()=>{});await capture("08-import-preview","Excel imports","Preview with ready, decision and error rows",true);await dropdown(page.locator("#preview-filter"),"08-import-filter-dropdown-open","Excel imports");
 const resolve=page.getByRole("button",{name:/Resolve|Choose party|Match party|Review party/i});if(await resolve.count()){await resolve.first().click();await capture("08-import-party-decision-open","Excel imports","Party decision dialog open");await close();}
 const discard=page.getByRole("button",{name:"Discard preview",exact:true});if(await discard.count())await discard.click();
 await go("/exports","CA exports");await capture("09-ca-exports","CA exports","Closed / default");await page.getByRole("button",{name:"Create export batch",exact:true}).click();await capture("09-ca-export-create-open","CA exports","Create batch dialog and totals preview");await dropdown(page.locator("#export-site"),"09-ca-export-site-dropdown-open","CA exports");await close();
 await page.getByRole("button",{name:"CA-2026-001",exact:true}).click();await capture("09-ca-export-details-open","CA exports","Frozen batch checksum details");await close();
 const confirm=page.getByRole("button",{name:"Confirm",exact:true});if(state.batches.some((b:{status:string})=>b.status==="OPEN")){await expect(confirm.first()).toBeVisible();await confirm.first().click();await capture("09-ca-export-confirm-open","CA exports","CA confirmation dialog open");await close();}
 const batchVoid=page.getByRole("button",{name:"Void",exact:true});if(state.batches.some((b:{status:string})=>b.status==="OPEN")){await expect(batchVoid.first()).toBeVisible();await batchVoid.first().click();await capture("09-ca-export-void-open","CA exports","Void open batch dialog");await close();}
 await go("/accounts","Accounts");await capture("10-accounts","Accounts","Closed / default",true);await page.getByRole("button",{name:account.name,exact:true}).click();await capture("10-account-balance-open","Accounts","Opening balance and movements breakdown");await close();
 await go("/quality","Data quality");await capture("11-data-quality","Data quality","Closed / default");await dropdown(page.getByRole("combobox").first(),"11-data-quality-filter-open","Data quality");
 for(const tab of [{value:"sites",name:"Sites",add:"Add site",title:"Add site"},{value:"parties",name:"Parties",add:"Add party",title:"Add party"},{value:"costHeads",name:"Cost heads",add:"Add cost head",title:"Add cost head"},{value:"accounts",name:"Accounts",add:"Add account",title:"Add account"},{value:"users",name:"Users"}]){
  await go(`/settings?tab=${tab.value}`,"Settings");await expect(page.getByRole("tab",{name:tab.name,exact:true})).toHaveAttribute("data-state","active");await capture(`12-settings-${tab.value}`,`Settings: ${tab.name}`,"Closed / default");
  if(tab.add){await page.getByRole("button",{name:tab.add,exact:true}).click();await capture(`12-settings-${tab.value}-dialog-open`,`Settings: ${tab.name}`,"Add dialog open");if(tab.value==="sites")await dropdown(page.locator("#siteType"),"12-settings-site-type-dropdown-open","Settings: Sites");await close();}
  if(tab.value==="parties"){await page.getByRole("button",{name:"Merge parties",exact:true}).click();await capture("12-settings-party-merge-open","Settings: Parties","Merge confirmation open");await dropdown(page.locator("#mergeSource"),"12-settings-party-merge-dropdown-open","Settings: Parties");await close();}
 }
 await go("/audit","Audit history");await capture("13-audit-history","Audit history","Closed / default");await dropdown(page.getByRole("combobox",{name:"All record types",exact:true}),"13-audit-record-filter-open","Audit history");
 await page.setViewportSize({width:390,height:844});await go("/","Overview");await capture("14-mobile-overview","Mobile overview","Default",true);await page.getByRole("button",{name:"Open navigation",exact:true}).click();await capture("14-mobile-navigation-open","Mobile navigation","Navigation drawer open");await close();await go("/ledger","Ledger");await capture("14-mobile-ledger","Mobile ledger","Responsive cards");
 await go(`/ledger?txn=${txn.id}`,"Ledger");await capture("14-mobile-entry-details-open","Mobile ledger","Transaction panel open");await close();
 await context.close();
 const md=await browser.newContext({baseURL:base,viewport:{width:390,height:844},reducedMotion:"reduce"});const mdPage=await md.newPage();await mdPage.goto("/login");await mdPage.getByLabel("Email address").fill("md@demo.local");await mdPage.getByLabel("Password",{exact:true}).fill("DemoLedger123!");await mdPage.getByRole("button",{name:"Sign in",exact:true}).click();await expect(mdPage.getByRole("heading",{name:"Overview",exact:true})).toBeVisible();await mdPage.screenshot({path:path.join(out,"14-mobile-director-overview.png"),fullPage:true,animations:"disabled"});shots.push({file:"14-mobile-director-overview.png",screen:"Mobile director",state:"Read-only role",url:"/"});await md.close();
 await writeFile(path.join(out,"manifest.json"),JSON.stringify(shots,null,2));
 const esc=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll('"',"&quot;");
 const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Phase 1 screenshot gallery</title><style>body{font:15px/1.6 Arial,sans-serif;margin:0;background:#fafbf9;color:#252d28}header{padding:38px 5%;background:white;border-bottom:1px solid #e2e6df}h1{font-size:28px;font-weight:500;margin:0 0 10px}header p{color:#70776f;margin:0}main{padding:30px 5%;display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:24px}article{background:white;border:1px solid #e2e6df;border-radius:6px;overflow:hidden}img{display:block;width:100%;height:290px;object-fit:contain;object-position:top;background:#f1f3ef}section{padding:16px 20px}h2{font-size:16px;margin:0}p{margin:5px 0;color:#70776f}a{color:#285640}small{color:#70776f}</style><header><h1>RAAM Ledger: Phase 1 screenshots</h1><p>${shots.length} full-resolution captures from the working application and PostgreSQL database.</p><p>Synthetic demonstration data. Select any image to inspect the original capture.</p></header><main>${shots.map(s=>`<article><a href="${esc(s.file)}" target="_blank"><img loading="lazy" src="${esc(s.file)}" alt="${esc(s.screen+": "+s.state)}"></a><section><h2>${esc(s.screen)}</h2><p>${esc(s.state)}</p><small>${esc(s.url)}</small><br><a href="${esc(s.file)}" target="_blank">Open full-resolution screenshot</a></section></article>`).join("")}</main></html>`;
 await writeFile(path.join(out,"index.html"),html);console.log(`Finished ${shots.length} screenshots. Gallery: ${out}/index.html`);
}catch(error){await page.screenshot({path:path.join(out,"capture-failure.png")});console.log(await page.locator("body").ariaSnapshot());throw error;}finally{await browser.close();}

}
main().catch(error=>{console.error(error);process.exitCode=1;});
