import { Skeleton } from "@/components/ui/skeleton";
export default function Loading(){return <main className="p-10" aria-busy="true" aria-label="Loading ledger"><p className="mb-5 muted">Loading your ledger...</p><Skeleton className="h-10 w-60 mb-8"/><div className="grid grid-cols-2 gap-5"><Skeleton className="h-35"/><Skeleton className="h-35"/></div><Skeleton className="h-90 mt-8"/></main>}
