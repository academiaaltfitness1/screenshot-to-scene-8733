import JSZip from "jszip";
import agentSource from "@/agent/agente-henry.js.txt?raw";

export interface AgentConfig {
  system_url: string;
  token: string;
  porta_local: number;
  allowed_origins: string[];
}

// External callers must use the stable published URL. The editor preview rejects
// agent requests before they reach the public API, even with a valid credential.
export const AGENT_SYSTEM_URL = "https://project--6058a297-1ce8-4b91-915f-3c03d4798d03.lovable.app";
const AGENT_APP_URL = "https://screenshot-to-scene-8733.lovable.app";

export function agentAllowedOrigins(currentOrigin: string): string[] {
  return [...new Set([currentOrigin, AGENT_APP_URL, AGENT_SYSTEM_URL])];
}

const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

export async function buildAgentZip(c: AgentConfig): Promise<Blob> {
  const zip = new JSZip();
  const dir = zip.folder("agente-henry-altfitness")!;
  dir.file("agente-henry.js", agentSource);
  dir.file(
    "config.json",
    JSON.stringify(
      {
        system_url: c.system_url,
        token: c.token,
        porta_local: c.porta_local,
        allowed_origins: c.allowed_origins,
        // Deixe em branco para usar o que esta configurado na tela Catraca do sistema:
        turnstile_ip: "",
        turnstile_port: "",
        // Henry: 5 libera entrada, 6 libera saida; 30 bloqueia.
        codigo_liberar_entrada: "5",
        codigo_liberar_saida: "6",
        codigo_liberar: "6", // compatibilidade com agentes/configuracoes antigas
        codigo_bloquear: "30",
        segundos_aviso: 3,
        teclado_num_lock: true,
        sko12_serial_enabled: true,
        sko12_port: "COM11",
        sko12_baud_rate: 9600,
        sko12_data_bits: 8,
        sko12_parity: "Odd",
        sko12_stop_bits: 1,
      },
      null,
      2,
    ),
  );
  dir.file(
    "iniciar-agente.bat",
    crlf(`@echo off
title Agente Catraca - ALT FITNESS
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  O Node.js nao esta instalado neste computador.
  echo  Baixe em https://nodejs.org  ^(versao LTS^), instale e abra este arquivo de novo.
  echo.
  pause
  exit /b
)
:loop
node agente-henry.js
echo O agente parou. Reiniciando em 5 segundos...
timeout /t 5 >nul
goto loop
`),
  );
  dir.file(
    "instalar-inicio-automatico.bat",
    crlf(`@echo off
cd /d "%~dp0"
set ATALHO=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Agente-ALT-FITNESS.bat
echo @echo off> "%ATALHO%"
echo start "" /min "%~dp0iniciar-agente.bat">> "%ATALHO%"
echo.
echo  Pronto! O agente vai abrir sozinho sempre que o Windows iniciar.
echo  Abrindo o agente agora...
start "" /min "%~dp0iniciar-agente.bat"
pause
`),
  );
  dir.file(
    "remover-inicio-automatico.bat",
    crlf(`@echo off
del "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Agente-ALT-FITNESS.bat"
echo Inicio automatico removido.
pause
`),
  );
  dir.file(
    "LEIA-ME.txt",
    crlf(`AGENTE LOCAL DA CATRACA - ACADEMIA ALT FITNESS
==============================================

PASSO A PASSO (computador da recepcao, Windows)

SE O AGENTE JA ESTAVA INSTALADO
1. Feche somente a janela "Agente Catraca - ALT FITNESS".
2. Extraia este pacote na mesma pasta e substitua os arquivos do programa.
3. Nao apague alunos-cache.json nem eventos-pendentes.json.
4. Execute iniciar-agente.bat para abrir a versao atualizada.

INSTALACAO NOVA
1. Instale o Node.js (gratuito): https://nodejs.org  -> botao "LTS".
2. Copie esta pasta inteira para  C:\\agente-henry-altfitness
3. De dois cliques em  instalar-inicio-automatico.bat
   (o agente abre agora e passa a abrir sozinho ao ligar o computador).
4. No sistema, abra a tela Catraca: o indicador "Agente" deve ficar verde.

A sincronizacao usa o endereco publico estavel do sistema. O endereco da previa
nao e usado pelo agente, pois bloqueia chamadas externas antes da API.

O computador precisa estar na mesma rede da catraca (${"192.168.0.229"} porta 3000).

QR TEMPORARIO
Esta versao do agente reconhece o QR temporario HMAC de 30 segundos e impede
a reutilizacao do mesmo codigo na janela. O recurso fica DESATIVADO por padrao.
So habilite na tela Catraca depois de instalar esta versao e testar a leitura.
O QR fixo atual continua funcionando.

SEM INTERNET
O agente guarda uma copia dos alunos (alunos-cache.json). Se a internet cair,
a catraca continua liberando e bloqueando normalmente; os registros ficam em
eventos-pendentes.json e sobem para o sistema quando a internet voltar.

ARQUIVOS
- config.json   endereco do sistema e codigo secreto (NAO compartilhe).
- agente.log    historico do que aconteceu (envie ao suporte em caso de problema).

GIRO DA CATRACA
Liberacoes feitas pelo computador (teclado SKO 12, QR pela webcam, botao
"Liberar catraca") usam o comando de abertura direta da Henry. No agente.log
deve aparecer "Catraca confirmou a abertura (giro liberado)".

TECLADO SMAK SKO-12 - COM11
O agente procura a biblioteca oficial sk_access.dll na propria pasta e nas
pastas de instalacao SMAK/SCA Fit, inclusive C:\\Program Files (x86)\\Smak\\SKO,
C:\\Prosistemas e C:\\SCA Fit. Assim que o agente abre, ele ativa o SKO-12 sozinho
(LED verde e digitacao), sem precisar abrir a tela Catraca: fixa a interface COM11
e chama Scroll_Enable_On, Update_Leds_On e Enable_Keyboard uma unica vez. Abrir a
tela Catraca nao reinicia a ativacao; se o LED verde estiver apagado, use o botao
"Ativar teclado SKO 12". No agente.log deve aparecer "SKO-12 ativado pela SMAK".
A leitura das teclas usa
Get_Data_Rs pela mesma biblioteca; nao abra a COM11 em outro programa ao mesmo
tempo. Parametros informados do dispositivo: 9600, 8 bits, paridade ODD,
1 stop bit, sem controle de fluxo.

Se o log mostrar "sk_access.dll nao encontrada", o HTTP 503 significa que a
biblioteca do teclado nao esta disponivel; nao e uma falha da catraca Henry.
Instale o driver SMAK fornecido com o teclado/SCA Fit ou copie a sk_access.dll
oficial para a pasta do agente. Nao baixe DLL de sites desconhecidos. Depois
execute iniciar-agente.bat ou clique em "Ativar teclado SKO 12". Quando a DLL
esta ausente, o agente pausa as tentativas para nao repetir o erro no registro.

TESTE RAPIDO
Abra no navegador deste computador:  http://localhost:${c.porta_local}/status
`),
  );
  return zip.generateAsync({ type: "blob" });
}
