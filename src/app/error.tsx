"use client";
import { Button } from "@/components/ui/button";
export default function ErrorPage({reset}: {reset:()=>void}){return <main className="p-10"><h1>Unable to load the ledger</h1><p className="muted mb-6">Check the database connection and application settings, then try again. Your saved records are preserved.</p><Button onClick={reset}>Try again</Button></main>}
