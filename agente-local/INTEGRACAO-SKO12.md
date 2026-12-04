# Integração do utilitário SKO-12 no agente Windows

O módulo `sko12-keyboard.js` foi adicionado para iniciar o executável indicado pelo responsável da recepção:

`C:\\PROSISTEMAS\\SCA\\scaTeclado.exe`

## Como integrar ao agente principal

No início do arquivo principal, junto aos `require`:

```js
var { createSko12Keeper } = require("./sko12-keyboard");
var sko12Keeper = createSko12Keeper(log);
```

Depois que a função `log()` estiver declarada e antes do início normal da rotina do agente:

```js
sko12Keeper.ensureActive("inicio_agente");
```

No início do tratamento de um pedido válido recebido da Henry (depois de confirmar que a mensagem é um pedido de acesso, evento `0`):

```js
sko12Keeper.ensureActive("evento_henry");
```

Também pode ser chamado no fluxo de validação/liberação iniciado pelo computador, antes do comando de liberação:

```js
sko12Keeper.ensureActive("validacao_computador");
```

## Proteções e limites

- Antes de iniciar, consulta `tasklist.exe`; se encontrar qualquer processo chamado `scaTeclado.exe`, não abre outro. Essa verificação é intencionalmente conservadora para não disputar o teclado com o SCA Fit.
- Chamadas simultâneas compartilham a mesma verificação; há intervalo mínimo entre novas tentativas.
- O módulo não encerra processos, não altera o SCA Fit e não abre a COM11 diretamente.
- O log confirma apenas que o processo foi localizado/iniciado. Não confirma eletricamente que o LED verde acendeu.
- Se o executável não existir ou não puder ser iniciado, o evento é registrado no log. Verifique se o caminho existe exatamente como configurado e se a conta do Windows tem permissão.
- A integração ainda precisa ser inserida no arquivo principal que roda na recepção. O fonte completo desse agente não está versionado no repositório web atual; por isso este módulo é entregue separado e não substitui sozinho o agente instalado.
