# StudyEra — Extensão Chrome (Captura Passiva de Questões)

Extensão **100% passiva** para Google Chrome (Mac e Windows) que registra automaticamente as questões respondidas no **Gran Questões** e no **Tec Concursos** e envia direto para o Firebase do seu site **StudyEra**.

## Segurança (Por que não gera bloqueio)
- **Zero automação:** não clica, não navega, não rola a página e não envia nenhuma requisição para os servidores do Gran ou do Tec.
- **Zero alteração na página:** não injeta botões, banners nem scripts no HTML do Gran/Tec. Todos os controles ficam no popup do ícone da extensão.
- **Execução isolada (`ISOLATED` world):** o JavaScript do site não enxerga a extensão.
- **Chave Ligar/Desligar:** quando pausada, não faz absolutamente nada.

## O que ela salva
- **Acerto:** registro leve (plataforma, data, matéria, assunto, banca/ano, resultado) → entra direto na **Nota Prevista** e nas **Sessões** do StudyEra.
- **Erro (ou botão "Acertei no chute / dúvida"):** registro completo (enunciado, alternativas, alternativa marcada, gabarito oficial, link da questão) → entra no **Banco de Questões** (clicável para refazer), no **Caderno de Erros** e já agenda **Revisões R1 / R7 / R30**.

---

## Como instalar no Chrome (Mac e Windows via Git)

1. Clone o repositório `study-era` no computador:
   ```bash
   git clone https://github.com/raphaellafs6/study-era.git
   ```
2. Abra o Google Chrome e digite na barra de endereços:
   ```
   chrome://extensions
   ```
3. No canto superior direito, ative o **Modo do desenvolvedor** (*Developer mode*).
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a subpasta **`study-era/extension`** (a pasta que contém o `manifest.json`).
5. Fixe o ícone roxo **StudyEra (✓)** na barra do Chrome (ícone de quebra-cabeça → alfinete).

### Como atualizar depois de editar no Mac ou no Windows
1. Rode `git pull` dentro da pasta `study-era`.
2. Abra `chrome://extensions` e clique no botão de **recarregar (`↻`)** no card do StudyEra.
3. Recarregue a aba do Gran Questões / Tec Concursos (`Cmd+R` no Mac ou `F5` no Windows).

## Como usar no dia a dia
1. Abra o Gran Questões ou Tec Concursos normalmente.
2. Clique no ícone do **StudyEra** na barra do Chrome e ligue a chave **Captura ativa** (o ícone mostra `ON`).
3. Resolva suas questões normalmente:
   - Ícone pisca **✓ verde** = acerto registrado na nuvem.
   - Ícone pisca **! vermelho** = erro enviado completo ao Caderno de Erros.
4. Acertou no chute ou com dúvida? Abra o popup e clique em **★ Marcar última como "Acertei no chute / dúvida"**.
5. Quando terminar de estudar, desligue a chave no popup.

## Se algum site mudar o layout no futuro
Abra uma questão já respondida, clique no ícone da extensão → **Copiar diagnóstico** (no rodapé do popup). Ele copia apenas a estrutura HTML sem dados pessoais para ajustarmos os seletores offline, sem nunca precisar usar robô na sua conta.
