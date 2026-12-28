import type { Metadata, Viewport } from "next";
import { DownloadOptions } from "./DownloadOptions";
import "@/components/marketing/marketing.css";
export const metadata: Metadata={title:"Descarregar a app | ContaCerta",description:"Instale o ContaCerta no telemóvel: app para Android ou atalho no ecrã principal do iPhone.",alternates:{canonical:"https://contacertamz.site/descarregar"},openGraph:{title:"Descarregar | ContaCerta",description:"Leve o seu negócio no bolso.",url:"https://contacertamz.site/descarregar",images:[{url:"https://contacertamz.site/marketing/ios-home-1200.webp"}]}};
export const viewport: Viewport={width:"device-width",initialScale:1,themeColor:"#ffffff"};
export default function DownloadPage(){return <DownloadOptions/>;}
