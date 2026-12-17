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
  TaxYearCheckoutResponse,
  TaxYearOverview,
  TaxYearOverviewItem,
  TaxYearPass,
  TradingAccount,
} from "../api/types";
import Reports, { EXPORT_DISCLOSURE, PENDING_CHECKOUT_YEAR_STORAGE_KEY } from "../routes/reports";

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
const mockFetchTaxYearPasses = vi.fn<() => Promise<TaxYearPass[]>>();
const mockStartTaxYearCheckout = vi.fn<(taxYear: number) => Promise<TaxYearCheckoutResponse>>();

vi.mock("../api/reports", () => ({
  fetchTaxYearOverview: () => mockFetchTaxYearOverview(),
  fetchTaxReportSummary: (filters: TaxReportFilters) => mockFetchTaxReportSummary(filters),
  downloadTaxReportExport: (exportRequest: TaxReportExportRequest) =>
    mockDownloadTaxReportExport(exportRequest),
}));

vi.mock("../api/users", () => ({
  listUserAccounts: () => mockListUserAccounts(),
}));

vi.mock("../api/billing", () => ({
  fetchTaxYearPasses: () => mockFetchTaxYearPasses(),
  startTaxYearCheckout: (taxYear: number) => mockStartTaxYearCheckout(taxYear),
}));

const NO_FILTERS: Omit<TaxReportFilters, "taxYear"> = {
  accountIds: [],
  includeUnassigned: false,
  symbols: [],
  assetTypes: [],
  currencies: [],
  directions: [],
};

function yearItem(taxYear: number, overrides: Partial<TaxYearOverviewItem> = {}): TaxYearOverviewItem {
  return {
    taxYear,
    closedTradeCount: 0,
    symbols: [],
    passStatus: null,
    unlocked: false,
    purchasable: true,
    ...overrides,
  };
}

// A signed-in user without passes: every year locked and purchasable.
function buildOverview(overrides: Partial<TaxYearOverview> = {}): TaxYearOverview {
  return {
    currentTaxYear: 2026,
    checkoutEnabled: true,
    price: { amountCents: 3900, currency: "CAD" },
    allYearsUnlocked: false,
    years: [
      yearItem(2026, { closedTradeCount: 120, symbols: ["NVDA", "SHOP"] }),
      yearItem(2025, { closedTradeCount: 412, symbols: ["AAPL", "MSFT"] }),
    ],
    ...overrides,
  };
}

// An admin reads every year, and all years, without a pass.
function adminOverview(overrides: Partial<TaxYearOverview> = {}): TaxYearOverview {
  const overview = buildOverview(overrides);
  return {
    ...overview,
    allYearsUnlocked: true,
    years: overview.years.map((item) => ({ ...item, unlocked: true })),
  };
}

