import { BUSINESS_TIMEZONE } from "./timezone";
import { formatMT } from "./format";

/**
 * Mensagens de WhatsApp para cobrança de dívidas.
 * Fonte única do texto (lembrete e comprovativo) usada pelo ecrã da dívida,
 * pela lista de dívidas e pelas notificações. O número de telefone passa
 * sempre por `whatsappNumber` / `whatsappLink` de `lib/receipt.ts`.
 */

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  dinheiro: "Dinheiro",
  mpesa: "M-Pesa",
  emola: "e-Mola",
  transferencia: "Transferência",
  outro: "Outro",
};

/** Mostra os centavos só quando existem (150 MT, mas 150,50 MT). */
function formatMoney(value: number) {
  if (Number.isInteger(value)) return formatMT(value);
  return `${value.toLocaleString("pt-MZ", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} MT`;
}

export function buildDebtReminderMessage({
  customerName,
  businessName,
  remaining,
}: {
  customerName: string;
  businessName: string;
  remaining: number;
}) {
  return [
    `Olá ${customerName} 👋`,
    "",
    `Este é um lembrete de *${businessName}*: o valor de ${formatMoney(remaining)} continua pendente na sua conta.`,
    "",
    "Quando puder, por favor passe por cá ou diga-nos como prefere pagar.",
    "",
    "Obrigado!",
  ].join("\n");
}

export type DebtPaymentReceipt = {
  /** Valor recebido neste pagamento. */
  amount: number;
  /** dinheiro | mpesa | emola | transferencia | outro */
  method: string;
  /** Saldo que ficou em aberto depois deste pagamento. */
  remaining: number;
  /** Instante do registo (ISO). */
  paidAt: string;
};

export function buildDebtPaymentReceiptText({
  businessName,
  customerName,
  receipt,
}: {
  businessName: string;
  customerName: string;
  receipt: DebtPaymentReceipt;
}) {
  const date = new Date(receipt.paidAt);
  const when = `${date.toLocaleDateString("pt-MZ", { timeZone: BUSINESS_TIMEZONE })} ${date.toLocaleTimeString(
    "pt-MZ",
    { hour: "2-digit", minute: "2-digit", timeZone: BUSINESS_TIMEZONE },
  )}`;

  return [
    `*${businessName}*`,
    `Comprovativo de pagamento · ${when}`,
    "",
    `Cliente: ${customerName}`,
    `Valor recebido: *${formatMoney(receipt.amount)}*`,
    `Método: ${PAYMENT_METHOD_LABELS[receipt.method] ?? receipt.method}`,
    receipt.remaining > 0
      ? `Saldo em aberto: ${formatMoney(receipt.remaining)}`
      : "Dívida liquidada ✅",
    "",
    "Obrigado!",
  ].join("\n");
}
