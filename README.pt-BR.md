<a id="readme-top"></a>

<br />
<div align="center">
  <a href="https://github.com/Kc1t/alethe-agents">
    <img src="./src/assets/theme-icons/elite-indigo.png" alt="Logo do Alethe" width="160">
  </a>

  <h1 align="center">Alethe</h1>

  <p align="center">
    <b>O workspace de código com múltiplos agentes.</b>
    <br />
    Rode Claude Code, Codex, Copilot e seus shells lado a lado, num único app desktop local-first.
    <br />
    <a href="./README.md">English</a> · <a href="./README.zh-CN.md">中文说明</a>
  </p>

  <p align="center">
    <b>Vídeo:</b> <a href="https://www.youtube.com/watch?v=8jvrucR7QCU">Pare de Usar 1 Agente de IA Por Vez: Orquestre Agentes de IA</a>
    <br />
    <b>Autor:</b> <a href="https://kc1t.com">Kauã Miguel</a> · <a href="https://www.youtube.com/@kc_1t">YouTube @kc_1t</a>
  </p>

  <p align="center">
    <a href="https://github.com/Kc1t/alethe-agents/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Kc1t/alethe-agents/ci.yml?branch=main&label=ci&style=flat-square"></a>
    <a href="https://github.com/Kc1t/alethe-agents/releases"><img alt="Última versão" src="https://img.shields.io/github/v/release/Kc1t/alethe-agents?style=flat-square"></a>
    <a href="https://github.com/Kc1t/alethe-agents/blob/main/LICENSE"><img alt="Licença" src="https://img.shields.io/github/license/Kc1t/alethe-agents?style=flat-square"></a>
  </p>

  <p align="center">
    <a href="https://github.com/Kc1t/alethe-agents/releases">Download</a>
    ·
    <a href="https://github.com/Kc1t/alethe-agents/issues/new?labels=bug">Reportar bug</a>
    ·
    <a href="https://github.com/Kc1t/alethe-agents/issues/new?labels=enhancement">Pedir feature</a>
    ·
    <a href="./SECURITY.md">Segurança</a>
    ·
    <a href="./docs/PRIVACY.md">Privacidade</a>
    ·
    <a href="#contribuindo">Contribuir</a>
  </p>
</div>

