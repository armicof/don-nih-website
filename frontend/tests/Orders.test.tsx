import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OrderDetail, Orders } from "../src/Orders";
import { admin, order, user } from "./fixtures";
import { renderWithStore, type Handler } from "./helpers";

const waiting = order({
  id: 7,
  customer_name: "Andi Budi",
  order_status: "WAITING",
});
const confirmed = order({
  id: 8,
  customer_name: "Sari Dewi",
  order_status: "CONFIRMED",
  net_income: 25000,
});
const completed = order({
  id: 9,
  customer_name: "Budi Santoso",
  order_status: "COMPLETED",
  net_income: 90000,
});
const headings = () =>
  screen
    .queryAllByRole("heading", { level: 2 })
    .map((h) => h.textContent)
    .filter((text) => text?.startsWith("Pesanan #"));

describe("Orders (customer)", () => {
  const render = (routes: Record<string, Handler> = {}) =>
    renderWithStore(
      <Orders />,
      { "GET /orders": { body: [waiting, completed, confirmed] }, ...routes },
      { user },
    );

  it("shows newest orders first with item count, total, payment note and a link to the detail", async () => {
    render();
    await waitFor(() =>
      expect(headings()).toEqual(["Pesanan #9", "Pesanan #8", "Pesanan #7"]),
    );
    const card = screen
      .getByRole("heading", { name: "Pesanan #7" })
      .closest("a") as HTMLElement;
    expect(card).toHaveAttribute("href", "#/orders/7");
    expect(within(card).getByText(/2 item/)).toBeInTheDocument();
    expect(within(card).getByText(/Rp\s66\.000/)).toBeInTheDocument();
    expect(
      within(card).getByText("Tunai · Pembayaran belum diverifikasi"),
    ).toBeInTheDocument();
    expect(within(card).getByText("Menunggu konfirmasi")).toBeInTheDocument();
  });

  it("filters by status and can go back to all", async () => {
    render();
    await waitFor(() => expect(headings()).toHaveLength(3));
    await userEvent.click(screen.getByRole("button", { name: "Dikonfirmasi" }));
    expect(headings()).toEqual(["Pesanan #8"]);
    expect(
      screen.getByRole("button", { name: "Dikonfirmasi" }),
    ).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Semua" }));
    expect(headings()).toHaveLength(3);
  });

  it("has no admin search box or stats", async () => {
    render();
    await waitFor(() => expect(headings()).toHaveLength(3));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText("pesanan")).not.toBeInTheDocument();
  });

  it("invites the customer to order when there is nothing yet", async () => {
    render({ "GET /orders": { body: [] } });
    expect(
      await screen.findByText("Belum ada cerita di sini"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Mulai pesan/ })).toHaveAttribute(
      "href",
      "#/menu",
    );
  });

  it("says so when the filter matches nothing", async () => {
    render({ "GET /orders": { body: [waiting] } });
    await screen.findByRole("heading", { name: "Pesanan #7" });
    await userEvent.click(screen.getByRole("button", { name: "Selesai" }));
    expect(
      screen.getByText("Tidak ada pesanan yang cocok"),
    ).toBeInTheDocument();
  });

  it("shows errors with retry", async () => {
    render({
      "GET /orders": { status: 500, body: { error: "Riwayat gagal dimuat" } },
    });
    expect(await screen.findByText("Riwayat gagal dimuat")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Coba lagi/ }),
    ).toBeInTheDocument();
  });
});

