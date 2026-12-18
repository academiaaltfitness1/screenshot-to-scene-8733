import JSZip from "jszip";
import agentSource from "@/agent/agente-henry.js.txt?raw";
import sko12RawInputSource from "@/agent/sko12-rawinput.cs?raw";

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
  dir.file("sko12-rawinput.cs", sko12RawInputSource);
  dir.file("sko12-rawinput.ps1", crlf(`param([int]$Port=3001,[string]$DeviceId="VID_03EB&PID_2421",[string]$LogPath=(Join-Path $PSScriptRoot "sko12-rawinput.log"))
$ErrorActionPreference="Stop"
try {
 $source = Get-Content -LiteralPath (Join-Path $PSScriptRoot "sko12-rawinput.cs") -Raw
 Add-Type -TypeDefinition $source -Language CSharp -ReferencedAssemblies @("System.dll","System.Windows.Forms.dll")
 [Sko12RawInput]::Run($Port,$DeviceId,$LogPath)
} catch {
 try { Add-Content -LiteralPath $LogPath -Value ("["+(Get-Date -Format s)+"] ERRO: "+$_.Exception.Message) } catch {}
 exit 1
}`));

  dir.file("musica-duck.ps1", crlf(`param([string]$Modo="abaixar")
$ErrorActionPreference="SilentlyContinue"
$stateFile = Join-Path $PSScriptRoot "musica-duck-estado.txt"
$code = @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(int dataFlow,int stateMask,out IntPtr devices); int GetDefaultAudioEndpoint(int dataFlow,int role,out IMMDevice device); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid,int clsCtx,IntPtr p,out IntPtr iface); }
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 { int GetAudioSessionEnumerator(out IAudioSessionEnumerator e); }
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator { int GetCount(out int count); int GetSession(int i,out IAudioSessionControl s); }
[Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl { int GetState(out int state); int GetDisplayName(out IntPtr name); int SetDisplayName(string name,ref Guid ctx); int GetIconPath(out IntPtr path); int SetIconPath(string path,ref Guid ctx); int GetGroupingParam(out Guid g); int SetGroupingParam(ref Guid g,ref Guid ctx); int RegisterAudioSessionNotification(IntPtr n); int UnregisterAudioSessionNotification(IntPtr n); }
[Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 { int GetState(out int state); int GetDisplayName(out IntPtr name); int SetDisplayName(string name,ref Guid ctx); int GetIconPath(out IntPtr path); int SetIconPath(string path,ref Guid ctx); int GetGroupingParam(out Guid g); int SetGroupingParam(ref Guid g,ref Guid ctx); int RegisterAudioSessionNotification(IntPtr n); int UnregisterAudioSessionNotification(IntPtr n); int GetSessionIdentifier(out IntPtr id); int GetSessionInstanceIdentifier(out IntPtr id); int GetProcessId(out uint pid); int IsSystemSoundsSession(); int SetDuckingPreference(bool optOut); }
[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume { int SetMasterVolume(float level,ref Guid ctx); int GetMasterVolume(out float level); int SetMute(bool mute,ref Guid ctx); int GetMute(out bool mute); }
public static class Duck {
  public static string Run(string modo, string state) {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    IMMDevice dev; en.GetDefaultAudioEndpoint(0,1,out dev);
    Guid iid = typeof(IAudioSessionManager2).GUID; IntPtr ptr; dev.Activate(ref iid,23,IntPtr.Zero,out ptr);
    var mgr = (IAudioSessionManager2)Marshal.GetObjectForIUnknown(ptr);
    IAudioSessionEnumerator sessions; mgr.GetAudioSessionEnumerator(out sessions);
    int count; sessions.GetCount(out count);
    var saved = new Dictionary<string,float>();
    if (modo=="voltar" && System.IO.File.Exists(state)) {
      foreach (var line in System.IO.File.ReadAllLines(state)) { var p=line.Split('='); float v; if(p.Length==2 && float.TryParse(p[1],System.Globalization.NumberStyles.Any,System.Globalization.CultureInfo.InvariantCulture,out v)) saved[p[0]]=v; }
    }
    var lines = new List<string>();
    for(int i=0;i<count;i++){
      IAudioSessionControl ctl; sessions.GetSession(i,out ctl);
      var ctl2 = ctl as IAudioSessionControl2; if(ctl2==null) continue;
      uint pid; ctl2.GetProcessId(out pid); if(pid==0) continue;
      string proc=""; try{ proc=System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.ToLower(); }catch{}
      if(!(proc.Contains("chrome")||proc.Contains("spotify")||proc.Contains("msedge"))) continue;
      var vol = ctl as ISimpleAudioVolume; if(vol==null) continue;
      Guid ctx=Guid.Empty; float cur; vol.GetMasterVolume(out cur);
      if(modo=="abaixar"){
        lines.Add(pid+"="+cur.ToString(System.Globalization.CultureInfo.InvariantCulture));
        vol.SetMasterVolume(Math.Max(0.15f, cur*0.35f), ref ctx);
      } else if(saved.ContainsKey(pid.ToString())){
        vol.SetMasterVolume(saved[pid.ToString()], ref ctx);
      }
    }
    if(modo=="abaixar") System.IO.File.WriteAllLines(state, lines.ToArray());
    return "ok";
  }
}
"@
try { Add-Type -TypeDefinition $code -Language CSharp; [Duck]::Run($Modo,$stateFile) | Out-Null } catch {}`));