> **Usa Mac?** O Alethe para macOS é um app nativo em SwiftUI, separado:
> **[Kc1t/alethe-agents-mac](https://github.com/Kc1t/alethe-agents-mac)**. Este repositório gera o
> app para Windows e Linux.

> [!IMPORTANT]
> O Alethe está numa versão pública inicial: gratuito, open source e local-first, mas não totalmente
> offline. "Local-first" descreve onde o workspace é salvo, não uma garantia de funcionar sem
> internet: a verificação de atualizações e a consulta de uso dos provedores vêm ligadas por padrão, e
> os outros recursos de rede são opcionais ou disparados por você. O sync manual via GitHub Gist já
> está disponível. Veja o [guia de privacidade e fluxo de dados](./docs/PRIVACY.md) (em inglês).

<div align="center">

https://github.com/user-attachments/assets/e5e52485-51e8-476c-acf3-4a5a5400dacf

</div>

## O que é o Alethe

Um agente num terminal é fácil. Com cinco agentes em três repositórios, as abas de terminal param de
funcionar: sessões se perdem, os servidores MCP de cada agente ficam diferentes, e ninguém sabe qual
agente está fazendo o quê, e onde.

**O Alethe é um workspace desktop feito para isso.** Cada agente roda num PTY real dentro de um layout
de projeto salvo, mantém a própria sessão e histórico, e continua vivo quando você reorganiza a
interface. Feito com Tauri, Rust, React e `xterm.js`, para Windows e Linux.

<table>
  <tr>
    <td width="50%"><img src="./docs/screenshots/alethe-windows.png" alt="Alethe rodando no Windows" width="100%"></td>
    <td width="50%"><img src="./docs/screenshots/alethe-linux.png" alt="Alethe rodando no Linux" width="100%"></td>
  </tr>
  <tr>
    <td align="center">Windows</td>
    <td align="center">Linux</td>
  </tr>
</table>

## Agentes

<table>
  <tr>
    <td align="center" width="14.28%"><img src="./src/assets/claude-code.png" width="32" height="32" alt=""><br><sub>Claude Code</sub></td>
    <td align="center" width="14.28%"><img src="./src/assets/codex.png" width="32" height="32" alt=""><br><sub>Codex</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/copilot-dark.svg"><img src="./docs/assets/agents/copilot-light.svg" width="32" height="32" alt=""></picture><br><sub>Copilot CLI</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/cursor-dark.svg"><img src="./docs/assets/agents/cursor-light.svg" width="32" height="32" alt=""></picture><br><sub>Cursor</sub></td>
    <td align="center" width="14.28%"><img src="./src/assets/antigravity.png" width="32" height="32" alt=""><br><sub>Antigravity</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/opencode-dark.png"><img src="./docs/assets/agents/opencode-light.png" width="32" height="32" alt=""></picture><br><sub>OpenCode</sub></td>
    <td align="center" width="14.28%"><img src="./src/assets/kiro.svg" width="32" height="32" alt=""><br><sub>Kiro CLI</sub></td>
  </tr>
  <tr>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/kimi-dark.svg"><img src="./docs/assets/agents/kimi-light.svg" width="32" height="32" alt=""></picture><br><sub>Kimi Code</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/grok-dark.svg"><img src="./docs/assets/agents/grok-light.svg" width="32" height="32" alt=""></picture><br><sub>Grok Build</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/codewhale-dark.svg"><img src="./docs/assets/agents/codewhale-light.svg" width="32" height="32" alt=""></picture><br><sub>Codewhale</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/mimo-dark.svg"><img src="./docs/assets/agents/mimo-light.svg" width="32" height="32" alt=""></picture><br><sub>Mimo</sub></td>
    <td align="center" width="14.28%"><img src="./docs/assets/agents/freebuff.png" width="32" height="32" alt=""><br><sub>Freebuff</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/shell-dark.svg"><img src="./docs/assets/agents/shell-light.svg" width="32" height="32" alt=""></picture><br><sub>Shell</sub></td>
    <td align="center" width="14.28%"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/assets/agents/wsl-dark.svg"><img src="./docs/assets/agents/wsl-light.svg" width="32" height="32" alt=""></picture><br><sub>WSL</sub></td>
  </tr>
</table>

O Alethe encontra os CLIs que você já tem e instala, atualiza ou remove os outros. Um plugin pode
adicionar um agente que não está na lista.
[O que cada um suporta](./docs/FEATURES.md#supported-agents) (em inglês).

## O que ele faz

- **Agentes em paralelo.** Cada um tem o próprio painel ou sub-aba, pasta de trabalho e sessão. Fechar
  um container só o esconde; o processo continua rodando.
- **Sessões que voltam.** Claude Code, Codex, Cursor e OpenCode são retomados depois de um crash ou
  reinício, com o histórico do terminal.
- **Passar a conversa.** Leve uma conversa do Claude Code para o Codex, e de volta, num pacote de
  contexto com dados sensíveis removidos localmente. A remoção é no melhor esforço, então revise o
  pacote antes.
- **MCP e skills num lugar só.** Veja qual agente tem o quê e copie um servidor de um para outro.
- **Git e worktrees.** Status, commits, branches e diffs por projeto, um worktree por tarefa em
  paralelo e revisão de pull request pelo seu `gh` local.
- **Memória sob controle.** Uso de RAM na barra de título; desative um terminal ou suspenda um grupo
  inteiro.
- **Controle remoto.** Acompanhe e responda os agentes pelo celular. Vem desligado e usa
  HTTP/WebSocket sem criptografia na rede local, então só ligue numa rede confiável. Perfis novos são
  só de leitura até você liberar a digitação.
- **Ao lado dos terminais.** Arquivos, Markdown, diffs, navegador embutido, tarefas, temas e perfis
  isolados, em inglês, português e chinês.

A lista completa está em [`docs/FEATURES.md`](./docs/FEATURES.md) (em inglês).

## Plugins

Todo List, Git Control e Theme Pack já vêm no app. Outros, como o
[Jev](https://github.com/Kc1t/alethe-jev) (comandos de voz), instalam com um clique pelo catálogo
dentro do Alethe. O plugin mostra o que pode acessar e fica desligado até você ligar.

**[Ver os plugins](https://www.aletheagents.io/plugins)** ·
**[Criar e publicar o seu](./docs/PLUGINS.md)** (em inglês)

## Orquestração

O agente com quem você conversa pode liderar os outros: ele divide a tarefa, passa cada parte para um
worker mais barato (Claude Code, Codex, Antigravity ou Kimi) e lê só os resultados.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/orchestration/how-it-works-dark.svg">
    <img src="./docs/assets/orchestration/how-it-works-light.svg" alt="Você pede ao agente para orquestrar um refactor. O líder escolhe um playbook, escreve as instruções e roda uma leva de workers. Eles deixam os resultados em arquivos, e a transcrição completa fica no disco. O líder lê só os resultados, confere, integra, roda a próxima leva e escreve o relatório" width="900">
  </picture>
</p>

Isso é a skill [`alethe`](https://github.com/Kc1t/alethe-orchestrate-skill). Instale pela janela de
Skills, ou use sem o app no Claude Code, no Codex e em qualquer agente que leia `SKILL.md`:

```sh
npx skills add Kc1t/alethe-orchestrate-skill
```

Playbooks, troca de modelo e custo estão em [`docs/ORCHESTRATION.md`](./docs/ORCHESTRATION.md) (em
inglês).

## Instalação

Baixe o instalador em [Releases](https://github.com/Kc1t/alethe-agents/releases). No macOS, use o
[alethe-agents-mac](https://github.com/Kc1t/alethe-agents-mac).

> [!WARNING]
> As versões para Windows **ainda não são assinadas**, então o Defender pode colocar o `alethe.exe` em
> quarentena como `Trojan:Win32/Bearfoos.A!ml`. Confira se o download veio da página oficial de
> Releases; não ignore o aviso para um arquivo de outra origem.

<details>
<summary>Por que isso acontece e como restaurar o arquivo</summary>

<br>

O sufixo `!ml` indica uma heurística de machine learning, não uma assinatura de vírus conhecida, e o
comportamento de um multiplexador de terminal (criar processos filhos e PTYs) pode gerar falsos
positivos.

Para recuperar: **Segurança do Windows → Proteção contra vírus e ameaças → Histórico de proteção →
Ações → Restaurar**, e adicione uma exclusão para `%LOCALAPPDATA%\Alethe` (e `src-tauri/target`, se
compilar do código-fonte). Detecções incorretas podem ser enviadas à
[Microsoft Security Intelligence](https://www.microsoft.com/wdsi/filesubmission).

</details>

### Rodar a partir do código-fonte

Você precisa de Node.js 18+ e Rust stable, mais o Visual Studio Build Tools no Windows ou as
[dependências de sistema do Tauri](./CONTRIBUTING.md#prerequisites) no Linux.

```sh
git clone https://github.com/Kc1t/alethe-agents.git
cd alethe-agents
npm install
npm run app
```

## Contribuindo

Contribuições são bem-vindas. O [`CONTRIBUTING.md`](CONTRIBUTING.md) (em inglês) explica o setup, a
estrutura do projeto e as regras da casa.

- Pegue uma issue [`good first issue`](https://github.com/Kc1t/alethe-agents/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) ou [`help wanted`](https://github.com/Kc1t/alethe-agents/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) e comente para reservá-la.
- Reporte um bug com os passos para reproduzir, ou peça uma feature explicando o fluxo que ela melhora.
- Teste no Linux, que é a plataforma menos testada.
- Fez algo com o Alethe? Coloque no [`SHOWCASE.md`](SHOWCASE.md).

Para mudanças maiores, abra uma issue antes. Próximos passos: assinatura das versões para Windows,
validação mais ampla no Linux e sync hospedado pelo projeto.

Os vídeos e a lista de contribuidores ficam no [README em inglês](./README.md#contributors), que é
atualizado automaticamente.

## Licença

**AGPL-3.0-or-later**. Se você distribuir uma versão modificada, ou oferecê-la pela rede, precisa
fornecer o código-fonte dela sob a mesma licença. Veja [`LICENSE`](LICENSE) e [`NOTICE`](NOTICE).

Serviços oficiais hospedados podem ser proprietários e oferecidos separadamente. A licença não cobre o
nome, o logo nem o ícone do **Alethe**: builds modificadas precisam de marca própria, e o uso comercial
da marca exige permissão por escrito de Kauã Miguel. Veja [`TRADEMARK.md`](TRADEMARK.md).
