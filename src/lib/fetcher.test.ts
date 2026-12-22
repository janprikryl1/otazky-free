import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiSendReliably } from "@/lib/fetcher";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settle(options?: { shouldRetry?: () => boolean }) {
  const result = apiSendReliably("/api/x", {}, options).then(
    (value) => ({ value }),
    (error: Error & { status: number }) => ({ status: error.status }),
  );
  await vi.runAllTimersAsync();
  return result;
}

describe("apiSendReliably", () => {
  it("přečká výpadek sítě i přetížený server", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(Response.json({ error: "x" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));

    expect(await settle()).toEqual({ value: { ok: true } });
  });

  it("po třech pokusech to vzdá", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    expect(await settle()).toEqual({ status: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("odmítnutí serverem neopakuje", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "x" }, { status: 409 }));

    expect(await settle()).toEqual({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("neopakuje, když už to nemá smysl", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    expect(await settle({ shouldRetry: () => false })).toEqual({ status: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
