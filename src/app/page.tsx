import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { HomePresentation } from "@/components/marketing/HomePresentation";
import "@/components/marketing/marketing.css";
export const metadata: Metadata = { title:"ContaCerta — Gestão de vendas, stock e dívidas para pequenos negócios", description:"ContaCerta é uma app simples para pequenos negócios em Moçambique registarem vendas, controlarem o stock, os clientes e as dívidas.", alternates:{canonical:"https://contacertamz.site"}, openGraph:{title:"ContaCerta — O seu negócio. Sob controlo.",description:"Gestão simples de vendas, stock, clientes e dívidas para pequenos negócios em Moçambique.",url:"https://contacertamz.site",images:[{url:"https://contacertamz.site/marketing/hero-1440.webp"}]} };
export const viewport: Viewport={width:"device-width",initialScale:1,themeColor:"#ffffff"};
export default async function HomePage(){const supabase=createClient();const {data:{user}}=await supabase.auth.getUser();if(user)redirect("/dashboard");return <HomePresentation/>;}
