import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Regressão 19/12/2026: signedIn começa null ("ainda conferindo a sessão")
// e era passado direto ao enabled das consultas. O React Query só aceita
// sim/não e derrubava a abertura inteira em "Esta página não carregou",
// no celular e no computador da recepção, mesmo publicado e atualizado.
describe("ALT Aluno abertura", () => {
  it("abre /aluno sem cair na tela de erro", async () => {
    const router = createRouter({
      routeTree,
      context: { queryClient: new QueryClient() },
      history: createMemoryHistory({ initialEntries: ["/aluno"] }),
    });
    render(<RouterProvider router={router} />);

    // Abertura do tubarão: toque pula, como no aparelho do aluno.
    await waitFor(() => expect(document.body.textContent).toContain("Seu treino, sua evolução"), { timeout: 8000 });
    const splash = document.querySelector("main");
    if (splash) fireEvent.click(splash);

    await waitFor(() => {
      const text = document.body.textContent ?? "";
      expect(text).not.toContain("Esta página não carregou");
      expect(text).toMatch(/matrícula|Entrando no seu aplicativo/i);
    }, { timeout: 10000 });
  }, 25000);
});
