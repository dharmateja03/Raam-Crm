import Link from "next/link";
import { redirect,notFound } from "next/navigation";
import { getActor,isDemo } from "@/lib/auth";
import { storageConfigured } from "@/lib/storage";
import { loadState,getQuality } from "@/services/ledger";
import { AppShell } from "@/components/app-shell";
export const dynamic="force-dynamic";
export default async function Workspace({params,searchParams}: {params:Promise<{path?:string[]}>;searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const {path=[]}=await params;const query=await searchParams;const actor=await getActor();if(!actor)redirect("/login");
 const screen=path[0]||"overview";
 if(!["overview","ledger","sites","vendors","obligations","imports","exports","accounts","settings","quality","audit","entry"].includes(screen)||path.length>2||(path.length===2&&(!["sites","vendors"].includes(screen)||!/^\d+$/.test(path[1]))))notFound();
 if(actor.role!=="accountant"&&["imports","exports","settings","quality","entry"].includes(screen))return <div className="p-10"><h1>Read-only access</h1><p>This screen is available to the accountant.</p><Link className="text-link" href="/">Return to overview</Link></div>;
 const state=await loadState();if(actor.role!=="accountant"){state.imports=[];state.batches=[];}
 if(path[1]&&((screen==="sites"&&!state.sites.some(s=>s.id===Number(path[1])))||(screen==="vendors"&&!state.parties.some(p=>p.id===Number(path[1])))))notFound();
 return <AppShell key={`${path.join("/")}:${JSON.stringify(query)}`} initial={{...state,quality:getQuality(state)}} actor={actor} path={path} demo={isDemo()} storage={storageConfigured()}/>;
}