dir.file("sko12-serial.ps1", crlf(`param([string]$SerialPort="COM11",[int]$Baud=9600,[string]$Parity="Odd",[int]$AgentPort=3001,[string]$LogPath=(Join-Path $PSScriptRoot "sko12-serial.log"))
$ErrorActionPreference="Stop"
function Registrar([string]$msg) {
 try { Add-Content -LiteralPath $LogPath -Value ("["+(Get-Date -Format "dd/MM/yyyy, HH:mm:ss")+"] "+$msg) } catch {}
}
# Leitura simples, como a que ja funcionava: abre UMA porta so por vez.
# ATENCAO: este script vive num template literal do TypeScript; barra
# invertida de regex (\d, \D) some na geracao e quebra o PowerShell
# (foi o erro "converter COM3" da versao 31/32). Use [0-9] e [^0-9].
# 1) Porta ja identificada pela digitacao fisica (sko12-porta.txt), a
#    preferida (COM11) ou a unica USB-serial clara: usa direto, como antes.
# 2) Se a COM11 sumiu e restaram portas sem identificacao clara (ex.:
#    COM3, COM4, COM1, COM5, COM10), procura o teclado nelas UMA POR VEZ,
#    em rodizio curto: abre uma, escuta alguns segundos e fecha antes de
#    tentar a proxima. Nunca segura varias portas nem fecha programa de
#    outro sistema. A primeira digitacao fisica (digito ou tecla verde)
#    identifica a porta certa, que fica salva em sko12-porta.txt.
# Porta ocupada por outro programa simplesmente nao abre e e pulada.
$nomes = @([System.IO.Ports.SerialPort]::GetPortNames())
$descricoes = @{}
try {
 Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Ports'" -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.Name -match 'COM[0-9]+') {
   $descricoes[$Matches[0]] = (($_.Name,$_.Description,$_.Manufacturer,$_.PNPDeviceID) -join " ")
  }
 }
} catch {}
$arquivoPorta = Join-Path $PSScriptRoot "sko12-porta.txt"
$portaSalva = ""
try { $portaSalva = (Get-Content -LiteralPath $arquivoPorta -Raw -ErrorAction SilentlyContinue).Trim().ToUpper() } catch {}
$semBluetooth = @($nomes | Where-Object { [string]$descricoes[$_] -notmatch 'Bluetooth' } | Sort-Object { [int]($_ -replace '[^0-9]','') })
$usb = @($semBluetooth | Where-Object { [string]$descricoes[$_] -match 'USB|CH340|CH341|CP210|FTDI|Prolific|Silicon Labs' })
$direta = $null
if ($portaSalva -and ($nomes -contains $portaSalva)) { $direta = $portaSalva }
elseif ($nomes -contains $SerialPort) { $direta = $SerialPort }
elseif ($usb.Count -eq 1) { $direta = $usb[0] }
$candidatas = @()
foreach ($c in @($portaSalva,$SerialPort) + $usb + $semBluetooth) {
 if ($c -and ($nomes -contains $c) -and ($candidatas -notcontains $c)) { $candidatas += $c }
}
if ($candidatas.Count -eq 0) {
 Registrar ("Nenhuma porta serial no Windows. Confira o cabo USB do SKO-12.")
 Write-Output ("SKO12_SERIAL_SEM_PORTA: nenhuma porta serial (COM no Windows: "+($(if ($nomes.Count) { $nomes -join "," } else { "nenhuma" }))+")")
 exit 1
}
$script:buffer = ""
$script:ultimo = Get-Date
$script:escolhida = $null
function ProcessarByte([int]$b) {
 $script:ultimo = Get-Date
 $hex = "{0:X2}" -f $b
 $chr = if ($b -ge 32 -and $b -le 126) { [char]$b } else { "." }
 Registrar ("Byte recebido na "+$script:escolhida+": 0x"+$hex+" ("+$b+") '"+$chr+"'")
 if ($b -ge 48 -and $b -le 57) { $script:buffer += [char]$b }
 elseif ($b -eq 13 -or $b -eq 10 -or $chr -eq "#" -or $chr -eq "E") {
  if ($script:buffer.Length -gt 0) {
   Registrar ("Confirmacao recebida na "+$script:escolhida+" (tecla verde, byte 0x"+$hex+"). Matricula digitada.")
   try { Invoke-RestMethod -Uri ("http://127.0.0.1:"+$AgentPort+"/identificar") -Method Post -ContentType "application/json" -Body (@{credential=$script:buffer;source="sko12-serial"} | ConvertTo-Json) | Out-Null } catch { Registrar ("Falha ao enviar ao agente: "+$_.Exception.Message) }
   $script:buffer = ""
  }
 }
 elseif ($chr -eq "*" -or $b -eq 8 -or $b -eq 27) { $script:buffer = ""; Registrar ("Buffer limpo pela tecla de correcao.") }
}
function AbrirPorta([string]$nome) {
 $sp = New-Object System.IO.Ports.SerialPort($nome,$Baud,[System.IO.Ports.Parity]::$Parity,8,[System.IO.Ports.StopBits]::One)
 $sp.DtrEnable = $true
 $sp.RtsEnable = $true
 $sp.ReadTimeout = 500
 $sp.Open()
 return $sp
}
$porta = $null
if ($direta) {
 try {
  $porta = AbrirPorta $direta
  $script:escolhida = $direta
  Registrar ("Porta "+$direta+" aberta direto (salva, preferida ou unica USB-serial clara). "+[string]$descricoes[$direta])
 } catch {
  Registrar ("Porta direta "+$direta+" nao abriu ("+$_.Exception.Message+"); procurando nas outras, uma por vez.")
  $porta = $null
 }
}
if (-not $porta) {
 Registrar ("Procurando o teclado uma porta por vez, nesta ordem: "+($candidatas -join ", ")+". Digite a matricula no teclado fisico e aperte a tecla verde para identificar a porta.")
 Write-Output ("SKO12_SERIAL_PROCURANDO "+($candidatas -join ","))
 while (-not $porta) {
  foreach ($c in $candidatas) {
   $tentativa = $null
   try { $tentativa = AbrirPorta $c } catch {
    Registrar ("Porta "+$c+" nao abriu, pulando sem segurar nada: "+$_.Exception.Message)
    continue
   }
   Registrar ("Escutando a "+$c+" por alguns segundos, esperando digitacao no teclado fisico.")
   $limite = (Get-Date).AddSeconds(12)
   $achou = $false
   while ((Get-Date) -lt $limite -and -not $achou) {
    if ($tentativa.BytesToRead -gt 0) {
     $b = $tentativa.ReadByte()
     if (($b -ge 48 -and $b -le 57) -or $b -eq 13 -or $b -eq 10 -or $b -eq 35) {
      $script:escolhida = $c
      $porta = $tentativa
      $achou = $true
      try { Set-Content -LiteralPath $arquivoPorta -Value $c -Encoding ASCII } catch {}
      Registrar ("Teclado identificado pela digitacao fisica na "+$c+"; porta salva em sko12-porta.txt.")
      Write-Output ("SKO12_SERIAL_IDENTIFICADO "+$c)
      ProcessarByte $b
     } else {
      Registrar ("Byte ignorado na "+$c+" durante a procura (nao e digito nem tecla verde): "+$b)
     }
    } else { Start-Sleep -Milliseconds 30 }
   }
   if (-not $achou) {
    try { $tentativa.Close() } catch {}
    Registrar ("Nada digitado na "+$c+"; fechada e tentando a proxima.")
   }
   if ($porta) { break }
  }
  if (-not $porta) {
   Registrar ("Rodizio completo sem digitacao; recomecando a procura. Confira o cabo USB e digite no teclado fisico.")
   Write-Output ("SKO12_SERIAL_PROCURANDO "+($candidatas -join ","))
  }
 }
}
Registrar ("SKO-12 serial aberto em "+$script:escolhida+" "+$Baud+" bps paridade "+$Parity+".")
Write-Output ("SKO12_SERIAL_ABERTO "+$script:escolhida)
try {
 while ($porta.IsOpen) {
  $leu = $false
  while ($porta.BytesToRead -gt 0) {
   $leu = $true
   ProcessarByte ($porta.ReadByte())
  }
  # Sem envio automatico por tempo: so a tecla verde de confirmacao envia.
  if ($script:buffer.Length -gt 0 -and ((Get-Date)-$script:ultimo).TotalMilliseconds -gt 20000) {
   Registrar ("Digitacao abandonada limpa sem confirmacao (tecla verde nao apertada).")
   $script:buffer = ""
  }
  if (-not $leu) { Start-Sleep -Milliseconds 30 }
 }
 Registrar ("ERRO serial: a porta "+$script:escolhida+" fechou.")
 Write-Output ("SKO12_SERIAL_SEM_PORTA: a porta "+$script:escolhida+" fechou")
 exit 1
} catch {
 Registrar ("ERRO serial: "+$_.Exception.Message)
 Write-Output ("SKO12_SERIAL_ERRO: "+$_.Exception.Message)
 exit 1
} finally {
 try { if ($porta.IsOpen) { $porta.Close() } } catch {}
}`));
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
        sko12_hid_device: "VID_03EB&PID_2421",
        sko12_exe_path: "C:\\PROSISTEMAS\\SCA\\scaTeclado.exe",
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
cd /d "%~dp0"
rem Fecha copias antigas do agente ALT FITNESS (outra pasta ou inicio automatico),
rem para que a versao desta pasta seja a unica aberta. Nao fecha nenhum outro programa.
rem Encerra copias antigas DO PROPRIO agente (node agente-henry.js em qualquer
rem pasta, inclusive aninhada) e leitores SKO-12 orfaos, para a versao desta
rem pasta ser a unica aberta e nenhuma copia antiga segurar a porta 3001 nem
rem as portas seriais. Nao fecha nenhum programa do SCA.
powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*agente-henry.js*') -or ($_.Name -eq 'powershell.exe' -and ($_.CommandLine -like '*sko12-serial.ps1*' -or $_.CommandLine -like '*sko12-rawinput.ps1*')) -or ($_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*iniciar-agente.bat*' -and $_.ProcessId -ne (Get-CimInstance Win32_Process -Filter \"ProcessId=$PID\").ParentProcessId) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>nul
timeout /t 1 >nul
taskkill /f /im cmd.exe /fi "WINDOWTITLE eq Agente Catraca - ALT FITNESS*" >nul 2>nul
taskkill /f /im cmd.exe /fi "WINDOWTITLE eq Administrador: Agente Catraca - ALT FITNESS*" >nul 2>nul
taskkill /f /im cmd.exe /fi "WINDOWTITLE eq Administrator: Agente Catraca - ALT FITNESS*" >nul 2>nul
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:"127.0.0.1:3001 " ^| findstr LISTENING') do (
  tasklist /fi "PID eq %%p" | find /i "node.exe" >nul && taskkill /f /pid %%p >nul 2>nul
)
rem Fecha capturadores SKO-12 orfaos de aberturas anteriores do agente.
rem O capturador roda em powershell.exe e sobrevivia ao fechamento do agente,
rem acumulando copias a cada reinicio. Filtro restrito ao sko12-rawinput.ps1
rem do ALT FITNESS: nenhum outro programa e fechado.
powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*sko12-rawinput.ps1*' -or $_.CommandLine -like '*sko12-serial.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>nul
rem O leitor serial orfao segurava a COM11 e fazia o agente novo entrar em
rem loop "leitor encerrou (codigo 1)". Por isso ele tambem e fechado aqui.
title Agente Catraca - ALT FITNESS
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
1. Extraia este pacote na MESMA pasta onde o agente ja esta instalado
   (normalmente C:\\agente-henry-altfitness) e substitua os arquivos do programa.
   Se extrair em outra pasta, o inicio automatico do Windows continua abrindo a versao antiga.
