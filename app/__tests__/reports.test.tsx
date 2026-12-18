import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type BlobDownload } from "../api/client";
import type {
  PositionSummaryRow,
  SummaryRow,
  TaxReportExportRequest,
  TaxReportFilters,
  TaxReportSummary,
  TaxYearOverview,
  TaxYearOverviewItem,
  TradingAccount,
} from "../api/types";
import Reports, { EXPORT_DISCLOSURE } from "../routes/reports";

type AuthState = {
  user: { sub: string; email?: string } | null;
  token: string | null;
  profile: { id: string; admin: boolean } | null;
  initializing: boolean;
  loginButton: ReactNode;
  logout: () => void;
};

const authState: AuthState = {
  user: null,
  token: null,
  profile: null,
  initializing: false,
  loginButton: <button>Sign in</button>,
  logout: () => {},
};

vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => authState,
}));

const mockFetchTaxYearOverview = vi.fn<() => Promise<TaxYearOverview>>();
const mockFetchTaxReportSummary = vi.fn<(filters: TaxReportFilters) => Promise<TaxReportSummary>>();
const mockDownloadTaxReportExport =
  vi.fn<(exportRequest: TaxReportExportRequest) => Promise<BlobDownload>>();
const mockListUserAccounts = vi.fn<() => Promise<TradingAccount[]>>();

vi.mock("../api/reports", () => ({
  fetchTaxYearOverview: () => mockFetchTaxYearOverview(),
  fetchTaxReportSummary: (filters: TaxReportFilters) => mockFetchTaxReportSummary(filters),
  downloadTaxReportExport: (exportRequest: TaxReportExportRequest) =>
    mockDownloadTaxReportExport(exportRequest),
}));

vi.mock("../api/users", () => ({
  listUserAccounts: () => mockListUserAccounts(),
}));

const NO_FILTERS: Omit<TaxReportFilters, "taxYear"> = {
  accountIds: [],
  includeUnassigned: false,
  symbols: [],
  assetTypes: [],
  currencies: [],
  directions: [],
};

function yearItem(taxYear: number, closedTradeCount = 0, symbols: string[] = []): TaxYearOverviewItem {
  return { taxYear, closedTradeCount, symbols };
}

function buildOverview(overrides: Partial<TaxYearOverview> = {}): TaxYearOverview {
  return {
    currentTaxYear: 2026,
    years: [
      yearItem(2026, 120, ["NVDA", "SHOP"]),
      yearItem(2025, 412, ["AAPL", "MSFT"]),
    ],
    ...overrides,
  };
}

function summaryRow(overrides: Partial<SummaryRow>): SummaryRow {
  return {
    key: "ALL",
    label: "All trades",
    currency: "USD",
    taxFree: null,
    tradeCount: 0,
    winningTrades: 0,
    losingTrades: 0,
    gains: 0,
    losses: 0,
    fees: 0,
    marginInterest: 0,
    netRealizedPnl: 0,
    ...overrides,
  };
}

function shortCallsPosition(): PositionSummaryRow {
  return {
    symbol: "AAPL",
    instrument: "OPTION_CALL",
    direction: "SHORT",
    currency: "USD",
    tradeCount: 9,
    winningTrades: 7,
    losingTrades: 2,
    quantity: 9,
    averageBuyPrice: 0.7278,
    averageSellPrice: 2.35,
    totalBought: 655,
    totalSold: 2115,
    fees: 11.7,
    marginInterest: 0,
    netRealizedPnl: 1448.3,
    averageNetPnlPerTrade: 160.92,
    averageNetPnlPerUnit: 160.92,
    averageDaysHeld: 22,
  };
}

