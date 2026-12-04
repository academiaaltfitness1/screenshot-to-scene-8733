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
- The agent runs the SMAK SKO-12 activation (COM11) once by itself at startup, with a watchdog that restarts it only if the session died; `/sko12/ativar` restarts an active session only with `force: true` (the "Ativar teclado SKO 12" button), never when the Catraca screen opens. The DLL search must include the official `Smak\SKO` and SCA Fit install folders; a missing DLL pauses retries instead of failing every five seconds. Why: the green LED must be on as soon as the program opens, repeated Scroll_Enable_On calls can turn it back off, and a missing local dependency needs correction rather than a retry storm.
