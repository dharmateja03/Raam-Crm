import type { Metadata } from "next";
import { Toaster } from "sonner";
import "./globals.css";
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});

export const metadata: Metadata = { title: "RAAM Ledger", description: "A simple, traceable ledger for site costs, vendor balances and CA handover." };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={cn("font-sans", geist.variable)}><body>{children}<Toaster position="bottom-right" richColors closeButton /></body></html>;
}
