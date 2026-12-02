# AGENTS

## Escopo

Este projeto e um app financeiro pessoal em Next.js com Supabase e assistencia por IA (NVIDIA, com a Anthropic como reserva). Os lancamentos sao manuais: a integracao bancaria (Pluggy) e o modulo de recorrencia foram removidos em 2026-07-14. Alem das financas, tem compras semanais, rotina da casa e registro de gastos e compras por voz ou texto.

## Regras

- nao expor `.env`, tokens, chaves ou segredos;
- nao alterar banco real sem pedido claro;
- nao executar migracoes sem autorizacao;
- preservar a separacao entre `src/app/`, `src/components/` e `src/lib/`;
- manter documentacao e roadmap coerentes com o estado real do projeto;
- tratar endpoints em `src/app/api/` como superficie sensivel.

## Areas sensiveis

- autenticacao e sessao
- Supabase
- IA (NVIDIA e Anthropic): chaves em variaveis de ambiente, nunca no codigo
- dados financeiros, de compras e de casa do usuario
- chat com IA

## Superficie real identificada

- `src/app/api/ai-chat/route.ts`
- `src/app/api/auth/callback/route.ts`
- `src/app/api/notifications/check/route.ts`
- `src/app/api/shopping/suggest-duration/route.ts`
- `src/app/api/quick-entry/parse/route.ts`
- `src/app/api/meals/suggest/route.ts`
- `src/lib/supabase/client.ts`
- `src/lib/supabase/middleware.ts`
- `src/lib/supabase/server.ts`

## Leitura de risco atual

- `src/app/api/ai-chat/route.ts`: rota com IA e dados financeiros do usuario autenticado (NVIDIA quando ha `NVIDIA_API_KEY`, Anthropic como reserva);
- `src/app/api/notifications/check/route.ts`: rota autenticada de leitura financeira server-side;
- `src/app/api/shopping/suggest-duration/route.ts`: rota com sessao; so le; chama a IA da NVIDIA;
- `src/app/api/quick-entry/parse/route.ts`: rota com sessao; so interpreta a frase e devolve rascunho, nao grava; chama a IA da NVIDIA;
- `src/app/api/meals/suggest/route.ts`: rota com sessao; nao acessa o banco: recebe da tela a despensa de Compras (em casa, na lista, acabou) e devolve rascunho de cardapio e o que falta comprar, nao grava; chama a IA da NVIDIA;
- `src/app/api/auth/callback/route.ts`: rota de autenticacao e sessao;
- `src/lib/supabase/server.ts`: ponto critico para acesso server-side ao Supabase com sessao por cookies;
- `src/lib/supabase/middleware.ts`: ponto critico para protecao de rotas privadas e refresh de sessao.

## Validacoes preferenciais

- revisar impacto em rotas `src/app/api/`
- revisar impacto em `src/lib/supabase/`
- confirmar variaveis necessarias em `.env.example`
- manter mudancas pequenas e localizadas quando possivel

## Contexto transversal do Ecossistema

- FinApp é um sistema de controle financeiro pessoal; seu estado técnico pertence ao FinApp e às suas fontes próprias.
- Autoridade e coordenação institucional: Fundação Hefestos.
- Memória e contexto auxiliar: Base IA.
- Contexto transversal: consultar `REF-ECO-CTX-001 - Referência Transversal Mínima do Ecossistema Hefestos` na Fundação.
- Hefestos ≠ FinApp. Esta orientação não expõe dados pessoais, financeiros, segredos ou contexto adicional para IA.

## Comportamento do agente

- respostas curtas e diretas, sem introducao nem resumo final;
- mostrar somente o que foi alterado, sem repetir codigo que nao mudou;
- preferir edicoes pontuais a reescrever arquivos inteiros;
- validar sintaxe antes de reportar como concluido;
- nunca commitar sem autorizacao explicita;
- confirmacoes em no maximo duas linhas;
- em erro, mostrar apenas o erro e a correcao.

## Encerramento de sessão (aviso)

Este repositório é trabalhado em chats separados do Code. No **PC do
trabalho**, `/encerrar-sessao` e `/iniciar-sessao` existem também como
comandos globais (`C:\Users\USER\.claude\commands\`) e funcionam de
qualquer pasta, inclusive aqui. Ao terminar o trabalho neste repositório,
rode `/encerrar-sessao`: ele lê o Git de **todos** os repositórios e
atualiza `_base-ia/09-reuniao/CONTINUIDADE-ATUAL.md`,
`LOG-ATUALIZACOES-BASE.md` e `HISTORICO-DE-PROJETOS.md`. Se o comando não
aparecer (outra máquina, ou chat aberto antes de 2026-10-09), abra um chat
com a pasta `_base-ia` (ou a raiz `PROJETOS`) e rode lá. Sem isso o
trabalho daqui fica sem registro — já aconteceu por dias em
setembro/outubro de 2026 (agente-ml e FleetTrack ficaram semanas sem
aparecer nos registros).