describe("Orders (admin)", () => {
  const render = (routes: Record<string, Handler> = {}) =>
    renderWithStore(
      <Orders admin />,
      {
        "GET /admin/orders": { body: [waiting, completed, confirmed] },
        ...routes,
      },
      { user: admin },
    );

  it("reads from the admin endpoint and links to the admin detail page, with the customer name", async () => {
    const { callsTo } = render();
    await waitFor(() => expect(headings()).toHaveLength(3));
    expect(callsTo("GET", "/admin/orders").length).toBeGreaterThan(0);
    expect(callsTo("GET", "/orders")).toHaveLength(0);
    const card = screen
      .getByRole("heading", { name: "Pesanan #8" })
      .closest("a") as HTMLElement;
    expect(card).toHaveAttribute("href", "#/admin/orders/8");
    expect(within(card).getByText(/Sari Dewi/)).toBeInTheDocument();
  });

  it("counts orders per status in the stat cards and filters when one is clicked (toggle)", async () => {
    render({
      "GET /admin/orders": {
        body: [waiting, { ...waiting, id: 10 }, confirmed, completed],
      },
    });
    await waitFor(() => expect(headings()).toHaveLength(4));
    const card = screen.getByRole("button", {
      name: /^Menunggu konfirmasi\s*2\s*pesanan$/,
    });
    expect(card).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Sedang disiapkan\s*0\s*pesanan$/ }),
    ).toBeInTheDocument();
    await userEvent.click(card);
    expect(headings()).toEqual(["Pesanan #10", "Pesanan #7"]);
    expect(card).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(card);
    expect(headings()).toHaveLength(4);
  });

  it("searches by customer name or order number, ignoring case", async () => {
    render();
    await waitFor(() => expect(headings()).toHaveLength(3));
    const box = screen.getByRole("textbox", {
      name: "Cari nomor pesanan atau pelanggan",
    });
    await userEvent.type(box, "sari");
    expect(headings()).toEqual(["Pesanan #8"]);
    await userEvent.clear(box);
    await userEvent.type(box, "9");
    expect(headings()).toEqual(["Pesanan #9"]);
    await userEvent.clear(box);
    await userEvent.type(box, "zzz");
    expect(
      screen.getByText("Tidak ada pesanan yang cocok"),
    ).toBeInTheDocument();
  });

  it('shows the empty admin message without a "start ordering" button', async () => {
    render({ "GET /admin/orders": { body: [] } });
    expect(
      await screen.findByText(
        "Pesanan pelanggan akan muncul di sini secara otomatis.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Mulai pesan/ }),
    ).not.toBeInTheDocument();
  });
});

