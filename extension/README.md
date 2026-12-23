# StudyEra — Extensão Chrome (Uso Pessoal)

Extensão pessoal para Google Chrome (Mac e Windows) para organizar estudos e sincronizar anotações de treino com o painel **StudyEra**.

## Como instalar no Chrome (Mac e Windows)

1. Clone o repositório `study-era` no computador:
   ```bash
   git clone https://github.com/raphaellafs6/study-era.git
   ```
2. Abra o Google Chrome e acesse:
   ```
   chrome://extensions
   ```
3. Ative o **Modo do desenvolvedor** (*Developer mode*) no canto superior direito.
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `study-era/extension`.
5. Fixe o ícone do **StudyEra** na barra do Chrome.

### Escolher o concurso (1.3.0)
No painel da extensão, em **Concurso**, escolha onde as próximas questões contam. A lista vem dos concursos abertos no StudyEra (use **↻ Sincronizar** se faltar algum). Padrão: SETEC.

### Print da questão (1.4.0)
Botão **Copiar print da questão** no painel, ou **Alt+Q** na página. Fotografa a tela como ela está, recorta a questão e copia a imagem. Se a questão não couber na tela, role a página e clique de novo: as partes são juntadas. Não mexe na página nem faz pedidos ao Gran/Tec.
Se o painel lateral avisar que o print não foi liberado, aperte Alt+Q uma vez naquela aba (regra do Chrome). O atalho pode ser trocado em `chrome://extensions/shortcuts`.

### Como atualizar depois de editar
1. Rode `git pull` dentro da pasta `study-era`.
2. Abra `chrome://extensions` e clique em **recarregar (`↻`)** no card da extensão.