function buildSummary(overrides: Partial<TaxReportSummary> = {}): TaxReportSummary {
  const usdTotals = summaryRow({
    currency: "USD",
    tradeCount: 31,
    winningTrades: 19,
    losingTrades: 11,
    gains: 4210.55,
    losses: -1980.1,
    fees: 61.25,
    marginInterest: 3.1,
    netRealizedPnl: 2230.45,
  });
  const cadTotals = summaryRow({
    currency: "CAD",
    tradeCount: 10,
    winningTrades: 4,
    losingTrades: 6,
    gains: 300,
    losses: -800,
    fees: 20,
    netRealizedPnl: -500,
  });
  return {
    taxYear: 2025,
    tradeCount: 41,
    firstClosedOn: "2025-01-03",
    lastClosedOn: "2025-12-30",
    repurchaseFlagCount: 7,
    totals: [cadTotals, usdTotals],
    years: [
      { ...cadTotals, key: "2025", label: "2025" },
      { ...usdTotals, key: "2025", label: "2025" },
    ],
    months: [
      { ...usdTotals, key: "2025-01", label: "2025-01" },
      { ...cadTotals, key: "2025-02", label: "2025-02" },
    ],
    accounts: [
      { ...cadTotals, key: "acct-tfsa", label: "TFSA", taxFree: true },
      { ...usdTotals, key: "UNASSIGNED", label: "Unassigned", taxFree: false },
    ],
    symbols: Array.from({ length: 11 }, (_, index) =>
      summaryRow({
        key: `SYM${index + 1}`,
        label: `SYM${index + 1}`,
        tradeCount: 1,
        netRealizedPnl: 100 - index,
      })
    ),
    positions: [shortCallsPosition()],
    assetTypes: [{ ...usdTotals, key: "STOCK", label: "Stocks" }],
    taxTreatment: [
      { ...usdTotals, key: "TAXABLE", label: "Taxable accounts", taxFree: false },
      { ...cadTotals, key: "TAX_FREE", label: "Tax-free accounts", taxFree: true },
    ],
    marginInterestAccrued: [{ currency: "USD", tradeCount: 2, marginInterest: 41.1 }],
    ...overrides,
  };
}

function emptySummary(taxYear: number | null): TaxReportSummary {
  return buildSummary({
    taxYear,
    tradeCount: 0,
    firstClosedOn: null,
    lastClosedOn: null,
    repurchaseFlagCount: 0,
    totals: [],
    years: [],
    months: [],
    accounts: [],
    symbols: [],
    positions: [],
    assetTypes: [],
    taxTreatment: [],
    marginInterestAccrued: [],
  });
}

function account(id: string, name: string, taxFree = false): TradingAccount {
  return {
    id,
    name,
    taxFree,
    defaultStockFees: 0,
    defaultOptionFees: 0,
    defaultMarginRateUsd: 0,
    defaultMarginRateCad: 0,
    createdAt: "2025-01-01T00:00:00Z",
    updatedAt: "2025-01-01T00:00:00Z",
  };
}

