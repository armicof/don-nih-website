import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Catalog } from "../src/Catalog";
import { cartOf, cartItem, menus, toppings, user } from "./fixtures";
import { plain, renderWithStore, type Call, type Handler } from "./helpers";

type CartPayload = {
  menu_id: number;
  topping_ids: number[];
  quantity: number;
  note: string;
};

/** Behaves like the real /menus endpoint: filters by search text and category. */
const serveMenus = ({ query }: Call) => {
  const search = (query.get("search") ?? "").toLowerCase();
  const category = query.get("category") ?? "";
  return {
    body: menus.filter(
      (menu) =>
        (!category || menu.category === category) &&
        `${menu.name} ${menu.description}`.toLowerCase().includes(search),
    ),
  };
};

function renderCatalog(
  options: {
    user?: typeof user | null;
    favoritesOnly?: boolean;
    routes?: Record<string, Handler>;
  } = {},
) {
  return renderWithStore(
    <Catalog favoritesOnly={options.favoritesOnly} />,
    {
      "GET /menus": serveMenus,
      "GET /toppings": { body: toppings },
      ...options.routes,
    },
    { user: options.user ?? null },
  );
}
const cardNames = () =>
  screen
    .queryAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent);

describe("Catalog: listing", () => {
  it("greets guests and logged-in users differently", async () => {
    const guest = renderCatalog();
    expect(
      await screen.findByRole("heading", { level: 1, name: "Welcome, Guest!" }),
    ).toBeInTheDocument();
    guest.unmount();
    renderCatalog({ user });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Welcome, Andi!" }),
    ).toBeInTheDocument();
  });

  it("shows active menus with price and category, and hides archived ones", async () => {
    renderCatalog();
    await screen.findByRole("heading", { level: 3, name: "Americano" });
    expect(cardNames()).toEqual(["Americano", "Caffe Latte", "Pancake"]);
    expect(screen.queryByText("Menu Lawas")).not.toBeInTheDocument();
    expect(plain(screen.getByText(/Rp\s20\.000/).textContent)).toBe(
      "Rp 20.000",
    );
    expect(screen.getByText("3 menu untuk dinikmati")).toBeInTheDocument();
  });

  it("shows loading placeholders first", async () => {
    renderCatalog();
    expect(screen.getByLabelText("Memuat menu")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    await screen.findByRole("heading", { level: 3, name: "Americano" });
    expect(screen.queryByLabelText("Memuat menu")).not.toBeInTheDocument();
  });

  it("shows the error with a working retry button", async () => {
    let healthy = false;
    renderCatalog({
      routes: {
        "GET /menus": (call: Call) =>
          healthy
            ? serveMenus(call)
            : { status: 500, body: { error: "Menu gagal dimuat" } },
      },
    });
    expect(await screen.findByText("Menu gagal dimuat")).toBeInTheDocument();
    healthy = true;
    await userEvent.click(screen.getByRole("button", { name: /Coba lagi/ }));
    expect(
      await screen.findByRole("heading", { level: 3, name: "Americano" }),
    ).toBeInTheDocument();
  });
});

