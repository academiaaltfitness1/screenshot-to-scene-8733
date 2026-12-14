using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// Captura em segundo plano da matricula digitada no teclado SMAK SKO-12,
// sem tomar foco, sem bloquear teclas e sem abrir a porta serial (COM11).
// O SCA Fit continua recebendo a digitacao normalmente, sem alteracao.
//
// Duas vias complementares, porque o SKO-12 pode estar em modos diferentes:
//  1. Modo HID: o teclado aparece como interface HID do Windows e as teclas
//     chegam por Raw Input (WM_INPUT), filtradas pelo VID/PID configurado.
//  2. Modo serial (COM11): quem le o teclado e o scaTeclado.exe do SCA, que
//     digita a matricula no Windows injetando teclas (SendInput). Essas
//     teclas nao tem dispositivo HID, entao o Raw Input nao as ve. Um gancho
//     WH_KEYBOARD_LL apenas observa as teclas marcadas como injetadas
//     (LLKHF_INJECTED) e sempre repassa o evento (CallNextHookEx): nada e
//     bloqueado, atrasado ou alterado para o SCA Fit nem para outros
//     programas. Teclas do teclado fisico da recepcao nao sao injetadas e
//     nao entram nesta via.
public sealed class Sko12RawInput : NativeWindow
{
    const int WM_INPUT = 0x00FF;
    const uint RID_INPUT = 0x10000003, RIDI_DEVICENAME = 0x20000007, RIDEV_INPUTSINK = 0x100, RIM_TYPEKEYBOARD = 1;
    const ushort RI_KEY_BREAK = 1;

    const int WH_KEYBOARD_LL = 13;
    const int WM_KEYDOWN = 0x0100, WM_SYSKEYDOWN = 0x0104;
    const uint LLKHF_LOWER_IL_INJECTED = 0x00000002, LLKHF_INJECTED = 0x00000010;

    static string[] deviceFilters;
    static string logPath, endpoint;
    static readonly object logLock = new object(), bufferLock = new object();
    static readonly StringBuilder digits = new StringBuilder();
    static readonly StringBuilder injectedDigits = new StringBuilder();
    static readonly Dictionary<string, StringBuilder> diagnosticDigits = new Dictionary<string, StringBuilder>();
    static DateTime lastKey = DateTime.MinValue;
    static DateTime injectedLastKey = DateTime.MinValue;
    static string lastSentValue = "";
    static DateTime lastSentAt = DateTime.MinValue;

    delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
    static HookProc hookProc;
    static IntPtr hookHandle = IntPtr.Zero;

    [StructLayout(LayoutKind.Sequential)]
    struct RAWINPUTDEVICE { public ushort usUsagePage, usUsage; public uint dwFlags; public IntPtr hwndTarget; }
    [StructLayout(LayoutKind.Sequential)]
    struct RAWINPUTDEVICELIST { public IntPtr hDevice; public uint dwType; }
    [StructLayout(LayoutKind.Sequential)]
    struct RAWINPUTHEADER { public uint dwType, dwSize; public IntPtr hDevice; public UIntPtr wParam; }
    [StructLayout(LayoutKind.Sequential)]
    struct RAWKEYBOARD { public ushort MakeCode, Flags, Reserved, VKey; public uint Message, ExtraInformation; }
    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT { public uint vkCode, scanCode, flags, time; public IntPtr dwExtraInfo; }

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool RegisterRawInputDevices(ref RAWINPUTDEVICE d, uint count, uint size);
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint GetRawInputDeviceList(IntPtr list, ref uint count, uint size);
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint GetRawInputData(IntPtr h, uint cmd, IntPtr data, ref uint size, uint headerSize);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern uint GetRawInputDeviceInfo(IntPtr h, uint cmd, StringBuilder data, ref uint size);
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")]
    static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr GetModuleHandle(string lpModuleName);

