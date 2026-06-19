import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ListingsPage } from "../components/ListingsPage";
import type { ListingsPage as ListingsPageType, Reservation } from "../types/api";

const listingsFixture: ListingsPageType = {
  items: [
    {
      id: "listing-1",
      title: "Canon EOS R6",
      price_cents: 129900,
      category: "cameras",
      status: "active",
      store_name: "Brooklyn Intake",
      listed_at: "2025-06-01T12:00:00Z",
    },
  ],
  page: 1,
  page_size: 12,
  total: 1,
};

const reservationFixture: Reservation = {
  reservation_id: "res-1",
  listing_id: "listing-1",
  buyer_id: "buyer-1",
  status: "active",
  expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  created_at: new Date().toISOString(),
  idempotent_replay: false,
};

let reserveAttempts = 0;

const server = setupServer(
  http.get("http://localhost:8000/listings", () => HttpResponse.json(listingsFixture)),
  http.post("http://localhost:8000/listings/:id/reserve", async ({ params }) => {
    reserveAttempts += 1;
    if (reserveAttempts === 1) {
      return HttpResponse.error();
    }
    return HttpResponse.json({
      ...reservationFixture,
      listing_id: params.id,
      idempotent_replay: reserveAttempts > 2,
    });
  }),
);

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ListingsPage />
    </QueryClientProvider>,
  );
}

beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  reserveAttempts = 0;
});
afterAll(() => server.close());

describe("ListingsPage", () => {
  it("rolls back optimistic reserved status when reserve fails", async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Canon EOS R6");
    const reserveButton = screen.getByRole("button", { name: /reserve canon eos r6/i });
    await user.click(reserveButton);

    await waitFor(() => {
      expect(screen.getByText(/network error/i)).toBeInTheDocument();
    });

    const card = screen.getByRole("article", { name: /canon eos r6, active/i });
    expect(within(card).getByText("active")).toBeInTheDocument();
    expect(within(card).queryByText(/reserved \(yours\)/i)).not.toBeInTheDocument();
  });

  it("retries with the same idempotency key after transient failure", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    renderPage();
    await screen.findByText("Canon EOS R6");

    await user.click(screen.getByRole("button", { name: /reserve canon eos r6/i }));
    await waitFor(() => expect(screen.getByText(/retry reservation/i)).toBeInTheDocument());

    const firstBody = JSON.parse(
      (fetchSpy.mock.calls.find(([url]) => String(url).includes("/reserve"))?.[1]?.body as string) ??
        "{}",
    ) as { idempotency_key: string };

    await user.click(screen.getByRole("button", { name: /retry reservation/i }));

    await waitFor(() => {
      expect(screen.getByText(/reservation confirmed/i)).toBeInTheDocument();
    });

    const reserveCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes("/reserve"));
    expect(reserveCalls.length).toBeGreaterThanOrEqual(2);
    const secondBody = JSON.parse(reserveCalls[1]?.[1]?.body as string) as {
      idempotency_key: string;
    };
    expect(secondBody.idempotency_key).toBe(firstBody.idempotency_key);

    fetchSpy.mockRestore();
  });

  it("shows already-reserved message on 409", async () => {
    server.use(
      http.post("http://localhost:8000/listings/:id/reserve", () =>
        HttpResponse.json(
          { error: { code: "ALREADY_RESERVED", message: "Taken" } },
          { status: 409 },
        ),
      ),
    );

    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Canon EOS R6");
    await user.click(screen.getByRole("button", { name: /reserve canon eos r6/i }));

    await waitFor(() => {
      expect(screen.getByText(/someone else reserved/i)).toBeInTheDocument();
    });
  });
});