describe("Catalog: search and categories", () => {
  it("filters by category through the API and marks the chosen pill", async () => {
    const { calls } = renderCatalog();
    await screen.findByRole("heading", { level: 3, name: "Pancake" });
    await userEvent.click(screen.getByRole("button", { name: "Breakfast" }));
    await waitFor(() => expect(cardNames()).toEqual(["Pancake"]));
    expect(calls.at(-1)?.query.get("category")).toBe("BREAKFAST");
    expect(screen.getByRole("button", { name: "Breakfast" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Semua menu" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await userEvent.click(screen.getByRole("button", { name: "Semua menu" }));
    await waitFor(() => expect(cardNames()).toHaveLength(3));
  });

  it("waits for the user to stop typing before searching (debounce) and sends the final text only", async () => {
    const { calls } = renderCatalog();
    await screen.findByRole("heading", { level: 3, name: "Americano" });
    await userEvent.type(
      screen.getByRole("textbox", { name: "Cari menu" }),
      "latte",
    );
    await waitFor(() => expect(cardNames()).toEqual(["Caffe Latte"]));
    const searches = calls
      .filter((call) => call.path === "/menus")
      .map((call) => call.query.get("search"));
    expect(searches).toEqual(["", "latte"]);
  });

  it("encodes special characters in the search text", async () => {
    const { calls } = renderCatalog();
    await screen.findByRole("heading", { level: 3, name: "Americano" });
    await userEvent.type(
      screen.getByRole("textbox", { name: "Cari menu" }),
      "a&b=c",
    );
    await waitFor(() =>
      expect(calls.at(-1)?.query.get("search")).toBe("a&b=c"),
    );
  });

  it("shows an empty state with a way back, and the clear button resets the search", async () => {
    renderCatalog();
    await screen.findByRole("heading", { level: 3, name: "Americano" });
    const box = screen.getByRole("textbox", { name: "Cari menu" });
    await userEvent.type(box, "tidak-ada-menu-ini");
    expect(await screen.findByText("Menu tidak ditemukan")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Lihat semua menu" }),
    );
    await waitFor(() => expect(cardNames()).toHaveLength(3));
    expect(box).toHaveValue("");
  });

  it("has a clear-search button that appears only when there is text", async () => {
    renderCatalog();
    await screen.findByRole("heading", { level: 3, name: "Americano" });
    expect(
      screen.queryByRole("button", { name: "Hapus pencarian" }),
    ).not.toBeInTheDocument();
    await userEvent.type(
      screen.getByRole("textbox", { name: "Cari menu" }),
      "x",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Hapus pencarian" }),
    );
    expect(screen.getByRole("textbox", { name: "Cari menu" })).toHaveValue("");
  });
});

describe("Catalog: favorites", () => {
  it("sends guests to the login page instead of saving a favorite", async () => {
    const { callsTo } = renderCatalog();
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Simpan Americano ke favorit",
      }),
    );
    expect(window.location.hash).toBe("#/login");
    expect(callsTo("PUT", "/favorites/1")).toHaveLength(0);
  });

  it("saves and removes a favorite for a logged-in user and updates the button", async () => {
    const { callsTo } = renderCatalog({
      user,
      routes: {
        "PUT /favorites/1": { body: { ok: true } },
        "DELETE /favorites/1": { body: { ok: true } },
      },
    });
    const save = await screen.findByRole("button", {
      name: "Simpan Americano ke favorit",
    });
    await waitFor(() => expect(save).toBeEnabled());
    expect(save).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(save);
    const remove = await screen.findByRole("button", {
      name: "Hapus Americano dari favorit",
    });
    expect(remove).toHaveAttribute("aria-pressed", "true");
    expect(callsTo("PUT", "/favorites/1")).toHaveLength(1);
    await userEvent.click(remove);
    expect(
      await screen.findByRole("button", {
        name: "Simpan Americano ke favorit",
      }),
    ).toBeInTheDocument();
    expect(callsTo("DELETE", "/favorites/1")).toHaveLength(1);
  });

  it("shows the error next to the heart when saving fails", async () => {
    renderCatalog({
      user,
      routes: {
        "PUT /favorites/1": {
          status: 500,
          body: { error: "Gagal menyimpan favorit" },
        },
      },
    });
    const save = await screen.findByRole("button", {
      name: "Simpan Americano ke favorit",
    });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    expect(
      await screen.findByText("Gagal menyimpan favorit"),
    ).toBeInTheDocument();
  });

  it("favorites page lists only favorited menus", async () => {
    renderCatalog({
      user,
      favoritesOnly: true,
      routes: { "GET /favorites": { body: [2] } },
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Favorit kamu" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(cardNames()).toEqual(["Caffe Latte"]));
  });

  it("favorites page explains when nothing is saved yet", async () => {
    renderCatalog({
      user,
      favoritesOnly: true,
      routes: { "GET /favorites": { body: [] } },
    });
    expect(
      await screen.findByText("Belum ada menu favorit"),
    ).toBeInTheDocument();
  });
});

describe("Catalog: menu detail and adding to cart", () => {
  async function openDetail(
    name = "Americano",
    options: Parameters<typeof renderCatalog>[0] = {},
  ) {
    const rendered = renderCatalog(options);
    await userEvent.click(
      await screen.findByRole("button", { name: `Lihat detail ${name}` }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Racik pilihanmu",
    });
    await within(dialog).findByLabelText(/Large/);
    return { ...rendered, dialog };
  }

  it("offers sizes, temperatures and active extras only, with Regular and Cold preselected", async () => {
    const { dialog } = await openDetail();
    expect(within(dialog).getByLabelText(/Regular/)).toBeChecked();
    expect(within(dialog).getByLabelText(/Large/)).not.toBeChecked();
    expect(within(dialog).getByLabelText(/Cold/)).toBeChecked();
    expect(within(dialog).getByLabelText(/Hot/)).not.toBeChecked();
    expect(within(dialog).getByLabelText(/Espresso Shot/)).not.toBeChecked();
    expect(
      within(dialog).queryByLabelText(/Caramel Drizzle/),
    ).not.toBeInTheDocument();
  });

  it("updates the price per item as options change", async () => {
    const { dialog } = await openDetail();
    const total = () =>
      plain(dialog.querySelector(".detail-total strong")?.textContent);
    expect(total()).toBe("Rp 20.000");
    await userEvent.click(within(dialog).getByLabelText(/Large/));
    expect(total()).toBe("Rp 25.000");
    await userEvent.click(within(dialog).getByLabelText(/Espresso Shot/));
    expect(total()).toBe("Rp 33.000");
    await userEvent.click(within(dialog).getByLabelText(/Espresso Shot/));
    expect(total()).toBe("Rp 25.000");
    await userEvent.click(within(dialog).getByLabelText(/Regular/));
    expect(total()).toBe("Rp 20.000");
  });

  it("adds the chosen size, temperature and extras to the cart, then closes and notifies", async () => {
    const updated = cartOf(cartItem());
    const { dialog, callsTo } = await openDetail("Americano", {
      user,
      routes: { "POST /cart": { status: 201, body: updated } },
    });
    await userEvent.click(within(dialog).getByLabelText(/Large/));
    await userEvent.click(within(dialog).getByLabelText(/Hot/));
    await userEvent.click(within(dialog).getByLabelText(/Espresso Shot/));
    const add = within(dialog).getByRole("button", {
      name: "Tambah ke keranjang",
    });
    await waitFor(() => expect(add).toBeEnabled());
    await userEvent.click(add);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(callsTo("POST", "/cart")[0].body).toEqual({
      menu_id: 1,
      topping_ids: [9, 12, 20],
      quantity: 1,
      note: "",
    });
    expect(screen.getByTestId("notice")).toHaveTextContent(
      "Americano ditambahkan ke keranjang.",
    );
    expect(screen.getByTestId("cart-count")).toHaveTextContent("1");
  });

  it("keeps the dialog open and shows the error when the server rejects the item", async () => {
    const { dialog } = await openDetail("Americano", {
      user,
      routes: {
        "POST /cart": {
          status: 400,
          body: { error: "Topping tidak tersedia" },
        },
      },
    });
    const add = within(dialog).getByRole("button", {
      name: "Tambah ke keranjang",
    });
    await waitFor(() => expect(add).toBeEnabled());
    await userEvent.click(add);
    expect(
      await within(dialog).findByText("Topping tidak tersedia"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("asks guests to log in instead of adding to the cart", async () => {
    const { dialog, callsTo } = await openDetail();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Masuk untuk memesan" }),
    );
    expect(window.location.hash).toBe("#/login");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(callsTo("POST", "/cart")).toHaveLength(0);
  });

  it("blocks ordering when size or temperature options are missing from the server", async () => {
    renderCatalog({
      user,
      routes: {
        "GET /toppings": {
          body: toppings.filter((topping) => topping.kind === "extra"),
        },
      },
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Lihat detail Americano" }),
    );
    expect(
      await screen.findByText(/Pilihan ukuran atau suhu belum tersedia/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tambah ke keranjang" }),
    ).toBeDisabled();
  });

  it("closes with the X button", async () => {
    await openDetail();
    await userEvent.click(screen.getByRole("button", { name: "Tutup dialog" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("sends a trimmed item note when adding to the cart", async () => {
    const updated = cartOf(cartItem());
    const { dialog, callsTo } = await openDetail("Americano", {
      user,
      routes: { "POST /cart": { status: 201, body: updated } },
    });
    const noteInput = within(dialog).getByPlaceholderText(
      "Contoh: less ice, gula terpisah",
    );
    await userEvent.type(noteInput, "  Less ice, gula terpisah  ");
    const add = within(dialog).getByRole("button", {
      name: "Tambah ke keranjang",
    });
    await waitFor(() => expect(add).toBeEnabled());
    await userEvent.click(add);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    const body = callsTo("POST", "/cart")[0].body as CartPayload;
    expect(body.menu_id).toBe(1);
    expect(body.quantity).toBe(1);
    expect(body.note).toBe("Less ice, gula terpisah");
    expect(Array.isArray(body.topping_ids)).toBe(true);
  });
});
