"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { LockKeyhole, LoaderCircle } from "lucide-react";

export function LoginForm({ demo }: { demo: boolean }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setPending(true);
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: data.get("email"), password: data.get("password") }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      router.push("/"); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to sign in. Try again."); }
    finally { setPending(false); }
  }
  return <div className="login-page">
    <aside className="login-story">
      <div className="brand"><div className="brand-mark">r</div><div className="brand-name">RAAM <span>Ledger</span></div></div>
      <div className="login-story-main"><div className="eyebrow">A clearer view of your business</div><h1>Every entry.<br/>One clear picture.</h1><p>Keep site costs, vendor balances and company cash together. Record it once. Know where you stand.</p>
        <div className="login-ledger"><div className="eyebrow" style={{marginBottom:10}}>Your working ledger</div><div className="login-ledger-row"><span>Site payments</span><span>Recorded once</span></div><div className="login-ledger-row"><span>Vendor balances</span><span>Always traceable</span></div><div className="login-ledger-row"><span>CA handover</span><span>Ready in Excel</span></div></div>
      </div><footer>Simple records. Clear decisions.</footer>
    </aside>
    <main className="login-form-area"><div className="login-form"><div className="eyebrow" style={{marginBottom:14}}>RAAM Ledger</div><h2>Welcome back</h2><p>Sign in to your workspace.</p>
      <form onSubmit={submit}><FieldGroup>
        <Field><FieldLabel htmlFor="email">Email address</FieldLabel><Input id="email" name="email" type="email" placeholder="you@company.com" autoComplete="username" required /></Field>
        <Field><FieldLabel htmlFor="password">Password</FieldLabel><Input id="password" name="password" type="password" autoComplete="current-password" placeholder="Enter your password" required /></Field>
        {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        <Button type="submit" disabled={pending} className="w-full">{pending ? <LoaderCircle className="animate-spin" data-icon="inline-start"/> : <LockKeyhole data-icon="inline-start"/>}{pending ? "Signing in..." : "Sign in"}</Button>
      </FieldGroup></form>
      {demo && <div className="demo-credentials"><strong>Explore with demo accounts</strong><br/>Accountant: accountant@demo.local<br/>Read-only director: md@demo.local<br/>Password for both: <strong>DemoLedger123!</strong></div>}
    </div></main>{demo && <div className="login-demo-banner">Synthetic demo data, not RAAM&apos;s records</div>}
  </div>;
}
