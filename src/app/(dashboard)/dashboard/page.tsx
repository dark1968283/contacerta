import Link from "next/link";
import { FinanceWallet } from "@/components/dashboard/FinanceWallet";
import { Panel } from "@/components/dashboard/Panel";
import { RecentActivity, type ActivityItem } from "@/components/dashboard/RecentActivity";
import { SalesChart, type ChartPoint } from "@/components/dashboard/SalesChart";
import { LightGlass } from "@/components/ui/liquid-glass";
import { AlertTriangle, Clock3, Package } from "lucide-react";
const periods = { hoje:"Hoje", "7-dias":"7 dias", "30-dias":"30 dias", mes:"Este mês" } as const;
type Period=keyof typeof periods;
const amounts=[450,180,120,660,750,340,210,515];
const money=(n:number)=>`${n.toLocaleString("pt-MZ")} MT`;
export default function Demo({searchParams}:{searchParams:{periodo?:string}}){
 const period:Period=Object.prototype.hasOwnProperty.call(periods,searchParams.periodo??"")?searchParams.periodo as Period:"hoje";
 const factor=period==="hoje"?1:period==="7-dias"?3:period==="30-dias"?8:6;
 const points:ChartPoint[]=amounts.map((v,i)=>({key:String(i),label:`${8+i}h`,value:v*factor,valueLabel:money(v*factor)}));
 const activity:ActivityItem[]=Array.from({length:12},(_,i)=>({id:`demo-${i}`,method:i%3===0?"credito":"pago",customerLabel:`Cliente de teste ${i+1}`,timeLabel:`${8+i}:15`,amountLabel:money(amounts[i%amounts.length]??0)}));
 return <div className="-mx-4 -mt-5 -mb-6 bg-dark-bg px-4 pb-16 pt-5 shadow-[0_0_0_100vmax_theme(colors.dark.bg)] [clip-path:inset(-6rem_-100vmax_-8rem_-100vmax)] sm:-mx-6 sm:px-6 [background-image:radial-gradient(ellipse_520px_420px_at_50%_-120px,rgba(34,199,102,0.10),transparent)]"><div className="space-y-6 sm:space-y-8">
 <p className="rounded-xl border border-brandGlow/30 bg-brandGlow/10 p-3 text-sm text-dark-text">Demonstração de desempenho · dados fictícios · sem pagamentos nem vendas reais</p>
 <header className="space-y-4"><div><h1 className="text-xl font-semibold tracking-tight text-dark-text sm:text-[28px]">Boa tarde, Demonstração</h1><p className="mt-0.5 text-sm text-dark-muted">Aqui está o resumo do seu negócio.</p></div><LightGlass material="clear" refraction={10} dispersion={0.3}><nav aria-label="Período" className="inline-flex max-w-full gap-1 rounded-full border border-dark-border bg-white/[0.03] p-1">{Object.entries(periods).map(([id,label])=><Link key={id} href={`/dashboard?periodo=${id}`} className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-all ${id===period?"bg-brand text-onbrand shadow-sm":"text-dark-muted hover:bg-white/5 hover:text-dark-text"}`}>{label}</Link>)}</nav></LightGlass></header>
 <FinanceWallet profit={money(3560*factor)} sales={money(8634*factor)} received={money(7974*factor)} outstanding={money(660)} periodLabel={periods[period]} hasProfitData />
 <div className="-mt-2 flex items-center justify-between gap-3 rounded-2xl border border-dark-border bg-white/[0.02] px-4 py-3"><span className="text-sm text-dark-muted">Despesas · {periods[period]}</span><strong className="text-dark-text">{money(250*factor)}</strong></div>
 <div className="grid gap-4 lg:grid-cols-5"><div className="lg:col-span-3"><SalesChart points={points} max={750*factor} periodLabel={periods[period]} totalLabel={money(8634*factor)} isEmpty={false}/></div><div className="lg:col-span-2"><RecentActivity items={activity} periodLabel={periods[period]}/></div></div>
 <div className="grid gap-4 lg:grid-cols-2"><Panel className="p-5"><h2 className="text-sm font-semibold uppercase tracking-wide text-dark-faint">Precisa de atenção</h2><ul className="divide-y divide-dark-border text-sm text-dark-text"><li className="flex gap-3 py-4"><AlertTriangle className="h-5 w-5 text-danger"/> Dívidas · 660 MT</li><li className="flex gap-3 py-4"><Clock3 className="h-5 w-5 text-warning"/> Stock baixo · 4 produtos</li><li className="flex gap-3 py-4"><Package className="h-5 w-5"/> 2 esgotados</li></ul></Panel><Panel className="p-5"><h2 className="text-sm font-semibold uppercase tracking-wide text-dark-faint">Destaques</h2><ol className="divide-y divide-dark-border text-sm text-dark-text">{["Arroz 5 kg","Óleo alimentar","Açúcar","Sabão","Farinha","Massa"].map((name,i)=><li key={name} className="flex justify-between py-3"><span>{name}</span><span>{12-i} un.</span></li>)}</ol></Panel></div>
 </div></div>;
}
