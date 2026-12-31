# ContaCerta – PostHog
## Recolha opcional, por consentimento
- A aplicação mostra uma escolha não bloqueante, sem pré-selecção. Recusa não impede uso. O código de verificação OTP não mostra pedido de consentimento.
- Páginas públicas: página inicial, login, registo e verificação de email (apenas rota fixa, sem query). Visitas apenas de navegadores que escolherem permitir. Identificador aleatório pseudonimizado, sessão UUIDv7 (30 minutos de inactividade, máximo 24h). Não há SDK no navegador, replay, autocapture, GeoIP, URL completa, referrer, nome, email, telefone ou valores financeiros. Métricas de duração, atribuição e rejeição não são equivalentes a uma instalação de SDK completa.
- Eventos autenticados: onboarding_opened, business_created, dashboard_opened, product_created, sale_completed. Consentimento separado por conta e por navegador; não reutilizamos escolha de outra conta. Eventos de negócio só depois de sucesso. IDs HMAC por utilizador e negócio; venda deduplicada por ID persistido e actor original. Não associamos o visitante anónimo à conta.
- Retirada na Política de Privacidade interrompe novas recolhas. Preferência dura até 180 dias; pedidos de eliminação de dados anteriores pelo contacto da política. Rever retenção e condições de tratamento com o responsável.
## Variáveis (servidor, não em código)
POSTHOG_ENABLED=false por defeito; POSTHOG_PROJECT_TOKEN=token phc_; POSTHOG_HOST=https://eu.i.posthog.com; POSTHOG_HASH_SECRET=segredo aleatório estável, pelo menos 32 caracteres.
## Métricas
Visitas do PostHog representam apenas consentidos. Separar métricas de anúncios Meta e registos reais Supabase; não atribuir automaticamente todos os novos utilizadores ao anúncio. Funis de etapas públicas (páginas fixas) e produto (contas consentidas) separados. Sem importar histórico.
## Verificação
Testes unitários de consentimento por conta, allowlist, rotação de sessão, payload limitado, ausência de rede com configuração desligada e falha aberta; regressão ePay antes do deploy. Para verificação manual, usar conta/dados sintéticos num lab; uma confirmação sintética e identificada de ingestão no PostHog não representa um visitante real.