<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Henry turnstile (local agent)
- Computer-initiated releases (SKO 12, webcam QR, facial, remote button) send Henry command 4 with direction `}1`; replies to the turnstile's own access request send command 6 on the request's index. Why: command 6 without a pending request only updates the display and the turnstile never turns.
- The agent turns Num Lock on at start on Windows (`teclado_num_lock`), and the Catraca screen accepts numpad codes even with Num Lock off. Why: the SKO 12 keypad sends arrows instead of digits with its light off.
- The agent reports `AGENT_BUILD` (mirrored in `src/lib/agent-package.ts`) in its local responses, the Catraca screen treats a missing or different build as an outdated agent, and `iniciar-agente.bat` closes older ALT agent windows and the node process on port 3001 before starting. Why: an old copy kept answering on the port (startup shortcut or another folder) and showed errors the current agent no longer has.
- SKO-12 dual recognition: the helper captures the typed matricula in the background both from the physical HID interface (Raw Input, VID/PID filter) and from keystrokes injected by `scaTeclado.exe` (serial/COM11 mode, `WH_KEYBOARD_LL` observing only `LLKHF_INJECTED` events, never blocking keys), so SCA Fit keeps receiving typing unchanged while ALT FITNESS validates its own students (matricula compared ignoring leading zeros). The agent dedupes the same credential arriving via background capture and the focused Catraca screen within 3s. Why: with only the HID filter, a serial-mode keypad lit the LED and was recognized by SCA but never reached ALT FITNESS.
- The SKO-12 keypad is activated only by SCA's own `scaTeclado.exe` (path in `sko12_exe_path`): the agent checks `tasklist`, spawns one detached copy from the SCA folder if none runs, re-checks on a watchdog and on each access event, and never kills or restarts it; `/sko12/ativar` with `force: true` only clears a paused retry. No `sk_access.dll`, no agent-side COM11 access. Why: the DLL does not exist on the reception PC, the exe is the proven way to light the green LED, and SCA Fit shares that process.
