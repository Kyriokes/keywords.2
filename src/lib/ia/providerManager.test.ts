import { describe, expect, it, vi } from "vitest";

// El manager carga el histórico de la base al crearse: acá arranca vacío.
vi.mock("@/lib/prisma", () => ({
  default: { providerStats: { groupBy: vi.fn().mockResolvedValue([]) } },
}));

import { providerManager } from "./providerManager";

describe("providerManager.reportPing", () => {
  it("un ping fallido pausa al proveedor, guarda el error y no toca el score", () => {
    providerManager.reportPing("groq", { ok: false, error: "model not found" });

    const state = providerManager.getStats("groq");
    expect(state.cooldownUntil).toBeGreaterThan(Date.now());
    expect(state.lastError).toBe("model not found");
    expect(state.lastErrorAt).not.toBeNull();
    expect(state.totalErrors).toBe(1);
    expect(state.score).toBe(100);
  });

  it("mientras está pausado el router no lo elige", () => {
    for (let i = 0; i < 20; i++) {
      expect(providerManager.selectProvider(["groq", "gemini"])).toBe("gemini");
    }
  });

  it("un ping exitoso lo vuelve a poner en rotación", () => {
    providerManager.reportPing("groq", { ok: true });

    const state = providerManager.getStats("groq");
    expect(state.cooldownUntil).toBeNull();
    expect(state.lastOkAt).not.toBeNull();
  });
});

describe("providerManager.reportFailure", () => {
  it("guarda el mensaje del error real y penaliza el score", () => {
    providerManager.reportFailure("cerebras", "404 model llama3.1-8b does not exist");

    const state = providerManager.getStats("cerebras");
    expect(state.lastError).toBe("404 model llama3.1-8b does not exist");
    expect(state.cooldownUntil).toBeGreaterThan(Date.now());
    expect(state.score).toBe(70);
  });
});

describe("providerManager.reportTimeout", () => {
  it("un único timeout no pausa al proveedor ni le baja el score, pero queda anotado", () => {
    providerManager.reportTimeout("mistral", "mistral no respondió en 30 s");

    const state = providerManager.getStats("mistral");
    expect(state.cooldownUntil).toBeNull();
    expect(state.score).toBe(100);
    expect(state.lastError).toBe("mistral no respondió en 30 s");
  });

  it("el segundo timeout seguido sí lo pausa y lo penaliza", () => {
    providerManager.reportTimeout("mistral", "mistral no respondió en 30 s");

    const state = providerManager.getStats("mistral");
    expect(state.cooldownUntil).toBeGreaterThan(Date.now());
    expect(state.score).toBe(70);
  });

  it("una respuesta en el medio reinicia la cuenta", () => {
    providerManager.reportTimeout("cohere", "cohere no respondió en 30 s");
    providerManager.logGeneration("cohere");
    providerManager.reportTimeout("cohere", "cohere no respondió en 30 s");

    expect(providerManager.getStats("cohere").cooldownUntil).toBeNull();
  });

  it("dos timeouts muy separados en el tiempo no cuentan como seguidos", () => {
    vi.useFakeTimers();
    try {
      providerManager.reportTimeout("deepseek", "deepseek no respondió en 30 s");
      vi.advanceTimersByTime(11 * 60 * 1000);
      providerManager.reportTimeout("deepseek", "deepseek no respondió en 30 s");

      expect(providerManager.getStats("deepseek").cooldownUntil).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("providerManager.reportRateLimit", () => {
  it("un límite de pedidos pausa poco tiempo, respeta lo que pidió el proveedor y no baja el score", () => {
    vi.useFakeTimers();
    try {
      providerManager.reportRateLimit("openrouter", "429 Too Many Requests", 12_000);

      const state = providerManager.getStats("openrouter");
      expect(state.cooldownUntil).toBe(Date.now() + 12_000);
      expect(state.score).toBe(100);
      expect(state.lastError).toBe("429 Too Many Requests");
      expect(providerManager.selectProvider(["openrouter"])).toBeNull();

      vi.advanceTimersByTime(12_001);
      expect(providerManager.selectProvider(["openrouter"])).toBe("openrouter");
    } finally {
      vi.useRealTimers();
    }
  });

  it("si el proveedor no dice cuánto esperar, la pausa es de segundos y no de minutos", () => {
    providerManager.reportRateLimit("huggingface", "429 Too Many Requests", null);

    const { cooldownUntil } = providerManager.getStats("huggingface");
    expect(cooldownUntil).toBeGreaterThan(Date.now());
    expect(cooldownUntil).toBeLessThanOrEqual(Date.now() + 60_000);
  });

  it("una espera enorme no lo saca de rotación más tiempo que una caída", () => {
    providerManager.reportRateLimit("ollama", "429 Too Many Requests", 24 * 60 * 60 * 1000);

    expect(providerManager.getStats("ollama").cooldownUntil).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000);
  });

  it("no acorta la pausa de una caída real que ya estaba corriendo", () => {
    providerManager.reportFailure("p-caido", "503 Service Unavailable");
    const paused = providerManager.getStats("p-caido").cooldownUntil;

    providerManager.reportRateLimit("p-caido", "429 Too Many Requests", 1_000);

    expect(providerManager.getStats("p-caido").cooldownUntil).toBe(paused);
  });
});

describe("providerManager: recuperación del score", () => {
  it("lo que un proveedor pierde por errores lo recupera con el tiempo", () => {
    vi.useFakeTimers();
    try {
      providerManager.reportFailure("p-recupera", "503 Service Unavailable");
      expect(providerManager.getStats("p-recupera").score).toBe(70);

      vi.advanceTimersByTime(10 * 60 * 1000);
      const halfway = providerManager.getStats("p-recupera").score;
      expect(halfway).toBeGreaterThan(70);
      expect(halfway).toBeLessThan(100);

      vi.advanceTimersByTime(60 * 60 * 1000);
      expect(providerManager.getStats("p-recupera").score).toBe(100);
    } finally {
      vi.useRealTimers();
    }
  });

  it("muchos errores seguidos no lo dejan debajo del mínimo ni le suman una deuda que no pueda pagar", () => {
    vi.useFakeTimers();
    try {
      for (let i = 0; i < 20; i++) providerManager.reportFailure("p-roto", "503 Service Unavailable");
      expect(providerManager.getStats("p-roto").score).toBe(10);

      // Desde el mínimo vuelve a subir enseguida: la deuda no pasa de lo que el score puede bajar
      vi.advanceTimersByTime(5 * 60 * 1000);
      expect(providerManager.getStats("p-roto").score).toBeGreaterThan(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it("el router pesa con el score ya recuperado", () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, "random");
    try {
      for (let i = 0; i < 20; i++) providerManager.reportFailure("p-peso", "503 Service Unavailable");
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);

      // Con el mismo score los dos pesan igual: el punto medio del sorteo cae justo en el segundo
      random.mockReturnValue(0.49);
      expect(providerManager.selectProvider(["p-peso", "p-sano"])).toBe("p-peso");
      random.mockReturnValue(0.51);
      expect(providerManager.selectProvider(["p-peso", "p-sano"])).toBe("p-sano");
    } finally {
      random.mockRestore();
      vi.useRealTimers();
    }
  });
});
