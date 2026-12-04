import { redirect } from "next/navigation";
import { getActor, isDemo } from "@/lib/auth";
import { LoginForm } from "@/components/login-form";
export const dynamic = "force-dynamic";
export default async function LoginPage() { if (await getActor()) redirect("/"); return <LoginForm demo={isDemo()} />; }