2. Nao apague alunos-cache.json nem eventos-pendentes.json.
3. Execute iniciar-agente.bat: ele fecha sozinho qualquer copia antiga do agente
   e abre a versao atualizada. A primeira linha do agente.log mostra a versao.
4. Se a tela Catraca avisar "agente antigo", a copia aberta ainda nao e esta.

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

TECLADO SMAK SKO-12
As matriculas sao capturadas em segundo plano de duas formas complementares:
1. Windows Raw Input, filtrando somente a interface HID VID_03EB&PID_2421
   (o teclado do computador nao entra na captura).
2. teclas injetadas pelo scaTeclado.exe (teclado serial/COM11: o programa do
   SCA le a porta e digita no Windows). Um gancho de teclado apenas observa
   essas teclas injetadas, sem bloquear nem alterar nenhuma tecla.
Nos dois casos a captura nao toma foco, nao bloqueia as teclas e nao
abre/assume a COM11; o SCA Fit continua recebendo os eventos normalmente,
sem nenhuma alteracao nele. Ao pressionar Enter, a matricula e enviada ao
agente local e validada na lista sincronizada do ALT FITNESS (com ou sem
zeros a esquerda). Assim o mesmo teclado reconhece os cadastros do SCA Fit
e os do ALT FITNESS. Se a mesma digitacao chegar tambem pela tela Catraca
em primeiro plano, o agente responde sem liberar/registrar duas vezes.
Na inicializacao, o arquivo sko12-rawinput.log registra os dispositivos Raw
Input encontrados e marca os identificadores compativeis; cada leitura
capturada tambem registra a origem (HID ou teclas injetadas).
O LED verde do SKO-12 e ligado pelo programa original do SCA:
C:\\PROSISTEMAS\\SCA\\scaTeclado.exe
Assim que o agente abre, ele confere se esse programa ja esta em execucao.
Se ja estiver (aberto pelo SCA Fit, por exemplo), o agente nao mexe nele.
Se nao estiver, o agente abre uma unica copia, a partir da pasta do SCA.
O agente nunca fecha nem reinicia o scaTeclado.exe, nao usa sk_access.dll e
nao abre a COM11 por conta propria. A cada 15 segundos e a cada acesso ele
confere se o programa continua aberto.

