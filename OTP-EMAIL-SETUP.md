# ContaCerta — confirmação e recuperação por código

Implementação local: o campo aceita oito dígitos, colagem e autocomplete="one-time-code" quando suportado pelo navegador. A verificação inicia automaticamente ao oitavo dígito, uma vez por tentativa; feedback de erro/sucesso por CSS, sem botão. Não lê a caixa de email. O servidor valida exclusivamente com Supabase Auth verifyOtp; recuperação type recovery, confirmação type email. O fornecedor aplica validade, unicidade e rate limits. O link existente continua a funcionar.

## Antes de publicar
- Confirmado em 30/12/2026: OTP de 8 dígitos, validade de 3600 segundos, confirmação de email e SMTP Resend activos. Não alterar outros limites nem usar credenciais no frontend.
- Em Authentication > Emails (Email Templates): preservar os templates existentes, branding, links e assuntos. Acrescentar aos dois modelos Confirm signup e Reset password este bloco (em HTML):

<p>Também pode inserir o código de verificação abaixo no ContaCerta:</p>
<p style="font-family:monospace;font-size:30px;letter-spacing:6px;font-weight:bold">{{ .Token }}</p>
<p>Não partilhe este código. Se preferir, use o link já presente neste email.</p>

- Templates de confirmação e recuperação de produção actualizados e verificados em 30/12/2026, com cópia dos originais e ambos os links preservados. Falta testar a entrega e o fluxo numa conta isolada autorizada. Se o email só contiver o link antigo, o utilizador continua a poder seguir esse link.
- Testar OTP válido, incorreto, expirado, já utilizado, reenvio e recuperação de conta. Confirmar que o fluxo de convite é mantido e que a palavra-passe só é alterada numa sessão autorizada. Não registar códigos, emails ou chaves nos logs.
- Prévia só visual: /revisao/otp na cópia de revisão, código fictício 48261739, excluída da candidata de produção. Nunca publicar a demonstração.

Fonte: https://supabase.com/docs/guides/auth/auth-email-templates e https://supabase.com/docs/reference/javascript/auth-verifyotp.
