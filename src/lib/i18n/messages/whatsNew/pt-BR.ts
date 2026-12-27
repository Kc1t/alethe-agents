import type { whatsNewEn } from './en'

export const whatsNewPtBR: Record<keyof typeof whatsNewEn, string> = {
  'whatsNew.page.tab': 'Novidades',
  'whatsNew.page.title': 'Novidades da Alethe {version}',
  'whatsNew.page.date': 'Versão {version}, {date}',
  'whatsNew.page.version': 'Versão {version}',
  'whatsNew.page.pick': 'Versão',
  'whatsNew.page.index': 'Nesta versão',
  'whatsNew.page.changes': 'O que mudou',
  'whatsNew.page.always': 'Abrir esta página depois de cada atualização',
  'whatsNew.page.all': 'Lista completa no GitHub',
  'whatsNew.page.close': 'Fechar Novidades',
  'whatsNew.v180.note1':
    'Digite /orchestrate para dividir uma tarefa entre agentes e receber um resultado só.',
  'whatsNew.v180.note2':
    'O OpenCode e o Antigravity agora recebem tarefas junto com o Claude e o Codex.',
  'whatsNew.v180.note3':
    'O Controle de versão foi refeito: mudanças em grupos, branches em uma lista e mensagem do commit escrita a partir das mudanças.',
  'whatsNew.v180.note4':
    'Depois de uma queda, a Alethe mostra quais agentes pararam e deixa você retomar.',
  'whatsNew.v180.note5': 'Um projeto de exemplo para testar sem mexer nos seus.',
  'whatsNew.v180.note6':
    'Correções: links do terminal voltaram a abrir, e um agente cancelado para de verdade.',
  'whatsNew.v180.lead':
    'Agora dá para dividir uma tarefa entre agentes com um comando, revisar mudanças em um painel novo e retomar o trabalho depois de uma queda.',
  'whatsNew.v180.split.title': 'Divida a tarefa com /orchestrate',
  'whatsNew.v180.split.text1':
    'Digite `/orchestrate` e diga o que precisa. A Alethe divide entre os agentes que você escolher, ou entre os disponíveis, e traz um resultado só.',
  'whatsNew.v180.split.text2':
    'Quando uma tarefa dá para dividir, o Claude e o Codex também oferecem isso, com quem faria cada parte. **Eles perguntam antes de começar.**',
  'whatsNew.v180.split.text3':
    'Funciona nas conversas com Claude e Codex, e nos terminais do Claude com a orquestração ligada.',
  'whatsNew.v180.split.alt':
    'Uma conversa que dividiu a tarefa entre quatro agentes, com o diagrama aberto',
  'whatsNew.v180.split.try': 'Experimentar',
  'whatsNew.v180.split.settings': 'Mudar em Preferências',
  'whatsNew.v180.team.title': 'OpenCode e Antigravity entram na equipe',
  'whatsNew.v180.team.text1':
    'Os dois agora recebem tarefas junto com o Claude e o Codex, quando estão instalados. Você corrige o rumo no meio do trabalho e vê comandos, arquivos, tokens e o relatório de cada um.',
  'whatsNew.v180.git.title': 'Controle de versão, refeito',
  'whatsNew.v180.git.text1':
    'O painel segue o do VS Code: repositório e branch em cima, a mensagem do commit e as mudanças separadas em grupos.',
  'whatsNew.v180.git.text2':
    '**Clique em um arquivo** para ver o que mudou. Troque de branch direto na lista.',
  'whatsNew.v180.git.text3':
    'O botão ao lado do modelo escreve a mensagem do commit a partir das mudanças, só quando você aperta.',
  'whatsNew.v180.git.alt': 'O painel Controle de versão com as alterações preparadas e as outras',
  'whatsNew.v180.git.open': 'Abrir o painel',
  'whatsNew.v180.resume.title': 'Retome os agentes depois de uma queda',
  'whatsNew.v180.resume.text1':
    'Se a Alethe fechar de repente com agentes trabalhando, a próxima abertura mostra quais pararam e a mensagem que cada um vai receber. Nada é enviado até você escolher Retomar.',
  'whatsNew.v180.resume.alt': 'A lista de agentes interrompidos, com o botão para retomar os três',
  'whatsNew.v180.sample.title': 'Um projeto de exemplo para testar',
  'whatsNew.v180.sample.text1':
    'Quem chega agora já começa com um terminal, uma página e uma conversa com a primeira mensagem escrita. Você também pode abrir, para testar algo sem mexer nos seus projetos.',
  'whatsNew.v180.sample.alt': 'O projeto de exemplo: terminal, página e conversa lado a lado',
  'whatsNew.v180.sample.open': 'Abrir o exemplo',
  'whatsNew.v180.also.title': 'Também nesta versão',
  'whatsNew.v180.also.drag':
    '**Arraste as abas.** Mude a ordem das abas de cima, como no navegador.',
  'whatsNew.v180.also.rename': '**Dê nome a uma aba.** Clique duas vezes na aba e escreva.',
  'whatsNew.v180.also.together':
    '**Junte conversas.** Segure Ctrl, clique nas conversas de qualquer projeto e abra todas em uma aba.',
  'whatsNew.v180.also.sendNow':
    '**Enviar agora.** Uma mensagem na fila pode ir direto, sem esperar a resposta acabar.',
  'whatsNew.v180.also.outline':
    '**Índice da conversa.** Em conversas longas, os traços à direita levam a cada mensagem sua.',
  'whatsNew.v180.also.memory':
    '**Menos memória.** Agentes parados podem ser suspensos e voltam na mesma conversa. Vem desligado.',
  'whatsNew.v180.also.openCode':
    '**Uso do OpenCode Go.** Veja os limites de 5 horas, da semana e do mês.',
  'whatsNew.v180.also.backup':
    '**Backup com conversas.** O backup pode levar as conversas do Claude Code e do Codex.',
  'whatsNew.v180.fixes.title': 'Correções',
  'whatsNew.v180.fixes.links': 'Links que os agentes mostram no terminal voltaram a abrir.',
  'whatsNew.v180.fixes.cancel': 'Um agente cancelado enquanto iniciava agora para de verdade.',
  'whatsNew.v180.fixes.wsl': 'Abrir uma sessão WSL não pede mais para instalar o WSL.',
  'whatsNew.v180.fixes.linux': 'Digitar em terminais no Linux não trava mais.',
}
