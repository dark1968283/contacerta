# Variante de boas-vindas somente (31/12/2026)

O candidato actual restringe o cron, RPC de consulta e claim a welcome. Consentimento opcional apenas para boas-vindas. Não montar o tracker de actividade; não activar os lembretes sem nova autorização e consentimento. Nenhuma mensagem retroactiva. Mantém todos os gates de quota, supressões, idempotência e modo. Integra o PostHog já publicado.

# Emails opcionais de boas-vindas e reactivação (ContaCerta)

**Estado: candidato local, desligado por defeito. Não foi aplicado à base de dados remota, publicado ou enviado nenhum email.** Os modelos OTP existentes e o SMTP de autenticação não são tocados.

## Três mensagens a aprovar

| Quando | Assunto | Acção |
|---|---|---|
| Depois de criar negócio e confirmar conta, apenas se optar pelas dicas no primeiro dia | Bem-vindo ao ContaCerta! | Começar a organizar |
| 7 dias sem uso, apenas com actividade real anterior | Sentimos a tua falta no ContaCerta | Voltar ao ContaCerta |
| 21 dias sem uso, se a mensagem de 7 dias foi aceite pelo provedor e não houve regresso | Vamos organizar o teu negócio? | Abrir o ContaCerta |

O utilizador decide nas Configurações (checkbox desmarcado por defeito). Não se adiciona consentimento ao registo OTP, não se pré-selecciona a opção e não se importa nenhum contacto existente. A conta tem de ter o email confirmado, ser o proprietário/admin de um único negócio com subscrição válida e inequívoca. Evita-se contactar contas de teste, demonstração e sem negócio. Não há valores de vendas, dívidas ou nomes de clientes no email. Trocar de email invalida o consentimento anterior até nova autorização.

Actividade = última visita real a dashboard visível (actualização no máximo a cada 30 minutos), último sign-in e última operação (venda, stock, pagamento de dívida, despesa, edição de produtos/clientes). Qualquer retorno cancela o episódio; uma eventual série futura só começa após nova inactividade. A primeira mensagem não inicia tarde a partir do dia 21; o segundo lembrete não é enviado depois de 35 dias. Uma mensagem por tipo/episódio, no máximo uma a cada 6 dias por proprietário, 5 claims em 24h e 100 por mês Maputo. Não é uma campanha em massa.

## Infraestrutura sem nova subscrição

O cron existente às 08h de Maputo (06 UTC) partilha a avaliação, mantém a autenticação CRON_SECRET e não depende do sucesso do envio de push. O cron não é duplicado e a tabela de preferências tem acesso somente pelas funções autenticadas. O modo dry-run retorna números agregados, não endereços, e não reclama eventos nem chama a Resend.

A Resend publica 100 emails/dia e 3.000/mês no Free; autenticação e marketing via API contam para a mesma capacidade. Antes de cada eventual envio, GET /usage deve demonstrar os limites Free e uso inferior a 75/dia e 2.700/mês; GET /suppressions/{email} é apenas consulta. Falha, saldo desconhecido, 429, suspeita de plano diferente, supressão ou credencial insuficiente impedem o envio. Não se altera a lista de supressões de equipa ou se remove uma exclusão; isso interferiria com OTP.

A API /usage exige uma chave full-access da equipa (a API Resend não oferece chave unicamente leitura nesta documentação). Uma chave restrita ao envio não é suficiente para validar margem e supressões; nesse caso permanece desligado, sem tentar contornar. Se for autorizado depois da revisão, a chave deve ser criada para o fim autorizado e inserida **localmente no painel de segredos server-side da Vercel**, nunca no chat, Git, NEXT_PUBLIC_, ou copiada da ligação SMTP. Confirmar previamente o domínio e o remetente aprovado antes de activar.

O claim atómico e único em Postgres é gravado antes do envio, após nova verificação de elegibilidade; Resend Idempotency-Key usa um identificador estável. Cada tentativa ambígua fica consumida e não volta automaticamente à fila, mesmo depois das 24h de idempotência do provedor. A aceitação pelo provedor não é prova de entrega ao destinatário. As corridas concorrentes têm cap durável e opt-out/visita reavaliados imediatamente antes do pedido; uma visita que ocorra no curto intervalo posterior ao claim e antes da rede não pode ser cancelada atomicamente com um serviço externo.

O link "Deixar de receber" funciona sem login, com confirmação GET sem mutação e POST one-click (List-Unsubscribe e List-Unsubscribe-Post). Não há identificador de utilizador ou email nos links; o token aleatório é de 256 bits, a base guarda apenas SHA-256. Não afecta mensagens transaccionais ou de segurança. O token de uma mensagem antiga pode desactivar a preferência da mesma conta novamente, nunca de outro proprietário.

## Gate para activação (em outra revisão)

1. Aprovar os textos e a política de frequência/consentimento.
2. Rever a migração em BD isolada (fixtures PGlite locais passam; verificar também numa pilha Supabase isolada e advisors antes de qualquer alteração remota).
3. Aplicar migração aprovada e manter RETENTION_EMAIL_MODE=dry-run. Verificar Configurações, opt-in voluntário, actividade e unsubscribe real em contas exclusivamente de teste.
4. Confirmar plano Free actual, remetente autorizado e chave apropriada. Definir RETENTION_EMAIL_FROM e RESEND_API_KEY só no ambiente de produção, sem alterar o SMTP Auth. Validar GET /usage e GET /suppressions, sem imprimir segredos.
5. Testar e rever apenas com QA/sandbox de Resend, sem usar destinatários de produção. Autorizar a mensagem e remetente explicitamente. Aprovar activação em produção com RETENTION_EMAIL_MODE=live e RETENTION_EMAIL_APPROVED=true (gate adicional VERCEL_ENV=production; prévias nunca enviam).
6. Para parar envios mantendo as preferências, mudar para dry-run; o modo off desactiva avaliação. Links de cancelar já enviados continuam a funcionar. Não efectuar novo envio automático de tentativa ambígua.

Referências oficiais:
- https://resend.com/docs/knowledge-base/account-quotas-and-limits
- https://resend.com/changelog/account-usage-api
- https://resend.com/docs/api-reference/suppressions/get-suppression
- https://resend.com/docs/dashboard/emails/email-suppressions
- https://resend.com/docs/dashboard/emails/idempotency-keys
- https://resend.com/docs/dashboard/emails/add-unsubscribe-to-transactional-emails
- https://supabase.com/docs/guides/database/postgres/row-level-security

## Verificação isolada
- npm.cmd run test:retention
- npm.cmd run lint
- npm.cmd run build
- npm.cmd run typecheck
