# ContaCerta: Sentry exclusivamente no servidor (02/01/2027)

Base exacta: 5b6d847909496c72ef07e822200838d4e378aac2 (release de consentimento de reactivacao).
As seccoes de privacidade de email (5C) e diagnostico (5D) coexistem. Sem alteracoes ao SQL, email, CAPTCHA, pagamentos, PWA, dashboard ou PostHog.

## Resultado do ensaio autorizado (02:34 Maputo)
Foram feitas exactamente duas tentativas isoladas, sem clientes, contas, pagamentos ou dados reais: servidor Node HTTP 200, evento RangeError confirmado no projeto ContaCerta em ambiente test; browser TypeError falhou por erro de rede e o ID nao foi encontrado no Sentry. Brave Shields, CORS ou a rede sao hipoteses, nao causas comprovadas. Nao repetir automaticamente. A resposta JSON do servidor confirmou ausencia de identificacao de utilizador, email, IP armazenado, pedido HTTP, breadcrumbs, extra, texto original e replay. Sentry acrescentou geografia aproximada inferida da ligacao, contexto tecnico de trace e tags de ambiente/interface/level. Mesmo com Prevent Storing of IP Addresses activo, a regiao pode ser inferida. Por essa razao o candidato inicia SOMENTE no servidor; o IP do utilizador nao sera encaminhado. O Sentry podera inferir a regiao aproximada da ligacao do servidor, nao do dispositivo do cliente.

## Limites tecnicos
* Apenas runtime Node.js. Nao existe instrumentation-client, SDK de browser inicializado, captura de excecoes do browser, ou configuracao Edge. Middleware auto-instrumentation off. Nao adicionar NEXT_PUBLIC_SENTRY_*.
* Opt-in privado, desligado por defeito. A DSN deve ser HTTPS, Europa (o*.ingest.de.sentry.io) e terminar no ID do projecto ContaCerta 4512680274690128. Sentry nao inicializa se qualquer condicao falhar.
* O SDK Next14 captura erros do servidor via wrappers; nao e uma garantia de que todos os erros tratados de negocio serao observados. Nao instrumentamos dados comerciais nem mudamos tratamentos existentes.
* beforeSend reconstrui apenas campos tecnicos permitidos. O transporte revalida erro no ultimo ponto de rede; descarta sessao, traces, logs, metricas, replay, anexos, perfil, HTTP, cookies, dados financeiros e mensagem original. Fetch sem referrer, cookies, credenciais, headers extra ou forwarding de IP; timeout 5s. Falhas de diagnostico nao devem impedir o funcionamento do ContaCerta.
* Source maps, release automatico, telemetria de build e tracing desactivados. Nenhum SENTRY_AUTH_TOKEN necessario. Sem source maps, a stack pode nao apresentar a linha original.
* Sentry Developer EU confirmado. Trial Business transitorio; sem metodo de pagamento. Prevent Storing of IP Addresses activo e verificado. Nao activar overage/upgrade pago. Nao prometer ausencia de inferencia geografica pelo fornecedor.

## Publicacao em fases (somente com aprovacao)
1. Conferir main e producao: base 5b6d847, migracao de consentimento preservada e envio de reactivacao off. Aplicar exclusivamente o patch server-only; primeiro release OFF, sem DSN nem variavel publica, validar 41 paginas e fluxos auth/PWA. Preservar deploy anterior.
2. Apos aprovacao especifica de activacao, em Vercel apenas Production, criar SENTRY_DSN como Secret privado (DSN publica de ingestao do projeto, nao token administrativo) e SENTRY_SERVER_ENABLED como Config true. Deixar NEXT_PUBLIC_SENTRY_* ausentes, nenhum SENTRY_AUTH_TOKEN. Nao alterar outros env vars. Redeploy e validar saude/login/PWA, sem enviar evento de teste em producao. Observar apenas eventual erro real sanitizado; nao fabricar erro com conta de cliente.
3. Rollback imediato: promover o deployment anterior validado 5b6d847 ou fixar SENTRY_SERVER_ENABLED=false e redeploy. A configuracao privada so afecta Node; manter browser e Edge desligados. Nao reverter SQL/consentimento nem outros releases.

## Browser futuro
A falha da tentativa ficticia nao identifica por si so o bloqueio. Nao contornar proteccoes do Brave/adblock ou publicar um proxy de ingestao aberto. Se houver necessidade futura, pesquisar configuracao de origem e CORS/capacidade do fornecedor e avaliar novo desenho com consentimento, dados minimos, limitacao de taxa, autenticacao e abuso. Exige avaliacao e aprovacao separadas.

## Testes e fontes
Testes tecnicos completamente mockados da serializacao SDK real e do gate servidor: flags off, EU e projecto exacto, Edge off, ausencia de inicializacao no browser, bloqueio de dados pessoais incluindo IP e headers. Nenhum envio externo apos os dois eventos autorizados.
https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/
https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/apis/
https://docs.sentry.io/platforms/javascript/configuration/options/
https://docs.sentry.io/platforms/javascript/data-management/data-collected/
https://sentry.io/pricing/
## Validacao final do candidato Node-only
85/85 testes aprovados, zero falhas. Typecheck e lint OK (avisos img pre-existentes), build 41/41, shared First Load JS 87.4 kB, middleware 87.7 kB. 70 ficheiros JS do browser inspeccionados, zero ocorrencias da DSN sintetica privada, variaveis Sentry, endpoint ingest ou inicializacao/captura cliente. Gate privado encontrado no bundle servidor. Smoke local com flag off e Supabase ficticio: homepage/login/signup/esqueci-senha/politica/manifest/sw 200, dashboard e platform-admin 307 login, nova-senha sem sessao 307; seccoes 5C/5D e nota de geografia do servidor confirmadas no HTML UTF-8; CAPTCHA default-off, zero stderr, porta encerrada. Nenhuma tentativa real adicional.
Vercel: o primeiro build remoto revelou que o SDK cria um tunnel gerido automaticamente em ambiente VERCEL=1. O candidato desactiva explicitamente tunnelRoute:false; nao criar, publicar ou expor um proxy publico. O deployment anterior mantem-se activo durante a validacao.