describe("OrderDetail", () => {
  const renderDetail = (
    data = waiting,
    options: { admin?: boolean; routes?: Record<string, Handler> } = {},
  ) =>
    renderWithStore(
      <OrderDetail id={data.id} admin={options.admin} />,
      { [`GET /orders/${data.id}`]: { body: data }, ...options.routes },
      { user: options.admin ? admin : user },
    );

  it("shows items with topping prices, total, cash payment and the customer", async () => {
    renderDetail();
    // The page title renders before the order loads, so wait for the loaded data instead.
    expect(
      await screen.findByText(/Andi Budi · 9 Des 2026/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Pesanan #7" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Large (+Rp 5.000)")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Americano" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Tunai (CASH)")).toBeInTheDocument();
    expect(screen.getByText("CASH · PENDING")).toBeInTheDocument();
  });

  it("links back to the right list for customers and admins", async () => {
    const customer = renderDetail();
    expect(
      await screen.findByRole("link", { name: /Semua pesanan/ }),
    ).toHaveAttribute("href", "#/orders");
    customer.unmount();
    renderDetail(waiting, { admin: true });
    expect(
      await screen.findByRole("link", { name: /Semua pesanan/ }),
    ).toHaveAttribute("href", "#/admin/orders");
  });

  it("gives customers no admin actions", async () => {
    renderDetail();
    await screen.findByRole("heading", { name: "Pesanan #7" });
    expect(screen.queryByText("Aksi pesanan")).not.toBeInTheDocument();
  });

  it("shows the timeline: reached steps with their time, the current step, and pending steps", async () => {
    renderDetail(
      order({
        id: 7,
        order_status: "CONFIRMED",
        events: [
          { status: "WAITING", created_at: "2026-12-09T12:00:00Z" },
          { status: "CONFIRMED", created_at: "2026-12-09T12:05:00Z" },
        ],
      }),
    );
    await screen.findByRole("heading", { name: "Perjalanan pesanan" });
    expect(screen.getAllByText("Belum ada pembaruan")).toHaveLength(3);
    expect(screen.getAllByText("Status saat ini")).toHaveLength(1);
    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(5);
    expect(steps[1]).toHaveClass("current", "reached");
    expect(steps[2]).not.toHaveClass("reached");
    expect(within(steps[1]).getByText(/19[.:]05/)).toBeInTheDocument();
  });

  it("shows the error when the order cannot be loaded", async () => {
    renderDetail(waiting, {
      routes: {
        "GET /orders/7": {
          status: 404,
          body: { error: "Pesanan tidak ditemukan." },
        },
      },
    });
    expect(
      await screen.findByText("Pesanan tidak ditemukan."),
    ).toBeInTheDocument();
  });

  describe("admin status changes", () => {
    it.each([
      ["WAITING", "Konfirmasi pesanan", "CONFIRMED"],
      ["CONFIRMED", "Mulai siapkan pesanan", "PROCESSED"],
      ["PROCESSED", "Tandai pesanan selesai", "COMPLETED"],
    ] as const)(
      '%s offers exactly one next step: "%s"',
      async (status, label, _next) => {
        renderDetail(order({ order_status: status }), { admin: true });
        expect(
          await screen.findByRole("button", { name: new RegExp(label) }),
        ).toBeInTheDocument();
        expect(
          screen.getAllByRole("button", { name: /pesanan/i }),
        ).toHaveLength(1);
      },
    );

    it("has nothing left to do once the order is completed", async () => {
      renderDetail(completed, { admin: true });
      expect(
        await screen.findByText(/Pesanan selesai — tidak ada aksi berikutnya/),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: /Konfirmasi|Mulai siapkan|Tandai/,
        }),
      ).not.toBeInTheDocument();
    });

    it("asks for confirmation, then sends expected_status and order_status, closes, notifies and reloads", async () => {
      let status: "WAITING" | "CONFIRMED" = "WAITING";
      const { callsTo } = renderDetail(waiting, {
        admin: true,
        routes: {
          "GET /orders/7": () => ({ body: order({ order_status: status }) }),
          "PATCH /admin/orders/7/status": () => {
            status = "CONFIRMED";
            return { body: order({ order_status: "CONFIRMED" }) };
          },
        },
      });
      await userEvent.click(
        await screen.findByRole("button", { name: /Konfirmasi pesanan/ }),
      );
      const dialog = screen.getByRole("dialog", {
        name: "Perbarui status pesanan?",
      });
      expect(dialog).toHaveTextContent("Menunggu konfirmasi → Dikonfirmasi");
      expect(callsTo("PATCH", "/admin/orders/7/status")).toHaveLength(0);
      await userEvent.click(
        within(dialog).getByRole("button", { name: "Ya, lanjutkan status" }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(callsTo("PATCH", "/admin/orders/7/status")[0].body).toEqual({
        order_status: "CONFIRMED",
        expected_status: "WAITING",
      });
      expect(screen.getByTestId("notice")).toHaveTextContent(
        "Status pesanan berhasil diperbarui.",
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: /Mulai siapkan pesanan/ }),
        ).toBeInTheDocument(),
      );
      expect(callsTo("GET", "/orders/7").length).toBeGreaterThanOrEqual(2);
    });

    it("can be cancelled without changing anything", async () => {
      const { callsTo } = renderDetail(waiting, { admin: true });
      await userEvent.click(
        await screen.findByRole("button", { name: /Konfirmasi pesanan/ }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Batal" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(callsTo("PATCH", "/admin/orders/7/status")).toHaveLength(0);
    });

    it("shows the conflict in the dialog and reloads when another admin already changed the status", async () => {
      const { callsTo } = renderDetail(waiting, {
        admin: true,
        routes: {
          "PATCH /admin/orders/7/status": {
            status: 409,
            body: { error: "Status pesanan sudah berubah." },
          },
        },
      });
      await userEvent.click(
        await screen.findByRole("button", { name: /Konfirmasi pesanan/ }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Ya, lanjutkan status" }),
      );
      expect(
        await within(screen.getByRole("dialog")).findByText(
          "Status pesanan sudah berubah.",
        ),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(callsTo("GET", "/orders/7").length).toBeGreaterThanOrEqual(2),
      );
    });
  });
});