    Sko12RawInput()
    {
        CreateHandle(new CreateParams { Caption = "ALT FITNESS SKO12 Raw Input" });
        RAWINPUTDEVICE d = new RAWINPUTDEVICE { usUsagePage = 1, usUsage = 6, dwFlags = RIDEV_INPUTSINK, hwndTarget = Handle };
        if (!RegisterRawInputDevices(ref d, 1, (uint)Marshal.SizeOf(typeof(RAWINPUTDEVICE))))
            throw new InvalidOperationException("RegisterRawInputDevices: " + Marshal.GetLastWin32Error());
    }

    public static void Run(int port, string filter, string log)
    {
        deviceFilters = (filter ?? "VID_C0F4&PID_01F5;VID_03EB&PID_2421").Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
        for (int i = 0; i < deviceFilters.Length; i++) deviceFilters[i] = deviceFilters[i].Trim().ToUpperInvariant();
        logPath = log;
        endpoint = "http://127.0.0.1:" + port + "/identificar";
        new Sko12RawInput();
        WriteLog("Raw Input ativo; filtros HID " + String.Join("; ", deviceFilters) + ". Nenhuma porta serial foi aberta; COM11 permanece intocada.");
        LogInputDevices();
        InstallInjectedKeyHook();
        try { Application.Run(); }
        finally { if (hookHandle != IntPtr.Zero) UnhookWindowsHookEx(hookHandle); }
    }

    // Via 2 (serial): observa somente teclas injetadas por outro programa
    // (o scaTeclado.exe do SCA). Nunca bloqueia: sempre CallNextHookEx.
    static void InstallInjectedKeyHook()
    {
        hookProc = HookCallback;
        hookHandle = SetWindowsHookEx(WH_KEYBOARD_LL, hookProc, GetModuleHandle(null), 0);
        if (hookHandle == IntPtr.Zero)
            WriteLog("Nao foi possivel instalar o observador de teclas injetadas do scaTeclado.exe: " + Marshal.GetLastWin32Error() + ". A captura HID continua ativa.");
        else
            WriteLog("Observador de teclas injetadas ativo (modo serial do SKO-12 via scaTeclado.exe). Nenhuma tecla e bloqueada; o SCA Fit continua recebendo tudo normalmente.");
    }

