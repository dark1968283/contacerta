import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Política de Privacidade | ContaCerta",
  description:
    "Saiba como o ContaCerta trata e protege os dados pessoais e comerciais dos seus utilizadores.",
  alternates: {
    canonical: "https://contacertamz.site/politica-de-privacidade",
  },
};

const sections = [
  {
    title: "1. Quem somos",
    body: (
      <>
        O ContaCerta é uma plataforma de gestão destinada a pequenos negócios,
        com funcionalidades de registo de vendas, produtos, stock, clientes,
        valores a receber e outras ferramentas disponibilizadas na aplicação.
        Nesta política, as expressões “ContaCerta”, “nós” e “nosso” referem-se
        ao serviço ContaCerta.
      </>
    ),
  },
  {
    title: "2. Que dados podem ser tratados",
    body: (
      <>
        <p>
          Dependendo das funcionalidades que utilizas, podemos tratar as
          seguintes categorias de dados:
        </p>
        <ul>
          <li>
            <strong>Dados da conta:</strong> nome, endereço de email e
            identificadores necessários à autenticação e gestão da conta.
          </li>
          <li>
            <strong>Dados comerciais:</strong> produtos, quantidades, preços,
            vendas, custos, clientes, dívidas e pagamentos que registas na
            plataforma.
          </li>
          <li>
            <strong>Dados técnicos:</strong> informações necessárias ao
            funcionamento, diagnóstico, segurança e prevenção de utilização
            indevida do serviço, quando disponibilizadas pelos sistemas
            utilizados.
          </li>
          <li>
            <strong>Comunicações:</strong> informações que nos envias quando
            pedes assistência ou contactas o suporte.
          </li>
        </ul>
        Não introduzas palavras-passe bancárias, códigos secretos de carteiras
        móveis ou outros dados de autenticação financeira nos campos da
        aplicação.
      </>
    ),
  },
  {
    title: "3. Início de sessão com Google",
    body: (
      <>
        Se escolheres iniciar sessão com Google, o processo de autenticação
        utiliza os serviços da Google. Recebemos os dados disponibilizados
        necessários para identificar e gerir a tua conta, como o endereço de
        email e, quando fornecido, o nome associado ao perfil. O tratamento
        desses dados pela Google também está sujeito à{" "}
        <a
          href="https://policies.google.com/privacy"
          target="_blank"
          rel="noreferrer"
        >
          Política de Privacidade da Google
        </a>
        .
      </>
    ),
  },
  {
    title: "4. Para que utilizamos os dados",
    body: (
      <>
        Utilizamos os dados, conforme aplicável, para:
        <ul>
          <li>Criar, autenticar e administrar contas de utilizador;</li>
          <li>Disponibilizar as funcionalidades de gestão do negócio;</li>
          <li>Associar os registos comerciais ao negócio correcto;</li>
          <li>Prestar suporte e responder a pedidos;</li>
          <li>Proteger a plataforma, investigar erros e prevenir abusos;</li>
          <li>
            Administrar planos, subscrições e pagamentos quando essas
            funcionalidades forem utilizadas;
          </li>
          <li>Cumprir obrigações legais aplicáveis.</li>
        </ul>
        Não declaramos utilizar os dados para publicidade personalizada ou
        vender dados pessoais a terceiros.
      </>
    ),
  },
  {
    title: "5. Prestadores de serviços",
    body: (
      <>
        Para disponibilizar o ContaCerta, podemos depender de fornecedores
        tecnológicos, incluindo serviços de alojamento, autenticação,
        armazenamento e base de dados, como Vercel, Supabase e Google, conforme
        aplicável. Esses fornecedores podem tratar dados na medida necessária
        à prestação dos respectivos serviços e segundo as suas condições e
        políticas.
        <p>
          Os dados poderão ser tratados ou armazenados fora de Moçambique,
          dependendo da localização e configuração dos serviços utilizados.
        </p>
        Não disponibilizamos dados pessoais a terceiros para utilização
        independente, excepto quando necessário para prestar o serviço,
        cumprir a lei ou proteger direitos e segurança legítimos.
      </>
    ),
  },
  {
    title: "5A. Análise de utilização opcional",
    body: (
      <>
        <p>Com a tua autorização, utilizamos PostHog na região europeia para medir visitas às páginas públicas e etapas de utilização da aplicação, como a configuração inicial, a abertura do painel, a criação de um produto ou o registo concluído de uma venda.</p>
        <p>A análise usa identificadores aleatórios ou pseudonimizados. Não enviamos nomes, emails, telefones, valores de vendas, dados de clientes, palavras-passe, nem endereços completos com parâmetros. Não gravamos sessões, não recolhemos o conteúdo dos formulários e desactivamos a localização por IP.</p>
        <p>A escolha é opcional, não condiciona o acesso ao serviço, e é guardada neste navegador por até 180 dias. Podes alterar ou retirar a autorização nesta página, sem afectar o funcionamento da conta. A retirada interrompe novas recolhas; para pedidos de acesso ou eliminação de dados já recolhidos, usa o contacto abaixo.</p>
        <p>Consulta também a <a href="https://posthog.com/privacy" target="_blank" rel="noreferrer">política de privacidade do PostHog</a>.</p>
      </>
    ),
  },
  {
    title: "5B. Email de boas-vindas opcional",
    body: (
      <>
        <p>Se aceitares nas Configurações, enviamos uma mensagem de boas-vindas com orientações para começares a utilizar o ContaCerta. O envio é feito através do Resend, utilizando o teu endereço de email confirmado. Guardamos a tua opção e um registo do envio para evitar duplicados.</p>
        <p>Podes retirar a autorização nas Configurações ou através do link no próprio email, sem afectar os emails de segurança e confirmação de conta. Não enviamos lembretes de reactivação nesta opção.</p>
      </>
    ),
  },
  {
    title: "5C. Dicas e lembretes opcionais",
    body: (
      <>
        <p>Esta opção é independente das boas-vindas e está desligada por defeito. Se aceitares nas Configurações, podemos enviar até dois emails por ciclo de inactividade, após 7 e 21 dias. Para evitar lembretes inoportunos, consideramos a actividade já registada no negócio, o último início de sessão e, apenas enquanto aceitares, uma indicação da última utilização visível da aplicação. Esta indicação guarda apenas a data, no máximo a cada 30 minutos, sem registar as páginas visitadas ou conteúdos.</p>
        <p>Guardamos o consentimento, versão, data e uma referência protegida ao email verificado. O Resend recebe o endereço necessário ao envio, não os valores financeiros ou dados dos clientes. Conservamos um registo mínimo de consentimento e tentativa para respeitar a tua escolha e impedir duplicados.</p>
        <p>Podes retirar esta autorização nas Configurações ou no link de cada lembrete. Param novos lembretes e a indicação de actividade, sem afectar as boas-vindas, os códigos de segurança, a confirmação de conta ou o acesso ao ContaCerta.</p>
      </>
    ),
  },
  {
    title: "5D. Diagnóstico técnico de erros",
    body: (
      <>
        <p>Quando o diagnóstico técnico está activado, utilizamos o Sentry na região europeia exclusivamente para detectar erros do servidor do ContaCerta. Não instalamos monitorização no navegador nem recolhemos o comportamento de utilização pelo Sentry.</p>
        <p>Os relatórios são limitados ao tipo de erro, hora, versão da aplicação e localização técnica do código. Não enviamos nomes, emails, dados de clientes ou de vendas, palavras-passe, formulários, cookies, conteúdo de páginas, pedidos HTTP ou endereço IP do dispositivo do utilizador. O fornecedor recebe a ligação do servidor e pode inferir a região aproximada desse servidor; não utilizamos essa informação para localizar clientes.</p>
        <p>O diagnóstico técnico não é utilizado para publicidade nem para acompanhar o comportamento comercial. Consulta a <a href="https://sentry.io/privacy/" target="_blank" rel="noreferrer">política de privacidade do Sentry</a>.</p>
      </>
    ),
  },
  {
    title: "5E. Verificação de segurança contra bots",
    body: (
      <>
        <p>Quando a verificação está disponível, utilizamos o Cloudflare Turnstile nas páginas de início de sessão, registo e recuperação de conta para distinguir pessoas de tráfego automatizado e proteger o acesso ao ContaCerta.</p>
        <p>O componente estabelece uma ligação directa entre o navegador e a Cloudflare, que pode tratar sinais técnicos necessários à verificação, incluindo endereço IP, características da ligação TLS, informações do navegador e a origem do pedido. Não enviamos ao Turnstile as palavras-passe, os códigos de confirmação, os dados do teu negócio ou o conteúdo dos formulários.</p>
        <p>Esta verificação serve exclusivamente à segurança do serviço, não à publicidade ou à análise comercial. Durante a fase de teste, a verificação é opcional; quando a protecção for obrigatória, poderás ter de concluir a verificação para aceder às funcionalidades de autenticação protegidas. Consulta o <a href="https://developers.cloudflare.com/turnstile/reference/turnstile-privacy-addendum/" target="_blank" rel="noreferrer">aditamento de privacidade do Cloudflare Turnstile</a>.</p>
      </>
    ),
  },
  {
    title: "6. Dados dos clientes do teu negócio",
    body: (
      <>
        Se registares informações sobre os teus próprios clientes, és
        responsável por assegurar que tens fundamento legítimo para as
        recolher e utilizar e que informas essas pessoas quando necessário.
        Deves introduzir apenas os dados necessários à gestão do negócio e
        evitar informações excessivas ou sensíveis.
      </>
    ),
  },
  {
    title: "7. Conservação e eliminação",
    body: (
      <>
        Conservamos os dados pelo período necessário à disponibilização do
        serviço, à gestão da conta, à segurança e ao cumprimento de obrigações
        legais aplicáveis. O período pode variar consoante a categoria de
        dados e as circunstâncias.
        <p>
          Para pedir informações, corrigir dados ou solicitar a eliminação da
          tua conta e dos dados associados, contacta-nos pelo email abaixo.
          Alguns registos poderão ter de ser conservados quando a lei o exigir
          ou quando exista outra razão legítima aplicável. A eliminação e os
          seus efeitos serão avaliados de acordo com os dados e sistemas
          envolvidos.
        </p>
      </>
    ),
  },
  {
    title: "8. Segurança",
    body: (
      <>
        Aplicamos medidas técnicas e organizacionais destinadas a proteger os
        dados contra acesso não autorizado, perda, alteração ou divulgação
        indevida. Nenhum serviço informático pode garantir segurança absoluta.
        Mantém as tuas credenciais privadas, termina a sessão em dispositivos
        partilhados e informa-nos se suspeitares de acesso indevido à tua
        conta.
      </>
    ),
  },
  {
    title: "9. Os teus direitos e as tuas escolhas",
    body: (
      <>
        Podes contactar-nos para esclarecer que dados são tratados, pedir a
        correcção de informações ou solicitar a eliminação dos dados quando
        aplicável. Os pedidos serão analisados à luz da legislação aplicável e
        poderão exigir a confirmação da tua identidade para proteger a conta.
        Também podes gerir as permissões da tua conta Google através das
        ferramentas disponibilizadas pela Google.
      </>
    ),
  },
  {
    title: "10. Alterações a esta política",
    body: (
      <>
        Podemos actualizar esta política quando o serviço, as práticas de
        tratamento de dados ou as obrigações legais mudarem. Publicaremos a
        versão actualizada nesta página e indicaremos a data da última
        actualização. Se uma alteração exigir comunicação específica, faremos
        essa comunicação pelos meios adequados.
      </>
    ),
  },
];

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-dvh bg-paper text-ink">
      <header className="border-b border-line/70 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-5">
          <Link href="/login" className="text-xl font-extrabold tracking-tight">
            Conta<span className="text-brand">Certa</span>
          </Link>
          <Link
            href="/login"
            className="text-sm font-semibold text-brand hover:underline"
          >
            Voltar ao acesso
          </Link>
        </div>
      </header>

      <article className="mx-auto max-w-3xl px-5 py-10 sm:py-14">
        <p className="text-sm font-semibold uppercase tracking-wider text-brand">
          Informação e transparência
        </p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">
          Política de Privacidade
        </h1>
        <p className="mt-4 text-sm text-muted">
          Última actualização: 2 de Janeiro de 2027
        </p>
        <p className="mt-6 text-base leading-7 text-muted">
          Esta política explica como o ContaCerta trata informações pessoais e
          comerciais quando utilizas a plataforma. Ao utilizares o serviço,
          recomendamos que leias esta informação com atenção.
        </p>

        <div className="mt-10 space-y-8">
          {sections.map((section) => (
            <section
              key={section.title}
              className="rounded-2xl border border-line/70 bg-white p-5 sm:p-6"
            >
              <h2 className="text-lg font-bold tracking-tight">
                {section.title}
              </h2>
              <div className="mt-3 space-y-3 text-sm leading-7 text-muted [&_a]:font-medium [&_a]:text-brand [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-2">
                {section.body}
              </div>
            </section>
          ))}
        </div>

        <section className="mt-8 rounded-2xl bg-brand-soft p-5 sm:p-6">
          <h2 className="text-lg font-bold">11. Contacto</h2>
          <p className="mt-3 text-sm leading-7 text-ink/80">
            Para questões sobre esta política, privacidade, acesso ou pedidos
            relativos aos teus dados, contacta:
          </p>
          <a
            className="mt-2 inline-block break-all font-semibold text-brand hover:underline"
            href="mailto:fernandoorlandobanda@gmail.com"
          >
            fernandoorlandobanda@gmail.com
          </a>
        </section>

        <footer className="mt-10 flex flex-wrap gap-x-5 gap-y-3 border-t border-line pt-6 text-sm text-muted">
          <Link className="hover:text-brand" href="/termos-de-servico">
            Termos de Serviço
          </Link>
          <Link className="hover:text-brand" href="/login">
            ContaCerta
          </Link>
        </footer>
      </article>
    </main>
  );
}
