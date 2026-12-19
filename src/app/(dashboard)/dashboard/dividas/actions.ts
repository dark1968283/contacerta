"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { DebtPaymentReceipt } from "@/lib/debt-messages";

export type DebtPaymentActionState = {
  error: string | null;
  success: boolean;
  /** Dados do pagamento acabado de registar (para o comprovativo). */
  receipt?: DebtPaymentReceipt;
};

export async function registerDebtPayment(
  debtId: string,
  _previousState: DebtPaymentActionState,
  formData: FormData
): Promise<DebtPaymentActionState> {
  const rawAmount = String(formData.get("amount") ?? "")
    .trim()
    .replace(",", ".");

  const amount = Number(rawAmount);
  const paymentMethod = String(formData.get("payment_method") ?? "");

  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      error: "Indique um valor maior que zero.",
      success: false,
    };
  }

  if (
    !["dinheiro", "mpesa", "emola", "transferencia", "outro"].includes(
      paymentMethod
    )
  ) {
    return {
      error: "Selecione o método de pagamento.",
      success: false,
    };
  }

  const supabase = createClient();

  const { data: updatedDebt, error } = await supabase.rpc("register_debt_payment", {
    p_debt_id: debtId,
    p_amount: amount,
    p_payment_method: paymentMethod as
      | "dinheiro"
      | "mpesa"
      | "emola"
      | "transferencia"
      | "outro",
  });

  if (error) {
    // Registar detalhes técnicos apenas no servidor para diagnóstico.
    console.error("[registerDebtPayment] Falha na RPC:", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });

    const message = error.message.toLowerCase();

    if (
      message.includes("assinatura deste negócio expirou") ||
      message.includes("não possui uma assinatura ativa")
    ) {
      return {
        error:
          "A subscrição deste negócio não está activa. Renove o plano para continuar a registar pagamentos.",
        success: false,
      };
    }

    if (
      message.includes("superior ao saldo") ||
      message.includes("não pode ser superior ao saldo")
    ) {
      return {
        error: "O valor não pode ser superior ao saldo em aberto.",
        success: false,
      };
    }

    if (message.includes("já foi paga")) {
      return {
        error: "Esta dívida já foi paga.",
        success: false,
      };
    }

    if (message.includes("dívida não encontrada")) {
      return {
        error: "Não foi possível encontrar esta dívida.",
        success: false,
      };
    }

    if (message.includes("sem permissão")) {
      return {
        error: "Não tem permissão para registar pagamentos nesta dívida.",
        success: false,
      };
    }

    return {
      error:
        "Não foi possível registar o pagamento. Consulte o terminal do servidor para identificar a causa.",
      success: false,
    };
  }

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/dividas");
  revalidatePath(`/dashboard/dividas/${debtId}`);
  revalidatePath("/dashboard/clientes");

  // Sem a dívida actualizada não sabemos o saldo: não oferecemos comprovativo.
  if (!updatedDebt) return { error: null, success: true };

  const remaining = Math.max(
    0,
    Math.round((Number(updatedDebt.total_amount) - Number(updatedDebt.amount_paid)) * 100) / 100,
  );

  return {
    error: null,
    success: true,
    receipt: {
      amount,
      method: paymentMethod,
      remaining,
      paidAt: new Date().toISOString(),
    },
  };
}
