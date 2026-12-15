import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { statuses } from "../src/types";
import {
  ConfirmDialog,
  Empty,
  ErrorBox,
  Loading,
  Modal,
  PageHeading,
  PaymentNotice,
  ProductImage,
  StatusBadge,
} from "../src/ui";

describe("Loading", () => {
  it("announces a status with the default and a custom label", () => {
    const { rerender } = render(<Loading />);
    expect(screen.getByRole("status")).toHaveTextContent("Memuat data…");
    rerender(<Loading label="Memeriksa sesi…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Memeriksa sesi…");
  });
});

describe("ErrorBox", () => {
  it("renders nothing without a message", () => {
    const { container } = render(<ErrorBox />);
    expect(container).toBeEmptyDOMElement();
    const empty = render(<ErrorBox message="" />);
    expect(empty.container).toBeEmptyDOMElement();
  });

  it("shows the message as an alert without a retry button by default", () => {
    render(<ErrorBox message="Gagal memuat" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Gagal memuat");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it('calls retry when "Coba lagi" is clicked', async () => {
    const retry = jest.fn();
    render(<ErrorBox message="Gagal memuat" retry={retry} />);
    await userEvent.click(screen.getByRole("button", { name: /Coba lagi/ }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("Empty and PageHeading", () => {
  it("Empty shows title, description and optional actions", () => {
    render(
      <Empty title="Kosong" description="Belum ada apa-apa">
        <button>Mulai</button>
      </Empty>,
    );
    expect(screen.getByRole("heading", { name: "Kosong" })).toBeInTheDocument();
    expect(screen.getByText("Belum ada apa-apa")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mulai" })).toBeInTheDocument();
  });

  it("PageHeading renders the optional parts only when given", () => {
    const { rerender } = render(<PageHeading title="Judul" />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Judul" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("EYEBROW")).not.toBeInTheDocument();
    rerender(
      <PageHeading eyebrow="EYEBROW" title="Judul" description="Deskripsi">
        <span>aksi</span>
      </PageHeading>,
    );
    expect(screen.getByText("EYEBROW")).toBeInTheDocument();
    expect(screen.getByText("Deskripsi")).toBeInTheDocument();
    expect(screen.getByText("aksi")).toBeInTheDocument();
  });
});

describe("ProductImage", () => {
  it.each([
    "/images/americano.png",
    "https://cdn.example.com/a.png",
    "http://cdn.example.com/a.png",
  ])("renders an <img> for %s", (src) => {
    render(<ProductImage src={src} name="Americano" />);
    const image = screen.getByRole("img", { name: "Americano" });
    expect(image.tagName).toBe("IMG");
    expect(image).toHaveAttribute("src", src);
  });

  it.each([
    "",
    "//evil.example/x.png",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "relative/path.png",
  ])("falls back to the placeholder for unsafe or empty src %p", (src) => {
    render(<ProductImage src={src} name="Americano" />);
    const image = screen.getByRole("img", { name: "Americano" });
    expect(image.tagName).not.toBe("IMG");
    expect(image).toHaveTextContent("donnih");
  });

  it("falls back to the placeholder when the image fails to load, and recovers for a new src", () => {
    const { rerender } = render(
      <ProductImage src="/images/a.png" name="Kopi" />,
    );
    fireEvent.error(screen.getByRole("img", { name: "Kopi" }));
    expect(screen.getByRole("img", { name: "Kopi" })).toHaveTextContent(
      "donnih",
    );
    rerender(<ProductImage src="/images/b.png" name="Kopi" />);
    expect(screen.getByRole("img", { name: "Kopi" }).tagName).toBe("IMG");
  });

  it("adds the extra class name", () => {
    const { container } = render(
      <ProductImage src="/images/a.png" name="Kopi" className="big" />,
    );
    expect(container.firstChild).toHaveClass("product-image", "big");
  });
});

describe("StatusBadge", () => {
  const labels = [
    "Menunggu konfirmasi",
    "Dikonfirmasi",
    "Sedang disiapkan",
    "Selesai",
    "Dibatalkan",
  ];
  it.each(statuses.map((status, index) => [status, labels[index]]))(
    '%s shows "%s"',
    (status, label) => {
      render(<StatusBadge status={status as (typeof statuses)[number]} />);
      const badge = screen.getByText(label);
      expect(badge).toHaveClass(`status-${status.toLowerCase()}`);
    },
  );
});

describe("PaymentNotice", () => {
  it("makes clear that payment is cash and unverified", () => {
    render(<PaymentNotice />);
    expect(screen.getByText("CASH · PENDING")).toBeInTheDocument();
    expect(screen.getByText(/bayar di kasir/)).toBeInTheDocument();
    expect(
      screen.getByText("Status pesanan bukan bukti pembayaran."),
    ).toBeInTheDocument();
  });
});

describe("Modal", () => {
  it("opens as a labelled dialog and locks page scroll until it unmounts", () => {
    document.body.style.overflow = "auto";
    const { unmount } = render(
      <Modal title="Judul modal" onClose={() => {}}>
        <p>isi</p>
      </Modal>,
    );
    expect(
      screen.getByRole("dialog", { name: "Judul modal" }),
    ).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("auto");
  });

  it("closes with the X button", async () => {
    const onClose = jest.fn();
    render(
      <Modal title="Judul" onClose={onClose}>
        <p>isi</p>
      </Modal>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Tutup dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape (cancel event) but not while busy", () => {
    const onClose = jest.fn();
    const { rerender } = render(
      <Modal title="Judul" onClose={onClose}>
        <p>isi</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    const cancel = new Event("cancel", { cancelable: true });
    fireEvent(dialog, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <Modal title="Judul" onClose={onClose} busy>
        <p>isi</p>
      </Modal>,
    );
    fireEvent(
      screen.getByRole("dialog"),
      new Event("cancel", { cancelable: true }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Tutup dialog" })).toBeDisabled();
  });

  it("returns focus to the element that opened it", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = render(
      <Modal title="Judul" onClose={() => {}}>
        <p>isi</p>
      </Modal>,
    );
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });
});

describe("ConfirmDialog", () => {
  const base = {
    title: "Arsipkan menu?",
    description: "Menu akan disembunyikan.",
    busy: false,
    error: "",
  };

  it("shows title, description and the default action label", () => {
    render(<ConfirmDialog {...base} onClose={() => {}} onConfirm={() => {}} />);
    expect(
      screen.getByRole("dialog", { name: "Arsipkan menu?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Menu akan disembunyikan.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Arsipkan" }),
    ).toBeInTheDocument();
  });

  it("calls onConfirm and onClose from the right buttons", async () => {
    const onConfirm = jest.fn();
    const onClose = jest.fn();
    render(
      <ConfirmDialog
        {...base}
        action="Ya, lanjut"
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Ya, lanjut" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Batal" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables both buttons and shows progress while busy", () => {
    render(
      <ConfirmDialog {...base} busy onClose={() => {}} onConfirm={() => {}} />,
    );
    expect(screen.getByRole("button", { name: "Batal" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Menyimpan…" })).toBeDisabled();
  });

  it("shows an error from the server", () => {
    render(
      <ConfirmDialog
        {...base}
        error="Status sudah berubah"
        onClose={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Status sudah berubah");
  });
});