function formatMoney(value: number, currency: string) {
  return `${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function formatPercent(value: number) {
  return new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(
    value
  );
}

function renderReports(initialEntry = "/admin/reports") {
  const router = createMemoryRouter(
    [
      { path: "/admin/reports", element: <Reports /> },
      { path: "/admin", element: <div>Admin page</div> },
    ],
    { initialEntries: [initialEntry] }
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("Reports route", () => {
  beforeEach(() => {
    authState.user = { sub: "user-1", email: "admin@example.com" };
    authState.token = "cookie-session";
    authState.profile = { id: "profile-1", admin: true };
    authState.initializing = false;
    authState.logout = vi.fn();
    mockFetchTaxYearOverview.mockReset().mockResolvedValue(buildOverview());
    mockListUserAccounts.mockReset().mockResolvedValue([]);
    mockFetchTaxReportSummary
      .mockReset()
      .mockImplementation(async (filters) => buildSummary({ taxYear: filters.taxYear ?? null }));
    mockDownloadTaxReportExport.mockReset().mockResolvedValue({
      blob: new Blob(["trade_id\r\n"], { type: "text/csv" }),
      filename: "tradelog-2025-trade-ledger.csv",
    });
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:tradelog-export"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("prompts sign-in without calling the API when signed out", () => {
    authState.user = null;
    authState.token = null;
    authState.profile = null;

    renderReports();

    expect(screen.getByRole("heading", { name: "Reports" })).toBeInTheDocument();
    expect(screen.getByText("Sign in to view your reports.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(mockFetchTaxYearOverview).not.toHaveBeenCalled();
  });

  it("tells signed-in users who are not admins that reports are admin-only, without calling the API", () => {
    authState.profile = { id: "profile-1", admin: false };

    renderReports();

    expect(
      screen.getByText("Reports are in preview and available to admins only for now.")
    ).toBeInTheDocument();
    expect(mockFetchTaxYearOverview).not.toHaveBeenCalled();
    expect(mockListUserAccounts).not.toHaveBeenCalled();
    expect(mockFetchTaxReportSummary).not.toHaveBeenCalled();
  });

  it("offers all years and each tax year, defaulting to the newest finished year", async () => {
    renderReports();

    const tiles = await screen.findAllByRole("button", { name: /^(All years|20\d\d) / });
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      "All years532 closed trades",
      "2026120 closed trades",
      "2025412 closed trades",
    ]);
    expect(tiles[2]).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("heading", { name: "2025 summary" })).toBeInTheDocument();
    expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({ taxYear: 2025, ...NO_FILTERS });
  });

  it("falls back to the current year when no finished year has trades", async () => {
    mockFetchTaxYearOverview.mockResolvedValue(
      buildOverview({ currentTaxYear: 2027, years: [yearItem(2027)] })
    );
    mockFetchTaxReportSummary.mockResolvedValue(emptySummary(2027));

    renderReports();

    expect(await screen.findByRole("button", { name: /^2027 / })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("No closed trades in 2027 match these filters.")).toBeInTheDocument();
  });

  it("reports on every year when All years is picked", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("heading", { name: "2025 summary" });
    await user.click(screen.getByRole("button", { name: /^All years / }));

    expect(await screen.findByRole("heading", { name: "All years summary" })).toBeInTheDocument();
    expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({ taxYear: null, ...NO_FILTERS });
    expect(await screen.findByRole("table", { name: "By year" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "By month" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Margin interest accrued across all years" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Download Excel: Excel workbook" }));
    await waitFor(() =>
      expect(mockDownloadTaxReportExport).toHaveBeenLastCalledWith({
        reportType: "WORKBOOK",
        filters: { taxYear: null, ...NO_FILTERS },
        includeNotes: false,
      })
    );
  });

  it("opens the year named in the URL, including all years", async () => {
    renderReports("/admin/reports?year=all");

    expect(await screen.findByRole("heading", { name: "All years summary" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^All years / })).toHaveAttribute("aria-pressed", "true");
  });

  it("renders per-currency totals, margin interest accrued, the breakdowns and the repurchase callout", async () => {
    renderReports();

    const usdTotals = await screen.findByRole("region", { name: "USD totals" });
    expect(within(usdTotals).getByText(formatMoney(2230.45, "USD"))).toBeInTheDocument();
    expect(within(usdTotals).getByText("31")).toBeInTheDocument();
    expect(within(usdTotals).getByText(formatPercent(19 / 30))).toBeInTheDocument();
    expect(within(usdTotals).getByText(formatMoney(64.35, "USD"))).toBeInTheDocument();

    const cadTotals = screen.getByRole("region", { name: "CAD totals" });
    expect(within(cadTotals).getByText(formatMoney(-500, "CAD"))).toBeInTheDocument();
    expect(within(cadTotals).getByText(formatPercent(4 / 10))).toBeInTheDocument();

    const marginPanel = screen.getByRole("region", { name: "Margin interest accrued" });
    expect(within(marginPanel).getByRole("heading", { name: "Margin interest accrued in 2025" })).toBeInTheDocument();
    expect(within(marginPanel).getByText(formatMoney(41.1, "USD"))).toBeInTheDocument();
    expect(within(marginPanel).getByText("2 margin trades")).toBeInTheDocument();

    expect(screen.getByRole("table", { name: "By month" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "By year" })).not.toBeInTheDocument();
    const accountsTable = screen.getByRole("table", { name: "By account" });
    const tfsaRow = within(accountsTable).getByText("TFSA").closest("tr");
    expect(within(tfsaRow as HTMLElement).getByText("Tax-free")).toBeInTheDocument();
    const symbolsTable = screen.getByRole("table", { name: "Top symbols" });
    expect(within(symbolsTable).getByText("SYM10")).toBeInTheDocument();
    expect(within(symbolsTable).queryByText("SYM11")).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "By asset type" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Taxable vs tax-free" })).toBeInTheDocument();

    const positionsTable = screen.getByRole("table", { name: "Positions" });
    const shortCallsRow = within(positionsTable).getByText("AAPL").closest("tr") as HTMLElement;
    expect(shortCallsRow).toHaveTextContent("AAPL Call Short · USD");
    expect(within(shortCallsRow).getByText((0.7278).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 }))).toBeInTheDocument();
    expect(within(shortCallsRow).getByText(formatMoney(2115, "USD"))).toBeInTheDocument();
    expect(within(shortCallsRow).getAllByText(formatMoney(160.92, "USD"))).toHaveLength(2);

    // Static notes, so screen readers don't announce them as alerts on every filter change.
    expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual([
      expect.stringContaining("7 losses have a same-symbol position"),
      EXPORT_DISCLOSURE,
    ]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows margin interest accrued even when no trade closed in the year", async () => {
    mockFetchTaxReportSummary.mockResolvedValue({
      ...emptySummary(2025),
      marginInterestAccrued: [{ currency: "USD", tradeCount: 1, marginInterest: 10 }],
    });

    renderReports();

    expect(await screen.findByText("No closed trades in 2025 match these filters.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Margin interest accrued in 2025" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "By month" })).not.toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Positions" })).not.toBeInTheDocument();
  });

  it("downloads the PDF report and the Excel workbook with the current filters", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    await user.click(await screen.findByRole("option", { name: "AAPL" }));
    await user.keyboard("{Escape}");
    const filters: TaxReportFilters = { ...NO_FILTERS, taxYear: 2025, symbols: ["AAPL"] };

    await user.click(screen.getByRole("button", { name: "Download PDF: PDF report" }));
    await waitFor(() =>
      expect(mockDownloadTaxReportExport).toHaveBeenLastCalledWith({
        reportType: "PDF_REPORT",
        filters,
        includeNotes: false,
      })
    );
    await user.click(screen.getByRole("button", { name: "Download Excel: Excel workbook" }));
    await waitFor(() =>
      expect(mockDownloadTaxReportExport).toHaveBeenLastCalledWith({
        reportType: "WORKBOOK",
        filters,
        includeNotes: false,
      })
    );
  });

  it("mixes accounts, unassigned trades and symbols in the summary and every export", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    mockListUserAccounts.mockResolvedValue([account("acct-1", "Margin"), account("acct-2", "TFSA", true)]);
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    const exportsPanel = screen.getByRole("region", { name: "Exports" });
    expect(exportsPanel).toHaveTextContent("Files for: 2025 · All accounts · All symbols");
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeDisabled();

    await user.click(screen.getByRole("combobox", { name: "Accounts" }));
    await user.click(await screen.findByRole("option", { name: "Margin" }));
    await user.click(await screen.findByRole("option", { name: "Unassigned" }));
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    await user.click(await screen.findByRole("option", { name: "AAPL" }));
    await user.keyboard(" msft {Enter}{Escape}");

    const expectedFilters: TaxReportFilters = {
      ...NO_FILTERS,
      taxYear: 2025,
      accountIds: ["acct-1"],
      includeUnassigned: true,
      symbols: ["AAPL", "MSFT"],
    };
    await waitFor(() => expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith(expectedFilters));
    expect(exportsPanel).toHaveTextContent("Files for: 2025 · Margin, Unassigned · AAPL, MSFT");

    await user.click(screen.getByLabelText("Include trade notes"));
    await user.click(screen.getByRole("button", { name: "Download CSV: Trade ledger" }));
    await waitFor(() =>
      expect(mockDownloadTaxReportExport).toHaveBeenLastCalledWith({
        reportType: "TRADE_LEDGER",
        filters: expectedFilters,
        includeNotes: true,
      })
    );
    await user.click(screen.getByRole("button", { name: "Download CSV: Transactions" }));
    await waitFor(() =>
      expect(mockDownloadTaxReportExport).toHaveBeenLastCalledWith({
        reportType: "TRANSACTIONS",
        filters: expectedFilters,
        includeNotes: false,
      })
    );

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() =>
      expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({ taxYear: 2025, ...NO_FILTERS })
    );
    expect(exportsPanel).toHaveTextContent("Files for: 2025 · All accounts · All symbols");
  });

  it("exports closed and open trades for every year, each with its own choice to include today", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    // Late evening local time, when the UTC date is already tomorrow west of Greenwich.
    vi.useFakeTimers({ now: new Date(2026, 11, 18, 23, 30), toFake: ["Date"] });
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    await user.click(await screen.findByRole("option", { name: "AAPL" }));
    await user.keyboard("{Escape}");
    const filters: TaxReportFilters = { ...NO_FILTERS, taxYear: null, symbols: ["AAPL"] };
    const tradeReports = screen.getByRole("region", { name: "Trade reports" });
    expect(tradeReports).toHaveTextContent("Files for: All years · All accounts · AAPL");
    expect(screen.getByRole("region", { name: "Exports" })).toHaveTextContent(
      "Files for: 2025 · All accounts · AAPL"
    );

    const closedTrades = within(within(tradeReports).getByRole("group", { name: "Closed trades" }));
    await user.click(closedTrades.getByLabelText("Include trades closing today"));
    await user.click(closedTrades.getByRole("button", { name: "Download CSV: Closed trades" }));
    await waitFor(() =>
      expect(mockDownloadTaxReportExport).toHaveBeenLastCalledWith({
        reportType: "CLOSED_TRADES",
        filters,
        today: "2026-12-18",
        includeTradesClosingToday: true,
      })
    );

    const openTrades = within(within(tradeReports).getByRole("group", { name: "Open trades" }));
    expect(openTrades.getByLabelText("Include trades closing today")).not.toBeChecked();
    await user.click(openTrades.getByRole("button", { name: "Download CSV: Open trades" }));
    await waitFor(() =>
      expect(mockDownloadTaxReportExport).toHaveBeenLastCalledWith({
        reportType: "OPEN_TRADES",
        filters,
        today: "2026-12-18",
        includeTradesClosingToday: false,
      })
    );
  });

  it("filters to unassigned trades only", async () => {
    mockListUserAccounts.mockResolvedValue([account("acct-1", "Margin")]);
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    await user.click(screen.getByRole("combobox", { name: "Accounts" }));
    await user.click(await screen.findByRole("option", { name: "Unassigned" }));

    await waitFor(() =>
      expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({
        ...NO_FILTERS,
        taxYear: 2025,
        includeUnassigned: true,
      })
    );
  });

  it("suggests every year's symbols, since the trade reports cover every year", async () => {
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    const symbolOptions = await screen.findAllByRole("option");
    expect(symbolOptions.map((option) => option.textContent)).toEqual(["AAPL", "MSFT", "NVDA", "SHOP"]);
  });

  it("saves the export under the server filename and revokes the object URL", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const savedFiles: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      savedFiles.push({ href: this.href, download: this.download });
    });
    mockDownloadTaxReportExport.mockResolvedValue({
      blob: new Blob(["trade_id\r\n"], { type: "text/csv" }),
      filename: "tradelog-2025-trade-ledger-margin-AAPL.csv",
    });

    renderReports();
    await user.click(await screen.findByRole("button", { name: "Download CSV: Trade ledger" }));

    await waitFor(() =>
      expect(savedFiles).toEqual([
        { href: "blob:tradelog-export", download: "tradelog-2025-trade-ledger-margin-AAPL.csv" },
      ])
    );
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:tradelog-export");
  });

  it("ignores repeat clicks on an export that is downloading without disabling it", async () => {
    const user = userEvent.setup();
    mockDownloadTaxReportExport.mockImplementation(() => new Promise<BlobDownload>(() => {}));

    renderReports();
    const downloadButton = await screen.findByRole("button", { name: "Download CSV: Trade ledger" });
    await user.click(downloadButton);
    expect(downloadButton).toHaveAttribute("aria-disabled", "true");
    expect(downloadButton).not.toBeDisabled();
    await user.click(downloadButton);
    await user.keyboard("{Enter}");

    expect(downloadButton).toHaveFocus();
    expect(mockDownloadTaxReportExport).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed summary with a retry while downloads succeed", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    mockFetchTaxReportSummary
      .mockRejectedValueOnce(new ApiError("Reports are unavailable", 500))
      .mockResolvedValue(buildSummary());
    const user = userEvent.setup();

    renderReports();
    const summarySection = await screen.findByRole("region", { name: "2025 summary" });
    expect(await within(summarySection).findByText("Reports are unavailable")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Download CSV: Trade ledger" }));
    await waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1));
    expect(within(summarySection).getByText("Reports are unavailable")).toBeInTheDocument();

    await user.click(within(summarySection).getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("region", { name: "USD totals" })).toBeInTheDocument();
    expect(screen.queryByText("Reports are unavailable")).not.toBeInTheDocument();
  });

  it("shows a failed export in the section it was started from", async () => {
    mockDownloadTaxReportExport.mockRejectedValue(new ApiError("Account access denied", 403));
    const user = userEvent.setup();

    renderReports();
    await user.click(await screen.findByRole("button", { name: "Download CSV: Transactions" }));

    const exportsPanel = screen.getByRole("region", { name: "Exports" });
    const tradeReports = screen.getByRole("region", { name: "Trade reports" });
    expect(await within(exportsPanel).findByText("Account access denied")).toBeInTheDocument();
    expect(within(tradeReports).queryByText("Account access denied")).not.toBeInTheDocument();

    await user.click(within(tradeReports).getByRole("button", { name: "Download CSV: Open trades" }));
    expect(await within(tradeReports).findByText("Account access denied")).toBeInTheDocument();
    expect(authState.logout).not.toHaveBeenCalled();
  });

  it("shows both errors when a trade export and a tax export fail at the same time", async () => {
    const rejectExport: Partial<Record<TaxReportExportRequest["reportType"], (error: Error) => void>> = {};
    mockDownloadTaxReportExport.mockImplementation(
      ({ reportType }) =>
        new Promise<BlobDownload>((_, reject) => {
          rejectExport[reportType] = reject;
        })
    );
    const user = userEvent.setup();

    renderReports();
    await user.click(await screen.findByRole("button", { name: "Download CSV: Open trades" }));
    await user.click(screen.getByRole("button", { name: "Download PDF: PDF report" }));
    await act(async () => {
      rejectExport.OPEN_TRADES?.(new ApiError("Open trades failed", 500));
      rejectExport.PDF_REPORT?.(new ApiError("PDF failed", 500));
    });

    const tradeReports = within(screen.getByRole("region", { name: "Trade reports" }));
    const taxExports = within(screen.getByRole("region", { name: "Exports" }));
    expect(tradeReports.getByText("Open trades failed")).toBeInTheDocument();
    expect(taxExports.getByText("PDF failed")).toBeInTheDocument();
  });

  it("hides the summary for the previous filters while the new one loads", async () => {
    let resolveFiltered: (summary: TaxReportSummary) => void = () => {};
    mockFetchTaxReportSummary.mockImplementation(async (filters) =>
      filters.symbols?.length
        ? new Promise<TaxReportSummary>((resolve) => (resolveFiltered = resolve))
        : buildSummary({ taxYear: filters.taxYear ?? null })
    );
    const user = userEvent.setup();

    renderReports();
    expect(await screen.findByRole("region", { name: "USD totals" })).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    await user.click(await screen.findByRole("option", { name: "AAPL" }));
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("region", { name: "USD totals" })).not.toBeInTheDocument());
    expect(screen.queryByRole("table", { name: "Positions" })).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Loading summary" })).toBeInTheDocument();

    await act(async () => resolveFiltered(buildSummary({ tradeCount: 3 })));
    expect(await screen.findByRole("region", { name: "USD totals" })).toBeInTheDocument();
  });

  it("clears one session's filters and export options before the next sign-in", async () => {
    authState.logout = vi.fn(() => {
      authState.user = null;
      authState.token = null;
      authState.profile = null;
    });
    const user = userEvent.setup();
    const router = renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    await user.click(screen.getByLabelText("Include trade notes"));
    await user.click(screen.getAllByLabelText("Include trades closing today")[0]);
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    await user.click(await screen.findByRole("option", { name: "AAPL" }));
    await user.keyboard("{Escape}");
    mockFetchTaxReportSummary.mockRejectedValueOnce(new ApiError("Unauthorized", 401));
    await user.click(screen.getByRole("button", { name: /^All years / }));
    expect(await screen.findByText("Your session expired. Sign in again to view your reports.")).toBeInTheDocument();

    authState.user = { sub: "user-2", email: "other-admin@example.com" };
    authState.token = "cookie-session";
    authState.profile = { id: "profile-2", admin: true };
    await act(() => router.navigate("/admin/reports"));

    await screen.findByRole("region", { name: "USD totals" });
    expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({ taxYear: 2025, ...NO_FILTERS });
    expect(screen.getByLabelText("Include trade notes")).not.toBeChecked();
    expect(screen.getAllByLabelText("Include trades closing today")[0]).not.toBeChecked();
  });

  it("drops a tax year overview that arrives after its session ended", async () => {
    authState.logout = vi.fn(() => {
      authState.user = null;
      authState.token = null;
      authState.profile = null;
    });
    let resolveStaleOverview: (overview: TaxYearOverview) => void = () => {};
    let resolveNewOverview: (overview: TaxYearOverview) => void = () => {};
    mockFetchTaxYearOverview
      .mockImplementationOnce(() => new Promise<TaxYearOverview>((resolve) => (resolveStaleOverview = resolve)))
      .mockImplementationOnce(() => new Promise<TaxYearOverview>((resolve) => (resolveNewOverview = resolve)));
    mockListUserAccounts.mockRejectedValueOnce(new ApiError("Unauthorized", 401));

    const router = renderReports();
    expect(await screen.findByText("Your session expired. Sign in again to view your reports.")).toBeInTheDocument();
    authState.user = { sub: "user-2", email: "other-admin@example.com" };
    authState.token = "cookie-session";
    authState.profile = { id: "profile-2", admin: true };
    await act(() => router.navigate("/admin/reports"));
    await act(async () => resolveStaleOverview(buildOverview({ years: [yearItem(2019, 9)] })));

    expect(screen.getByRole("progressbar", { name: "Loading tax years" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^2019 / })).not.toBeInTheDocument();

    await act(async () => resolveNewOverview(buildOverview()));
    expect(await screen.findByRole("button", { name: /^2025 / })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^2019 / })).not.toBeInTheDocument();
  });

  it("defaults to the newest finished year whatever order the years arrive in", async () => {
    mockFetchTaxYearOverview.mockResolvedValue(
      buildOverview({
        years: [
          yearItem(2023, 5),
          yearItem(2026, 120),
          yearItem(2025, 412),
          yearItem(2024, 7),
        ],
      })
    );

    renderReports();

    expect(await screen.findByRole("heading", { name: "2025 summary" })).toBeInTheDocument();
  });

  it("shows fractional position quantities to eight decimals", async () => {
    mockFetchTaxReportSummary.mockResolvedValue(
      buildSummary({
        positions: [{ ...shortCallsPosition(), instrument: "STOCK", direction: "LONG", quantity: 0.00041234 }],
      })
    );

    renderReports();

    const positionsTable = await screen.findByRole("table", { name: "Positions" });
    expect(within(positionsTable).getByText((0.00041234).toLocaleString(undefined, { maximumFractionDigits: 8 })))
      .toBeInTheDocument();
  });

  it("keeps an over-long ticker visible as an error instead of widening the report to all symbols", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    const callsBefore = mockFetchTaxReportSummary.mock.calls.length;
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    await user.keyboard("abcdefghijklm{Enter}{Escape}");

    const message = "Tickers are at most 12 characters: ABCDEFGHIJKLM";
    expect(await screen.findAllByText(message)).not.toHaveLength(0);
    expect(screen.getByRole("combobox", { name: "Symbols" })).toHaveAttribute("aria-invalid", "true");
    expect(mockFetchTaxReportSummary).toHaveBeenCalledTimes(callsBefore);
    await user.click(screen.getByRole("button", { name: "Download CSV: Transactions" }));
    expect(mockDownloadTaxReportExport).not.toHaveBeenCalled();
  });

  it("drops a download that finishes after the page was left", async () => {
    const savedFiles: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      savedFiles.push(this.download);
    });
    let resolveDownload: (download: BlobDownload) => void = () => {};
    mockDownloadTaxReportExport.mockImplementation(
      () => new Promise<BlobDownload>((resolve) => (resolveDownload = resolve))
    );
    const user = userEvent.setup();

    const router = renderReports();
    await user.click(await screen.findByRole("button", { name: "Download CSV: Transactions" }));
    await act(() => router.navigate("/admin"));
    await act(async () =>
      resolveDownload({ blob: new Blob(["x"], { type: "text/csv" }), filename: "tradelog-2025-transactions.csv" })
    );

    expect(screen.getByText("Admin page")).toBeInTheDocument();
    expect(savedFiles).toEqual([]);
  });

  it("signs out with a session-expired prompt on 401", async () => {
    authState.logout = vi.fn(() => {
      authState.user = null;
      authState.token = null;
      authState.profile = null;
    });
    mockFetchTaxYearOverview.mockRejectedValue(new ApiError("Unauthorized", 401));

    renderReports();

    expect(
      await screen.findByText("Your session expired. Sign in again to view your reports.")
    ).toBeInTheDocument();
    expect(authState.logout).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });
});