No agente.log deve aparecer uma destas linhas:
- "scaTeclado.exe iniciado pelo agente"
- "scaTeclado.exe ja estava aberto"
Se aparecer "scaTeclado.exe nao encontrado", confira o caminho acima (ou ajuste
"sko12_exe_path" no config.json). Se aparecer "Sem permissao", execute
iniciar-agente.bat como administrador.

TESTE RAPIDO
Abra no navegador deste computador:  http://localhost:${c.porta_local}/status
`),
  );
  return zip.generateAsync({ type: "blob" });
}

/** Versao do agente que abre o scaTeclado.exe do SCA; igual ao AGENT_BUILD do agente-henry.js. */
export const AGENT_BUILD = "sko12-serial-33";

function agentBuildNumber(build: unknown): number | null {
  if (typeof build !== "string") return null;
  const match = build.match(/sko12-serial-(\d+)$/);
  return match ? Number(match[1]) : null;
}

/**
 * So e antigo quem nao informa a versao ou informa numero MENOR que o atual.
 * Agente mais novo que o site publicado (ex.: baixou o 31 antes de publicar)
 * NAO e antigo: a comparacao exata antiga acusava versao antiga justamente
 * quando ele acabava de baixar a mais nova.
 */
export function isOutdatedAgent(response: { build?: unknown }): boolean {
  const running = agentBuildNumber(response.build);
  const expected = agentBuildNumber(AGENT_BUILD);
  if (running === null || expected === null) return response.build !== AGENT_BUILD;
  return running < expected;
}

export function outdatedAgentMessage(response: { build?: unknown }): string {
  const running = typeof response.build === "string" && response.build ? response.build : "sem versão informada";
  return (
    `O agente aberto na recepção é o ${running}, mais antigo que o ${AGENT_BUILD} deste site. ` +
    "Confira na janela preta a linha “Agente ALT FITNESS versao ...”: se ela mostrar a versão antiga, " +
    "feche todas as janelas pretas do agente, extraia o Agente Local baixado na mesma pasta (sem apagar " +
    "alunos-cache.json nem eventos-pendentes.json) e abra só o iniciar-agente.bat novo: ele encerra " +
    "cópias antigas do próprio agente sozinho."
  );
}

export const OUTDATED_AGENT_MESSAGE = outdatedAgentMessage({});
