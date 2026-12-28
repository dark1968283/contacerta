import type { ReactNode } from "react";
import { TopBar } from "@/components/layout/TopBar";
import { MobileNav } from "@/components/layout/MobileNav";
import { Sidebar } from "@/components/layout/Sidebar";
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh"><Sidebar isPlatformAdmin={false} userLabel="Demonstração" businessName="Loja de teste" planName="Profissional"/><div className="md:pl-60"><div className="mx-auto min-h-dvh max-w-app pb-28 md:max-w-2xl md:pb-10 lg:max-w-5xl"><TopBar businessName="Loja de teste" noticeIds={[]}/><main className="px-4 pb-6 pt-5 sm:px-6">{children}</main></div></div><MobileNav userLabel="Demonstração"/></div>;
}
