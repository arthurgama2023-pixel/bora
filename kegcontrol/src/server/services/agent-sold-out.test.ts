import { describe, expect, it } from "vitest";
import { isSoldOutDateText, runTool } from "./agent";

describe("isSoldOutDateText — 12, 13, 24, 25, 30 e 31/12 esgotados", () => {
  it("detecta 24 e 25/12 em vários formatos", () => {
    for (const s of ["24/12", "25/12", "25/12/2026", "2026-12-24", "natal", "véspera de natal", "24 de dezembro", "dia 25 de dez", "30/12", "31/12", "2026-12-31", "ano novo", "réveillon", "reveillon", "virada do ano", "12/12", "13/12", "2026-12-12", "13 de dezembro"]) {
      expect(isSoldOutDateText(s), s).toBe(true);
    }
  });

  it("NÃO pega outras datas", () => {
    for (const s of ["11/12", "14/12", "23/12", "26/12", "29/12", "01/01", "rua 24, número 25", ""]) {
      expect(isSoldOutDateText(s), s).toBe(false);
    }
    expect(isSoldOutDateText(null)).toBe(false);
    expect(isSoldOutDateText(undefined)).toBe(false);
  });
});

describe("runTool — datas esgotadas", () => {
  it("finalizar_pedido recusa 24/12 antes de qualquer acesso ao banco", async () => {
    const out = JSON.parse(await runTool("c1", "finalizar_pedido", { data_entrega: "24/12" }));
    expect(out.ok).toBe(false);
    expect(out.motivo).toContain("ESGOTADOS");
    expect(out.motivo).not.toMatch(/equipe .*assume/);
  });

  it("finalizar_pedido recusa 30/12 como esgotado (sem passar pra equipe)", async () => {
    const out = JSON.parse(await runTool("c1", "finalizar_pedido", { data_entrega: "30/12" }));
    expect(out.ok).toBe(false);
    expect(out.motivo).toContain("ESGOTADOS");
    expect(out.motivo).not.toMatch(/equipe .*assume/);
  });

  it("atualizar_dados_pedido devolve o aviso cedo", async () => {
    const out = JSON.parse(await runTool("c1", "atualizar_dados_pedido", { data_entrega: "25/12" }));
    expect(out.ok).toBe(true);
    expect(out.aviso).toContain("ESGOTADOS");
  });
});