// A buyer whose 2025 pass is PAID.
function unlockedOverview() {
  return buildOverview({
    years: [
      yearItem(2026, { closedTradeCount: 120, symbols: ["NVDA", "SHOP"] }),
      yearItem(2025, {
        closedTradeCount: 412,
        symbols: ["AAPL", "MSFT"],
        passStatus: "PAID",
        unlocked: true,
        purchasable: false,
      }),
    ],
  });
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

function renderReports(initialEntry = "/reports") {
  const router = createMemoryRouter(
    [
      { path: "/reports", element: <Reports /> },
      { path: "/", element: <div>Home page</div> },
    ],
    { initialEntries: [initialEntry] }
  );
  render(<RouterProvider router={router} />);
  return router;
}

function useFakeTimersWithUser() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

describe("Reports route", () => {
  beforeEach(() => {
    authState.user = { sub: "user-1", email: "admin@example.com" };
    authState.token = "cookie-session";
    authState.profile = { id: "profile-1", admin: true };
    authState.initializing = false;
    authState.logout = vi.fn();
    mockFetchTaxYearOverview.mockReset().mockResolvedValue(adminOverview());
    mockListUserAccounts.mockReset().mockResolvedValue([]);
    mockFetchTaxYearPasses.mockReset().mockResolvedValue([]);
    mockStartTaxYearCheckout.mockReset();
    window.sessionStorage.clear();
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

    expect(screen.getByRole("heading", { name: "Tax reports" })).toBeInTheDocument();
    expect(screen.getByText(/one-time payment per tax year, no subscription/i)).toBeInTheDocument();
    expect(screen.getByText("Sign in to view your tax years, unlock reports, and download exports.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(mockFetchTaxYearOverview).not.toHaveBeenCalled();
  });

  it("offers no All years tile and defaults to the newest finished year a pass unlocked", async () => {
    mockFetchTaxYearOverview.mockResolvedValue(unlockedOverview());

    renderReports();

    const tiles = await screen.findAllByRole("button", { name: /^(All years|20\d\d) / });
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      "2026120 closed tradesLocked",
      "2025412 closed tradesUnlocked",
    ]);
    expect(tiles[1]).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Admin: all years unlocked")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "2025 summary" })).toBeInTheDocument();
    expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({ taxYear: 2025, ...NO_FILTERS });
  });

  it("ignores a requested all-years view for users without admin access", async () => {
    mockFetchTaxYearOverview.mockResolvedValue(unlockedOverview());

    renderReports("/reports?year=all");

    expect(await screen.findByRole("heading", { name: "2025 summary" })).toBeInTheDocument();
    expect(mockFetchTaxReportSummary).not.toHaveBeenCalledWith(expect.objectContaining({ taxYear: null }));
  });

  it("offers all years and each tax year, defaulting to the newest finished year", async () => {
    renderReports();

    const tiles = await screen.findAllByRole("button", { name: /^(All years|20\d\d) / });
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      "All years532 closed trades",
      "2026120 closed tradesUnlocked",
      "2025412 closed tradesUnlocked",
    ]);
    expect(screen.getByText("Admin: all years unlocked")).toBeInTheDocument();
    expect(tiles[2]).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("heading", { name: "2025 summary" })).toBeInTheDocument();
    expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({ taxYear: 2025, ...NO_FILTERS });
  });

  it("falls back to the current year when no finished year has trades", async () => {
    mockFetchTaxYearOverview.mockResolvedValue(
      adminOverview({ currentTaxYear: 2027, years: [yearItem(2027)] })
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
    renderReports("/reports?year=all");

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

  it("suggests the selected year's symbols, or every year's for all years", async () => {
    const user = userEvent.setup();

    renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    const yearOptions = await screen.findAllByRole("option");
    expect(yearOptions.map((option) => option.textContent)).toEqual(["AAPL", "MSFT"]);
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: /^All years / }));
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    const allYearOptions = await screen.findAllByRole("option");
    expect(allYearOptions.map((option) => option.textContent)).toEqual(["AAPL", "MSFT", "NVDA", "SHOP"]);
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

  it("shows a failed export next to the export buttons", async () => {
    mockDownloadTaxReportExport.mockRejectedValue(new ApiError("Account access denied", 403));
    const user = userEvent.setup();

    renderReports();
    await user.click(await screen.findByRole("button", { name: "Download CSV: Transactions" }));

    const exportsPanel = screen.getByRole("region", { name: "Exports" });
    expect(await within(exportsPanel).findByText("Account access denied")).toBeInTheDocument();
    expect(authState.logout).not.toHaveBeenCalled();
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

  it("clears one session's filters and notes choice before the next sign-in", async () => {
    authState.logout = vi.fn(() => {
      authState.user = null;
      authState.token = null;
      authState.profile = null;
    });
    const user = userEvent.setup();
    const router = renderReports();
    await screen.findByRole("region", { name: "USD totals" });
    await user.click(screen.getByLabelText("Include trade notes"));
    await user.click(screen.getByRole("combobox", { name: "Symbols" }));
    await user.click(await screen.findByRole("option", { name: "AAPL" }));
    await user.keyboard("{Escape}");
    mockFetchTaxReportSummary.mockRejectedValueOnce(new ApiError("Unauthorized", 401));
    await user.click(screen.getByRole("button", { name: /^All years / }));
    expect(await screen.findByText("Your session expired. Sign in again to view your tax reports.")).toBeInTheDocument();

    authState.user = { sub: "user-2", email: "other-admin@example.com" };
    authState.token = "cookie-session";
    authState.profile = { id: "profile-2", admin: true };
    await act(() => router.navigate("/reports"));

    await screen.findByRole("region", { name: "USD totals" });
    expect(mockFetchTaxReportSummary).toHaveBeenLastCalledWith({ taxYear: 2025, ...NO_FILTERS });
    expect(screen.getByLabelText("Include trade notes")).not.toBeChecked();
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
    expect(await screen.findByText("Your session expired. Sign in again to view your tax reports.")).toBeInTheDocument();
    authState.user = { sub: "user-2", email: "other-admin@example.com" };
    authState.token = "cookie-session";
    authState.profile = { id: "profile-2", admin: true };
    await act(() => router.navigate("/reports"));
    await act(async () => resolveStaleOverview(adminOverview({ years: [yearItem(2019, { closedTradeCount: 9 })] })));

    expect(screen.getByRole("progressbar", { name: "Loading tax years" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^2019 / })).not.toBeInTheDocument();

    await act(async () => resolveNewOverview(adminOverview()));
    expect(await screen.findByRole("button", { name: /^2025 / })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^2019 / })).not.toBeInTheDocument();
  });

  it("defaults to the newest finished year whatever order the years arrive in", async () => {
    mockFetchTaxYearOverview.mockResolvedValue(
      adminOverview({
        years: [
          yearItem(2023, { closedTradeCount: 5 }),
          yearItem(2026, { closedTradeCount: 120 }),
          yearItem(2025, { closedTradeCount: 412 }),
          yearItem(2024, { closedTradeCount: 7 }),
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
    await act(() => router.navigate("/"));
    await act(async () =>
      resolveDownload({ blob: new Blob(["x"], { type: "text/csv" }), filename: "tradelog-2025-transactions.csv" })
    );

    expect(screen.getByText("Home page")).toBeInTheDocument();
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
      await screen.findByText("Your session expired. Sign in again to view your tax reports.")
    ).toBeInTheDocument();
    expect(authState.logout).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });
  describe("locked year", () => {
    const originalLocation = Object.getOwnPropertyDescriptor(window, "location");
    const assign = vi.fn();

    beforeEach(() => {
      mockFetchTaxYearOverview.mockResolvedValue(buildOverview());
      assign.mockReset();
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { href: "http://localhost:3000/reports", origin: "http://localhost:3000", assign },
      });
    });

    afterEach(() => {
      if (originalLocation) {
        Object.defineProperty(window, "location", originalLocation);
      }
    });

    it("shows the price and what is included, then opens the https Payment Link", async () => {
      const checkoutUrl = "https://buy.stripe.com/test_abc?client_reference_id=pass-1";
      mockStartTaxYearCheckout.mockResolvedValue({ checkoutUrl });

      renderReports("/reports?year=2025");

      const unlockButton = await screen.findByRole("button", { name: "Unlock 2025" });
      const price = new Intl.NumberFormat(undefined, { style: "currency", currency: "CAD" }).format(39);
      expect(screen.getByText(price)).toBeInTheDocument();
      expect(screen.getByText("412 closed trades recorded in 2025.")).toBeInTheDocument();
      expect(screen.getByText("Summary in the app, filtered by account and symbol")).toBeInTheDocument();
      expect(screen.getByText("PDF report")).toBeInTheDocument();
      expect(screen.getByText("Excel workbook")).toBeInTheDocument();
      expect(screen.getByText("Transactions CSV")).toBeInTheDocument();
      expect(screen.getByText("Trade ledger CSV")).toBeInTheDocument();
      expect(screen.getByText(EXPORT_DISCLOSURE)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute(
        "href",
        "/terms-of-service"
      );

      await userEvent.click(unlockButton);

      await waitFor(() => expect(assign).toHaveBeenCalledWith(checkoutUrl));
      expect(mockStartTaxYearCheckout).toHaveBeenCalledWith(2025);
      expect(window.sessionStorage.getItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY)).toBe("2025");
      expect(mockFetchTaxReportSummary).not.toHaveBeenCalled();
    });

    it("locks every year and unlock button while checkout is starting", async () => {
      let resolveCheckout: (response: TaxYearCheckoutResponse) => void = () => {};
      mockStartTaxYearCheckout.mockImplementation(
        () => new Promise<TaxYearCheckoutResponse>((resolve) => (resolveCheckout = resolve))
      );
      const user = userEvent.setup({ pointerEventsCheck: 0 });

      renderReports("/reports?year=2025");
      await user.click(await screen.findByRole("button", { name: "Unlock 2025" }));

      const tile2026 = screen.getByRole("button", { name: /^2026 / });
      expect(tile2026).toBeDisabled();
      expect(screen.getByRole("button", { name: /^2025 / })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Unlock 2025" })).toBeDisabled();
      await user.click(tile2026);
      expect(screen.getByRole("region", { name: "Unlock 2025" })).toBeInTheDocument();
      expect(mockStartTaxYearCheckout).toHaveBeenCalledTimes(1);

      const checkoutUrl = "https://buy.stripe.com/test_abc?client_reference_id=pass-2025";
      await act(async () => resolveCheckout({ checkoutUrl }));

      expect(assign).toHaveBeenCalledWith(checkoutUrl);
      expect(window.sessionStorage.getItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY)).toBe("2025");
    });

    it("stays on the app when the user leaves while checkout is starting", async () => {
      let resolveCheckout: (response: TaxYearCheckoutResponse) => void = () => {};
      mockStartTaxYearCheckout.mockImplementation(
        () => new Promise<TaxYearCheckoutResponse>((resolve) => (resolveCheckout = resolve))
      );
      const user = userEvent.setup();

      renderReports("/reports?year=2025");
      await user.click(await screen.findByRole("button", { name: "Unlock 2025" }));
      await user.click(screen.getByRole("link", { name: "Back to app" }));
      expect(await screen.findByText("Home page")).toBeInTheDocument();

      await act(async () => resolveCheckout({ checkoutUrl: "https://buy.stripe.com/test_abc" }));

      expect(assign).not.toHaveBeenCalled();
      expect(window.sessionStorage.getItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY)).toBeNull();
    });

    it("lets the user start again when the Stripe page never loads", async () => {
      const user = useFakeTimersWithUser();
      mockStartTaxYearCheckout.mockResolvedValue({ checkoutUrl: "https://buy.stripe.com/test_abc" });

      renderReports("/reports?year=2025");
      await user.click(await screen.findByRole("button", { name: "Unlock 2025" }));
      await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
      expect(screen.getByRole("button", { name: "Unlock 2025" })).toBeDisabled();

      await act(() => vi.advanceTimersByTimeAsync(10_000));

      expect(screen.getByRole("button", { name: "Unlock 2025" })).toBeEnabled();
      expect(screen.getByRole("button", { name: /^2026 / })).toBeEnabled();
    });

    it("resets checkout on a back navigation from Stripe without a stale recovery timer", async () => {
      const user = useFakeTimersWithUser();
      mockStartTaxYearCheckout
        .mockResolvedValueOnce({ checkoutUrl: "https://buy.stripe.com/test_abc" })
        .mockImplementationOnce(() => new Promise<TaxYearCheckoutResponse>(() => {}));

      renderReports("/reports?year=2025");
      await user.click(await screen.findByRole("button", { name: "Unlock 2025" }));
      await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
      await act(() => vi.advanceTimersByTimeAsync(2_000));

      act(() => {
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });
      const unlockButton = screen.getByRole("button", { name: "Unlock 2025" });
      expect(unlockButton).toBeEnabled();
      await user.click(unlockButton);
      expect(unlockButton).toBeDisabled();

      await act(() => vi.advanceTimersByTimeAsync(9_000));

      expect(unlockButton).toBeDisabled();
      expect(mockStartTaxYearCheckout).toHaveBeenCalledTimes(2);
    });

    it("omits the price when none is configured", async () => {
      mockFetchTaxYearOverview.mockResolvedValue(buildOverview({ price: null }));

      renderReports("/reports?year=2025");

      expect(await screen.findByRole("button", { name: "Unlock 2025" })).toBeEnabled();
      expect(screen.queryByText(/39/)).not.toBeInTheDocument();
      expect(screen.getByText(/one-time payment for the 2025 tax year pass/i)).toBeInTheDocument();
    });

    it.each(["javascript:alert(1)", "http://buy.stripe.com/test_abc"])(
      "refuses to open a non-https checkout URL (%s)",
      async (checkoutUrl) => {
        mockStartTaxYearCheckout.mockResolvedValue({ checkoutUrl });

        renderReports("/reports?year=2025");
        const unlockButton = await screen.findByRole("button", { name: "Unlock 2025" });
        await userEvent.click(unlockButton);

        expect(await screen.findByText("Checkout link is invalid. Try again later.")).toBeInTheDocument();
        expect(assign).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY)).toBeNull();
        expect(unlockButton).toBeEnabled();
      }
    );

    it("shows checkout conflicts next to the unlock button and refreshes the overview", async () => {
      mockStartTaxYearCheckout.mockRejectedValue(
        new ApiError("A payment for tax year 2025 is still processing", 409)
      );

      renderReports("/reports?year=2025");
      await userEvent.click(await screen.findByRole("button", { name: "Unlock 2025" }));

      const panel = screen.getByRole("region", { name: "Unlock 2025" });
      expect(
        await within(panel).findByText("A payment for tax year 2025 is still processing")
      ).toBeInTheDocument();
      await waitFor(() => expect(mockFetchTaxYearOverview).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(mockFetchTaxYearPasses).toHaveBeenCalledTimes(2));
      expect(assign).not.toHaveBeenCalled();
    });

    it("disables the unlock button when checkout is not configured", async () => {
      mockFetchTaxYearOverview.mockResolvedValue(
        buildOverview({
          checkoutEnabled: false,
          years: [
            yearItem(2026, { purchasable: false }),
            yearItem(2025, { closedTradeCount: 412, purchasable: false }),
          ],
        })
      );

      renderReports("/reports?year=2025");

      expect(await screen.findByRole("button", { name: "Unlock 2025" })).toBeDisabled();
      expect(screen.getByText("Checkout is not available yet.")).toBeInTheDocument();
    });

    it("disables the unlock button for a year that is not purchasable", async () => {
      mockFetchTaxYearOverview.mockResolvedValue(
        buildOverview({
          years: [yearItem(2026), yearItem(1999, { closedTradeCount: 1, purchasable: false })],
        })
      );

      renderReports("/reports?year=1999");

      expect(await screen.findByRole("button", { name: "Unlock 1999" })).toBeDisabled();
      expect(screen.getByText("This tax year can't be unlocked.")).toBeInTheDocument();
      expect(screen.queryByText("Checkout is not available yet.")).not.toBeInTheDocument();
    });

    it("says when a year that hasn't started can be unlocked", async () => {
      // A trade logged with a future close date lists its year before the year starts.
      mockFetchTaxYearOverview.mockResolvedValue(
        buildOverview({
          currentTaxYear: 2026,
          years: [yearItem(2027, { closedTradeCount: 1, purchasable: false }), yearItem(2026)],
        })
      );

      renderReports("/reports?year=2027");

      expect(await screen.findByRole("button", { name: "Unlock 2027" })).toBeDisabled();
      expect(
        screen.getByText("The 2027 tax year hasn't started yet. You can unlock it from January 1, 2027.")
      ).toBeInTheDocument();
      expect(screen.queryByText("This tax year can't be unlocked.")).not.toBeInTheDocument();
    });

    it("explains a payment that is still processing", async () => {
      mockFetchTaxYearOverview.mockResolvedValue(
        buildOverview({
          years: [
            yearItem(2026),
            yearItem(2025, { closedTradeCount: 412, passStatus: "PROCESSING", purchasable: false }),
          ],
        })
      );

      renderReports("/reports?year=2025");

      expect(
        await screen.findByText("Payment processing — reports unlock when your payment clears.")
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unlock 2025" })).toBeDisabled();
      expect(screen.getByRole("button", { name: /^2025 / })).toHaveTextContent("Processing");
    });

    it("offers a retry after a failed payment and warns before paying again", async () => {
      mockFetchTaxYearOverview.mockResolvedValue(
        buildOverview({
          years: [yearItem(2026), yearItem(2025, { closedTradeCount: 412, passStatus: "FAILED" })],
        })
      );

      renderReports("/reports?year=2025");

      expect(
        await screen.findByText("Your last payment for 2025 did not go through. You can try again.")
      ).toBeInTheDocument();
      expect(
        screen.getByText("Already paid? Confirmation can take a minute, so refresh before paying again.")
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unlock 2025" })).toBeEnabled();
    });
  });

  describe("a year a pass unlocked", () => {
    beforeEach(() => {
      mockFetchTaxYearOverview.mockResolvedValue(unlockedOverview());
    });

    it("refetches the overview and passes and shows the unlock panel when an export returns 403", async () => {
      const paidPass: TaxYearPass = {
        id: "pass-2025",
        taxYear: 2025,
        status: "PAID",
        amountTotal: 3900,
        currency: "CAD",
        paidAt: "2026-02-03T18:22:11Z",
        refundedAt: null,
        createdAt: "2026-02-03T18:20:40Z",
      };
      let overview = unlockedOverview();
      let passes = [paidPass];
      mockFetchTaxYearOverview.mockImplementation(async () => overview);
      mockFetchTaxYearPasses.mockImplementation(async () => passes);
      mockDownloadTaxReportExport.mockImplementation(async () => {
        overview = buildOverview({
          years: [
            yearItem(2026, { closedTradeCount: 120 }),
            yearItem(2025, { closedTradeCount: 412, passStatus: "REFUNDED" }),
          ],
        });
        passes = [{ ...paidPass, status: "REFUNDED", refundedAt: "2026-03-01T12:00:00Z" }];
        throw new ApiError("Tax year pass required for 2025", 403);
      });

      renderReports();
      const history = await screen.findByRole("table", { name: "Purchase history" });
      const passRow = () => within(history).getAllByRole("row")[1];
      expect(passRow()).toHaveTextContent("Paid");
      await userEvent.click(await screen.findByRole("button", { name: "Download CSV: Trade ledger" }));

      expect(await screen.findByRole("button", { name: "Unlock 2025" })).toBeEnabled();
      expect(screen.getByText("Your 2025 tax year pass was refunded.")).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "USD totals" })).not.toBeInTheDocument();
      expect(screen.queryByText("Tax year pass required for 2025")).not.toBeInTheDocument();
      await waitFor(() => expect(passRow()).toHaveTextContent("Refunded"));
      expect(mockFetchTaxYearOverview).toHaveBeenCalledTimes(2);
      expect(mockFetchTaxYearPasses).toHaveBeenCalledTimes(2);
    });

    it("keeps a 403 message when the overview can't be refetched", async () => {
      mockFetchTaxYearOverview
        .mockResolvedValueOnce(unlockedOverview())
        .mockRejectedValue(new ApiError("Service unavailable", 503));
      mockFetchTaxReportSummary.mockRejectedValue(new ApiError("Account access denied", 403));

      renderReports();

      const summarySection = await screen.findByRole("region", { name: "2025 summary" });
      expect(await within(summarySection).findByText("Account access denied")).toBeInTheDocument();
      expect(mockFetchTaxYearOverview).toHaveBeenCalledTimes(2);
    });

  });

  describe("purchase history", () => {
    beforeEach(() => {
      mockFetchTaxYearOverview.mockResolvedValue(buildOverview());
    });

    const historyPass = (overrides: Partial<TaxYearPass> & Pick<TaxYearPass, "id">): TaxYearPass => ({
      taxYear: 2025,
      status: "PAID",
      amountTotal: 3900,
      currency: "CAD",
      paidAt: "2026-02-03T18:22:11Z",
      refundedAt: null,
      createdAt: "2026-02-03T18:20:40Z",
      ...overrides,
    });
    const abandonedCheckout = historyPass({
      id: "pass-pending",
      taxYear: 2026,
      status: "PENDING",
      amountTotal: null,
      currency: null,
      paidAt: null,
      createdAt: "2026-03-01T10:00:00Z",
    });

    it("lists every pass except abandoned checkouts", async () => {
      mockFetchTaxYearPasses.mockResolvedValue([
        abandonedCheckout,
        historyPass({ id: "pass-paid" }),
        historyPass({ id: "pass-processing", taxYear: 2024, status: "PROCESSING", paidAt: null }),
        historyPass({
          id: "pass-refunded",
          taxYear: 2023,
          status: "REFUNDED",
          refundedAt: "2026-02-10T09:00:00Z",
        }),
        historyPass({
          id: "pass-failed",
          taxYear: 2022,
          status: "FAILED",
          amountTotal: null,
          currency: null,
          paidAt: null,
        }),
      ]);

      renderReports();

      const history = await screen.findByRole("table", { name: "Purchase history" });
      const [, paidRow, processingRow, refundedRow, failedRow, ...otherRows] =
        within(history).getAllByRole("row");
      expect(otherRows).toHaveLength(0);
      expect(within(history).queryByText("Pending")).not.toBeInTheDocument();
      expect(within(history).queryByText("2026")).not.toBeInTheDocument();
      expect(paidRow).toHaveTextContent("2025");
      expect(paidRow).toHaveTextContent("Paid");
      expect(paidRow).toHaveTextContent(
        new Intl.NumberFormat(undefined, { style: "currency", currency: "CAD" }).format(39)
      );
      expect(paidRow).toHaveTextContent(
        new Date("2026-02-03T18:22:11Z").toLocaleDateString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      );
      expect(processingRow).toHaveTextContent("2024");
      expect(processingRow).toHaveTextContent("Processing");
      expect(within(processingRow).getAllByText("—")).toHaveLength(1);
      expect(refundedRow).toHaveTextContent("2023");
      expect(refundedRow).toHaveTextContent("Refunded");
      expect(failedRow).toHaveTextContent("2022");
      expect(failedRow).toHaveTextContent("Failed");
      expect(within(failedRow).getAllByText("—")).toHaveLength(2);
    });

    it.each<[string, TaxYearPass[]]>([
      ["only abandoned checkouts remain", [abandonedCheckout]],
      ["there are no passes", []],
    ])("is hidden when %s", async (_, loadedPasses) => {
      let resolvePasses: (passes: TaxYearPass[]) => void = () => {};
      mockFetchTaxYearPasses.mockImplementation(
        () => new Promise<TaxYearPass[]>((resolve) => (resolvePasses = resolve))
      );

      renderReports();
      await screen.findByRole("heading", { name: /^Unlock 20\d\d$/ });
      await act(async () => resolvePasses(loadedPasses));

      expect(screen.queryByRole("region", { name: "Purchase history" })).not.toBeInTheDocument();
    });
  });

  describe("checkout return", () => {
    const pendingOverview = () =>
      buildOverview({
        years: [
          yearItem(2026, { closedTradeCount: 120 }),
          yearItem(2025, { closedTradeCount: 412, passStatus: "PENDING" }),
        ],
      });

    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("polls until the pending year is PAID, then selects it and cleans up", async () => {
      window.sessionStorage.setItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY, "2025");
      let paid = false;
      mockFetchTaxYearOverview.mockImplementation(async () =>
        paid ? unlockedOverview() : pendingOverview()
      );

      const router = renderReports("/reports?checkout=success&session_id=cs_test_123");
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(screen.getByText(/payment received — confirming your tax year pass/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unlock 2025" })).toBeDisabled();
      expect(screen.getByRole("button", { name: /^2025 / })).toHaveAttribute("aria-pressed", "true");

      await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(screen.getByText(/payment received — confirming/i)).toBeInTheDocument();
      expect(router.state.location.search).toBe("?checkout=success&session_id=cs_test_123");

      paid = true;
      await act(() => vi.advanceTimersByTimeAsync(2_000));

      expect(
        screen.getByText("Your 2025 tax year pass is active. Reports and exports are unlocked.")
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^2025 / })).toHaveAttribute("aria-pressed", "true");
      expect(router.state.location.search).toBe("?year=2025");
      expect(window.sessionStorage.getItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY)).toBeNull();
      expect(mockFetchTaxReportSummary).toHaveBeenCalledWith({ taxYear: 2025, ...NO_FILTERS });

      const callsAfterPaid = mockFetchTaxYearOverview.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(mockFetchTaxYearOverview).toHaveBeenCalledTimes(callsAfterPaid);
    });

    describe("without the stored pending year", () => {
      const returnedAt = new Date("2026-02-01T18:00:00Z");
      const buildPass = (overrides: Partial<TaxYearPass>): TaxYearPass => ({
        id: "pass-2025",
        taxYear: 2025,
        status: "PENDING",
        amountTotal: null,
        currency: null,
        paidAt: null,
        refundedAt: null,
        createdAt: "2026-01-10T12:00:00Z",
        ...overrides,
      });
      // Checkout reused the older 2025 pass, so the abandoned 2026 attempt has the newer createdAt.
      const abandoned2026Pass = buildPass({
        id: "pass-2026",
        taxYear: 2026,
        createdAt: "2026-01-20T12:00:00Z",
      });
      const paid2025Pass = buildPass({
        status: "PAID",
        amountTotal: 3900,
        currency: "CAD",
        paidAt: "2026-02-01T17:59:58Z",
      });
      const bothPendingOverview = () =>
        buildOverview({
          years: [
            yearItem(2026, { closedTradeCount: 120, passStatus: "PENDING" }),
            yearItem(2025, { closedTradeCount: 412, passStatus: "PENDING" }),
          ],
        });
      const paid2025Overview = () =>
        buildOverview({
          years: [
            yearItem(2026, { closedTradeCount: 120, passStatus: "PENDING" }),
            yearItem(2025, {
              closedTradeCount: 412,
              passStatus: "PAID",
              unlocked: true,
              purchasable: false,
            }),
          ],
        });

      beforeEach(() => {
        vi.setSystemTime(returnedAt);
      });

      it("confirms the pass Stripe just marked PAID instead of the newest unsettled pass", async () => {
        mockFetchTaxYearPasses.mockResolvedValue([abandoned2026Pass, paid2025Pass]);
        mockFetchTaxYearOverview.mockResolvedValue(paid2025Overview());

        const router = renderReports("/reports?checkout=success&session_id=cs_test_123");
        await act(() => vi.advanceTimersByTimeAsync(0));

        expect(
          screen.getByText("Your 2025 tax year pass is active. Reports and exports are unlocked.")
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /^2025 / })).toHaveAttribute("aria-pressed", "true");
        expect(router.state.location.search).toBe("?year=2025");
      });

      it("waits for a pass to be paid instead of guessing between unsettled years", async () => {
        let paid = false;
        mockFetchTaxYearPasses.mockImplementation(async () => [
          abandoned2026Pass,
          paid ? { ...paid2025Pass, paidAt: new Date().toISOString() } : buildPass({}),
        ]);
        mockFetchTaxYearOverview.mockImplementation(async () =>
          paid ? paid2025Overview() : bothPendingOverview()
        );

        const router = renderReports("/reports?checkout=success&session_id=cs_test_123");
        await act(() => vi.advanceTimersByTimeAsync(4_000));

        expect(screen.getByText(/payment received — confirming/i)).toBeInTheDocument();
        expect(screen.queryByText("Confirming your payment…")).not.toBeInTheDocument();
        expect(router.state.location.search).toBe("?checkout=success&session_id=cs_test_123");

        paid = true;
        await act(() => vi.advanceTimersByTimeAsync(2_000));

        expect(
          screen.getByText("Your 2025 tax year pass is active. Reports and exports are unlocked.")
        ).toBeInTheDocument();
        expect(router.state.location.search).toBe("?year=2025");
      });

      it("ignores a pass paid long ago and gives up without picking a year", async () => {
        mockFetchTaxYearPasses.mockResolvedValue([
          abandoned2026Pass,
          { ...paid2025Pass, paidAt: "2026-01-15T09:00:00Z" },
        ]);
        mockFetchTaxYearOverview.mockResolvedValue(paid2025Overview());

        const router = renderReports("/reports?checkout=success&session_id=cs_test_123");
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(screen.getByText(/payment received — confirming/i)).toBeInTheDocument();
        expect(screen.queryByText("Confirming your payment…")).not.toBeInTheDocument();

        await act(() => vi.advanceTimersByTimeAsync(60_000));

        expect(screen.getByText("Still confirming — refresh in a minute.")).toBeInTheDocument();
        expect(screen.queryByText(/tax year pass is active/i)).not.toBeInTheDocument();
        expect(router.state.location.search).toBe("");
      });

      it("keeps confirming when the passes request fails", async () => {
        let passesAvailable = false;
        mockFetchTaxYearPasses.mockImplementation(async () => {
          if (!passesAvailable) {
            throw new ApiError("Service unavailable", 503);
          }
          return [paid2025Pass];
        });
        mockFetchTaxYearOverview.mockResolvedValue(paid2025Overview());

        const router = renderReports("/reports?checkout=success&session_id=cs_test_123");
        await act(() => vi.advanceTimersByTimeAsync(0));

        expect(screen.getByText(/payment received — confirming/i)).toBeInTheDocument();
        expect(router.state.location.search).toBe("?checkout=success&session_id=cs_test_123");

        passesAvailable = true;
        await act(() => vi.advanceTimersByTimeAsync(2_000));

        expect(
          screen.getByText("Your 2025 tax year pass is active. Reports and exports are unlocked.")
        ).toBeInTheDocument();
        expect(router.state.location.search).toBe("?year=2025");
      });
    });

    it("stops polling on PROCESSING and shows the processing alert", async () => {
      window.sessionStorage.setItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY, "2025");
      mockFetchTaxYearOverview.mockResolvedValue(
        buildOverview({
          years: [
            yearItem(2026),
            yearItem(2025, { closedTradeCount: 412, passStatus: "PROCESSING", purchasable: false }),
          ],
        })
      );

      const router = renderReports("/reports?checkout=success&session_id=cs_test_123");
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(
        screen.getByText("Payment processing — reports unlock when your payment clears.")
      ).toBeInTheDocument();
      expect(screen.queryByText(/confirming your tax year pass/i)).not.toBeInTheDocument();
      expect(router.state.location.search).toBe("?year=2025");
      const callsAfterProcessing = mockFetchTaxYearOverview.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(mockFetchTaxYearOverview).toHaveBeenCalledTimes(callsAfterProcessing);
    });

    it("gives up after about a minute with a refresh hint that reopens the year", async () => {
      window.sessionStorage.setItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY, "2025");
      mockFetchTaxYearOverview.mockImplementation(async () => pendingOverview());

      const router = renderReports("/reports?checkout=success&session_id=cs_test_123");
      await act(() => vi.advanceTimersByTimeAsync(60_000));

      expect(screen.getByText("Still confirming — refresh in a minute.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unlock 2025" })).toBeEnabled();
      expect(router.state.location.search).toBe("?year=2025");
      expect(window.sessionStorage.getItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY)).toBeNull();
      expect(mockFetchTaxYearPasses).toHaveBeenCalledTimes(2);

      cleanup();
      renderReports(`/reports${router.state.location.search}`);
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(screen.getByRole("button", { name: /^2025 / })).toHaveAttribute("aria-pressed", "true");
      expect(
        screen.getByText("Already paid? Confirmation can take a minute, so refresh before paying again.")
      ).toBeInTheDocument();
    });

    it("doesn't call a retried FAILED payment failed while it is unconfirmed", async () => {
      window.sessionStorage.setItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY, "2025");
      mockFetchTaxYearOverview.mockResolvedValue(
        buildOverview({
          years: [
            yearItem(2026, { closedTradeCount: 120 }),
            yearItem(2025, { closedTradeCount: 412, passStatus: "FAILED" }),
          ],
        })
      );

      renderReports("/reports?checkout=success&session_id=cs_test_123");
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(screen.getByText(/payment received — confirming/i)).toBeInTheDocument();
      expect(screen.queryByText(/did not go through/)).not.toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(60_000));

      expect(screen.getByText("Still confirming — refresh in a minute.")).toBeInTheDocument();
      expect(screen.queryByText(/did not go through/)).not.toBeInTheDocument();
      expect(
        screen.getByText("Already paid? Confirmation can take a minute, so refresh before paying again.")
      ).toBeInTheDocument();
    });

    it("ignores unknown checkout values", async () => {
      window.sessionStorage.setItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY, "2025");

      const router = renderReports("/reports?checkout=cancelled");
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(screen.queryByText(/confirming your tax year pass/i)).not.toBeInTheDocument();
      expect(router.state.location.search).toBe("?checkout=cancelled");
      expect(mockFetchTaxYearOverview).toHaveBeenCalledTimes(1);
    });
  });
});