    static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        try
        {
            int message = wParam.ToInt32();
            if (nCode >= 0 && (message == WM_KEYDOWN || message == WM_SYSKEYDOWN))
            {
                KBDLLHOOKSTRUCT k = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
                bool injected = (k.flags & (LLKHF_INJECTED | LLKHF_LOWER_IL_INJECTED)) != 0;
                if (injected)
                {
                    // Diagnostico (rawinput-7): registra cada tecla injetada,
                    // mesmo as que nao viram digito, para identificar codigos
                    // inesperados (ex.: o "0" do SKO-12) em um unico teste.
                    WriteLog("Diagnostico tecla injetada: vk=" + k.vkCode + " scan=" + k.scanCode + " flags=" + k.flags + ".");
                    ProcessKey((int)k.vkCode, injectedDigits, ref injectedLastKey, "teclas injetadas pelo scaTeclado.exe (serial)");
                }
            }
        }
        catch (Exception ex) { WriteLog("Erro no observador de teclas injetadas: " + ex.Message); }
        return CallNextHookEx(hookHandle, nCode, wParam, lParam);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_INPUT) ProcessInput(m.LParam);
        base.WndProc(ref m);
    }

    static string DeviceName(IntPtr h)
    {
        uint n = 0;
        GetRawInputDeviceInfo(h, RIDI_DEVICENAME, null, ref n);
        if (n == 0) return "";
        StringBuilder b = new StringBuilder((int)n + 2);
        uint r = GetRawInputDeviceInfo(h, RIDI_DEVICENAME, b, ref n);
        return r == UInt32.MaxValue ? "" : b.ToString();
    }

    static void LogInputDevices()
    {
        uint count = 0;
        uint itemSize = (uint)Marshal.SizeOf(typeof(RAWINPUTDEVICELIST));
        uint first = GetRawInputDeviceList(IntPtr.Zero, ref count, itemSize);
        if (first == UInt32.MaxValue || count == 0)
        {
            WriteLog("Nao foi possivel enumerar dispositivos Raw Input: " + Marshal.GetLastWin32Error());
            return;
        }
        IntPtr list = Marshal.AllocHGlobal((int)(count * itemSize));
        try
        {
            uint actual = GetRawInputDeviceList(list, ref count, itemSize);
            if (actual == UInt32.MaxValue)
            {
                WriteLog("Falha ao listar dispositivos Raw Input: " + Marshal.GetLastWin32Error());
                return;
            }
            for (int i = 0; i < actual; i++)
            {
                RAWINPUTDEVICELIST item = (RAWINPUTDEVICELIST)Marshal.PtrToStructure(new IntPtr(list.ToInt64() + i * itemSize), typeof(RAWINPUTDEVICELIST));
                string name = DeviceName(item.hDevice);
                WriteLog("Dispositivo Raw Input tipo " + item.dwType + ": " + name + (MatchesDevice(name) ? " [FILTRO SKO12]" : ""));
            }
        }
        finally { Marshal.FreeHGlobal(list); }
    }

    static bool MatchesDevice(string name)
    {
        string upper = (name ?? "").ToUpperInvariant();
        foreach (string filter in deviceFilters)
        {
            if (filter.Length > 0 && upper.IndexOf(filter, StringComparison.OrdinalIgnoreCase) >= 0) return true;
        }
        return false;
    }

    // Acumula digitos e, no Enter, envia a matricula ao agente local.
    // Compartilhado pelas vias HID e injetada, com buffers separados.
    static void ProcessKey(int vk, StringBuilder buffer, ref DateTime last, string origin)
    {
        char d = '\0';
        if (vk >= 0x30 && vk <= 0x39) d = (char)vk;
        else if (vk >= 0x60 && vk <= 0x69) d = (char)('0' + vk - 0x60);
        if (d != '\0')
        {
            lock (bufferLock)
            {
                if ((DateTime.UtcNow - last).TotalSeconds > 8)
                {
                    // Diagnostico (rawinput-7): o descarte por pausa maior
                    // que 8s entre digitos era silencioso; agora fica no log.
                    if (buffer.Length > 0) WriteLog("Diagnostico: buffer \"" + buffer.ToString() + "\" descartado por pausa maior que 8s entre digitos (" + origin + ").");
                    buffer.Length = 0;
                }
                if (buffer.Length < 20) buffer.Append(d);
                last = DateTime.UtcNow;
            }
            return;
        }
        if (vk == 8)
        {
            lock (bufferLock)
            {
                if (buffer.Length > 0) buffer.Length--;
                last = DateTime.UtcNow;
            }
            return;
        }
        if (vk == 13 || vk == 0x6C)
        {
            string value;
            lock (bufferLock)
            {
                value = buffer.ToString();
                buffer.Length = 0;
                last = DateTime.MinValue;
            }
            if (value.Length > 0)
            {
                WriteLog("Leitura capturada (" + origin + "): " + value);
                ThreadPool.QueueUserWorkItem(delegate { SendCredential(value); });
            }
        }
    }

    static void ProcessInput(IntPtr handle)
    {
        uint size = 0, hs = (uint)Marshal.SizeOf(typeof(RAWINPUTHEADER));
        if (GetRawInputData(handle, RID_INPUT, IntPtr.Zero, ref size, hs) == UInt32.MaxValue || size < hs) return;
        IntPtr data = Marshal.AllocHGlobal((int)size);
        try
        {
            if (GetRawInputData(handle, RID_INPUT, data, ref size, hs) != size) return;
            RAWINPUTHEADER h = (RAWINPUTHEADER)Marshal.PtrToStructure(data, typeof(RAWINPUTHEADER));
            if (h.dwType != RIM_TYPEKEYBOARD) return;
            string deviceName = DeviceName(h.hDevice);
            RAWKEYBOARD k = (RAWKEYBOARD)Marshal.PtrToStructure(new IntPtr(data.ToInt64() + hs), typeof(RAWKEYBOARD));
            if ((k.Flags & RI_KEY_BREAK) != 0) return;
            if (MatchesDevice(deviceName))
            {
                // Diagnostico (rawinput-7): registra cada tecla do SKO-12,
                // mesmo as que nao viram digito, para identificar codigos
                // inesperados (ex.: o "0" do SKO-12) em um unico teste.
                WriteLog("Diagnostico tecla SKO12 HID: vk=" + k.VKey + " make=" + k.MakeCode + " flags=" + k.Flags + ".");
                ProcessKey(k.VKey, digits, ref lastKey, "HID " + deviceName);
            }
            else
            {
                // Diagnostico: registra (sem enviar) sequencias numericas de
                // outros teclados, para identificar o dispositivo real do
                // SKO-12 caso o VID/PID dele nao esteja no filtro.
                lock (bufferLock)
                {
                    StringBuilder buffer;
                    if (!diagnosticDigits.TryGetValue(deviceName, out buffer))
                    {
                        buffer = new StringBuilder();
                        diagnosticDigits[deviceName] = buffer;
                    }
                    int vk = k.VKey;
                    char d = '\0';
                    if (vk >= 0x30 && vk <= 0x39) d = (char)vk;
                    else if (vk >= 0x60 && vk <= 0x69) d = (char)('0' + vk - 0x60);
                    if (d != '\0') { if (buffer.Length < 20) buffer.Append(d); }
                    else if (vk == 8) { if (buffer.Length > 0) buffer.Length--; }
                    else if (vk == 13 || vk == 0x6C)
                    {
                        if (buffer.Length > 0)
                            WriteLog("Diagnostico: sequencia de " + buffer.Length + " digitos de dispositivo fora do filtro SKO12 (" + deviceName + ") nao enviada ao ALT FITNESS.");
                        buffer.Length = 0;
                    }
                }
            }
        }
        catch (Exception ex) { WriteLog("Erro Raw Input: " + ex.Message); }
        finally { Marshal.FreeHGlobal(data); }
    }

    static void SendCredential(string value)
    {
        lock (bufferLock)
        {
            // A mesma digitacao nao e enviada duas vezes se as duas vias
            // (HID e injetada) a capturarem quase ao mesmo tempo.
            if (value == lastSentValue && (DateTime.UtcNow - lastSentAt).TotalSeconds < 3)
            {
                WriteLog("Matricula " + value + " repetida em menos de 3s; envio duplicado suprimido.");
                return;
            }
            lastSentValue = value;
            lastSentAt = DateTime.UtcNow;
        }
        try
        {
            char q = (char)34;
            string json = "{" + q + "credential" + q + ":" + q + value + q + "," + q + "source" + q + ":" + q + "sko12" + q + "}";
            byte[] body = Encoding.UTF8.GetBytes(json);
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(endpoint);
            req.Method = "POST";
            req.ContentType = "application/json";
            req.ContentLength = body.Length;
            req.Timeout = 5000;
            req.ReadWriteTimeout = 5000;
            using (Stream s = req.GetRequestStream()) s.Write(body, 0, body.Length);
            using (HttpWebResponse r = (HttpWebResponse)req.GetResponse())
            using (StreamReader reader = new StreamReader(r.GetResponseStream()))
                WriteLog("Matricula " + value + " enviada ao ALT FITNESS: HTTP " + (int)r.StatusCode + " " + reader.ReadToEnd());
        }
        catch (WebException ex)
        {
            string msg = ex.Message;
            try
            {
                using (HttpWebResponse r = (HttpWebResponse)ex.Response)
                using (StreamReader reader = new StreamReader(r.GetResponseStream()))
                    msg = "HTTP " + (int)r.StatusCode + " " + reader.ReadToEnd();
            }
            catch { }
            WriteLog("Falha ao enviar matricula " + value + ": " + msg);
        }
        catch (Exception ex) { WriteLog("Falha ao enviar matricula: " + ex.Message); }
    }

    static void WriteLog(string s)
    {
        try { lock (logLock) File.AppendAllText(logPath, "[" + DateTime.Now.ToString("s") + "] " + s + Environment.NewLine); }
        catch { }
    }
}
