# SKO-12 — correção da integração do agente local

## Escopo e preservação

Corrigir a ativação do teclado físico SKO-12 USB Serial HID sem alterar a integração existente da catraca Henry, o financeiro, matrículas, alunos, treinos ou qualquer outra funcionalidade.

Configuração fixa da recepção (não sobrescrever):
- Henry: `192.168.0.229:3000`, pulso de liberação de 5 segundos.
- SKO-12: `COM11`, 9600 baud, 8 data bits, paridade Odd, 1 stop bit, sem controle de fluxo.

## Diagnóstico confirmado

O agente atual registra `SKO12_DLL_AUSENTE` e encerra a sessão SMAK com código 2 porque não encontra `sk_access.dll`. A API retorna HTTP 503. O botão do sistema não consegue corrigir isso sozinho: a comunicação com o LED depende do agente Windows e da biblioteca/protocolo compatível com o hardware.

## Requisitos para a correção no agente Windows

1. Implementar descoberta determinística da DLL, sem presumir um único diretório. Verificar, em ordem:
   - diretório do executável/agente e subpastas oficiais de dependências;
   - diretórios de instalação SMAK/SCA Fit, incluindo `C:\\ProSistemas\\SCA Fit`;
   - `%ProgramFiles%\\SMAK`, `%ProgramFiles(x86)%\\SMAK`, `%ProgramFiles%\\SCA Fit`, `%ProgramFiles(x86)%\\SCA Fit`;
   - diretórios informados explicitamente em configuração do agente e, por último, PATH.
   Procurar os nomes `sk_access.dll` e `SK_Access.dll` sem diferenciar maiúsculas/minúsculas. Registrar qual caminho foi encontrado, sem copiar DLL proprietária automaticamente nem baixar DLL de origem não confiável.

2. Antes de carregar a DLL, validar existência, arquitetura (32/64 bits) e dependências. Se houver incompatibilidade, retornar erro específico (por exemplo, arquitetura incompatível ou dependência ausente), não mascarar como arquivo inexistente.

3. Centralizar a sessão SMAK em um único gerenciador: impedir inicializações concorrentes, fechar/liberar a porta COM e recursos nativos em `finally`, evitar loops de tentativas e permitir nova tentativa manual pelo botão após correção da instalação. Uma ausência de DLL deve pausar apenas as tentativas automáticas do SKO-12, nunca parar o servidor HTTP nem a comunicação Henry.

4. Manter a serialização exatamente em COM11 / 9600 / 8 / Odd / 1 / sem fluxo. Não trocar automaticamente para outra COM, paridade ou baud. Antes de iniciar, verificar se a porta existe e se está ocupada; apresentar diagnóstico claro.

5. Se a biblioteca SMAK oficial não estiver instalada, não simular sucesso e não enviar bytes/comandos inventados ao teclado. Só implementar controle serial direto do LED se houver documentação/protocolo oficial do SKO-12 que confirme os comandos. A confirmação de ativação deve depender de resposta real da biblioteca/dispositivo, não apenas de abrir a COM.

6. Endpoints do agente:
   - diagnóstico deve informar estado da DLL (encontrada/caminho/arquitetura ou motivo da falha), estado da COM e estado da sessão;
   - ativação manual deve refazer a descoberta e tentar inicializar novamente, mesmo após pausa automática;
   - ausência de DLL deve continuar retornando erro estruturado HTTP 503 com código `SKO12_DLL_AUSENTE` e instrução de instalação, sem travar nem derrubar o agente;
   - erros de porta ocupada, DLL incompatível, dependência ausente e falha de inicialização devem ter códigos distintos.

7. Inicialização automática: ao iniciar o agente, fazer uma única tentativa controlada de descobrir e inicializar o SKO-12. Se a DLL estiver ausente, manter Henry e HTTP ativos e aguardar uma ação manual ou uma verificação espaçada, sem gerar logs repetitivos.

## Requisitos do sistema ALT FITNESS

- O botão “Ativar teclado SKO 12” deve chamar o endpoint manual do agente, exibir resultado real e manter a possibilidade de tentar novamente.
- Se o agente estiver offline, informar isso separadamente de DLL ausente.
- Não exibir “teclado ativado” quando o agente só conseguiu abrir a COM ou quando a DLL está ausente.
- Exibir diagnóstico legível para recepção, preservando os detalhes técnicos para o log.

## Testes de aceitação

- DLL ausente: agente continua online; Henry continua liberando por 5 segundos; botão informa a causa e pode ser acionado novamente.
- DLL instalada no diretório oficial: descoberta encontra a DLL sem exigir cópia manual para a pasta do agente.
- DLL incompatível/dependência ausente: diagnóstico identifica a causa correta.
- COM11 ocupada/inexistente: erro específico; nenhuma tentativa de usar outra porta.
- Ativação repetida: não cria sessões/handles duplicados nem deixa COM11 presa.
- Após instalar/corrigir a DLL, clicar no botão reativa o SKO-12 e o LED verde só é confirmado quando houver confirmação real do hardware.
- Regressão: Henry permanece em 192.168.0.229:3000 e 5 segundos; nenhuma outra funcionalidade do ALT FITNESS é alterada.

## Limitação do repositório atual

Na árvore atual do repositório conectado ao Lovable não existe código-fonte do agente Windows/Node.js nem a DLL oficial: não há arquivos de agente, driver, SKO-12, serial ou Henry. Portanto, esta especificação deve ser aplicada ao projeto/pasta-fonte do agente que é executado na recepção. Não incluir DLL proprietária no Git. O código do agente precisa estar versionado neste repositório (ou em repositório próprio conectado) para que uma correção executável do agente possa ser feita e sincronizada.
