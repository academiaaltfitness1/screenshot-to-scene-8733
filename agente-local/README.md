# Agente local ALT FITNESS — pacote de configuração

Este diretório prepara a configuração versionável do agente Windows da recepção.

## Estado desta entrega

- Configuração de referência para Henry e SKO-12 criada sem credenciais reais.
- Henry configurada para `192.168.0.229:3000`, com liberação de 5 segundos.
- Servidor local mantido na porta `3001`.
- SKO-12 configurado para `COM11 / 9600 / 8 / Odd / 1 / sem controle de fluxo`.
- O código recebido ainda depende de `sk_access.dll`. A DLL não foi fornecida e o funcionamento interno/argumentos de `scaTeclado.exe` não foram documentados. Portanto, esta entrega NÃO declara o LED do SKO-12 corrigido nem substitui o SCA Fit.

## Antes de usar

1. Copie `config.example.json` para `config.json` na pasta do agente.
2. Preencha `token` com um token novo gerado no ALT FITNESS. Não reutilize o token que foi compartilhado em conversa.
3. Confirme que o agente Node.js está na mesma pasta do `config.json`.
4. Não inicie simultaneamente o agente SMAK e o `scaTeclado.exe` se ambos tentarem controlar a COM11. Isso pode causar disputa pela porta.
5. Preserve a instalação do SCA Fit. Não copie DLLs de origem desconhecida nem baixe bibliotecas proprietárias de sites não oficiais.

## Sobre o SKO-12

O fonte enviado procura `sk_access.dll` e chama as exportações SMAK `Set_Interface`, `Scroll_Enable_On`, `Update_Leds_On`, `Enable_Keyboard` e `Get_Data_Rs`. Sem a biblioteca compatível, não é possível confirmar a inicialização física do teclado. O executável `scaTeclado.exe` que acende o LED precisa ser inspecionado quanto ao caminho, parâmetros e comportamento de sessão antes de ser integrado como subprocesso. Não se deve presumir que executar o EXE seja equivalente à API SMAK.

## Próxima etapa técnica necessária

Para fechar a integração automática, é necessário obter a pasta/caminho exato do `scaTeclado.exe` e verificar, com a documentação oficial do fabricante ou com uma inspeção controlada, se ele pode ser iniciado sem interface, como encerra, como entrega as teclas ao agente e se mantém a COM11 aberta. Até essa validação, o agente deve reportar erro real de inicialização e manter Henry/HTTP funcionando.
