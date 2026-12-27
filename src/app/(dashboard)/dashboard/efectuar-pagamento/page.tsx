import { redirect } from "next/navigation";

/**
 * O checkout normal passou a abrir directamente o pagamento alojado da ePay
 * a partir da página de planos. Mantemos esta rota apenas como redirecção
 * para não deixar links antigos (incluindo regressos de erro da PaySuite)
 * em páginas inexistentes.
 */
export default function EfectuarPagamentoPage({
  searchParams,
}: {
  searchParams: { erro?: string };
}) {
  const query = searchParams.erro
    ? `?erro=${encodeURIComponent(searchParams.erro)}`
    : "";
  redirect(`/dashboard/planos${query}`);
}
