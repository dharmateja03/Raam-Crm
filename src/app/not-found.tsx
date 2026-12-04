import Link from "next/link";
export default function NotFound(){return <main className="p-10"><h1>Record not found</h1><p className="muted mb-5">This screen or record does not exist.</p><Link href="/" className="text-link">Return to overview</Link></main>}
