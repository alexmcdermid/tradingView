// @ts-nocheck
import { act, render, screen, waitFor, cleanup, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import React from "react";
import Home from "../routes/home";
import type { Trade } from "../api/types";
import { ApiError } from "../api/client";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { ColorModeContext } from "../theme/colorMode";
import { TOUCH_DRAG_DELAY_MS } from "../components/useTouchTradeDrag";

type AuthState = {
  user: { sub: string; email?: string | null; name?: string | null } | null;
  profile: { id: string; admin?: boolean | null } | null;
  preferences: {
    themeMode?: string | null;
    pnlDisplayMode?: string | null;
    defaultTradeSortBy?: string | null;
    defaultTradeSortDirection?: string | null;
    showDetailedTradeTimes?: boolean | null;
  } | null;
  setPreferences: (preferences: {
    themeMode?: string | null;
    pnlDisplayMode?: string | null;
    defaultTradeSortBy?: string | null;
    defaultTradeSortDirection?: string | null;
    showDetailedTradeTimes?: boolean | null;
  }) => void;
  token: string | null;
  authError: string | null;
  initializing: boolean;
  loginButton: React.ReactNode;
  logout: () => void;
};

const authState: AuthState = {
  user: null,
  profile: null,
  preferences: null,
  setPreferences: vi.fn(),
  token: null,
  authError: null,
  initializing: false,
  loginButton: <button>Sign in</button>,
  logout: vi.fn(),
};

vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => authState,
}));

const mockFetchTrades = vi.fn<() => Promise<{ items: Trade[]; page: number; size: number; totalPages: number; totalElements: number; hasNext: boolean; hasPrevious: boolean }>>();
const mockFetchSummary = vi.fn();
const mockFetchAggregateStats = vi.fn();
const mockFetchTaxablePnl = vi.fn();
const mockFetchAccountStats = vi.fn();
const mockCreateTrade = vi.fn();
const mockUpdateTrade = vi.fn();
const mockMoveTradesToClosedAt = vi.fn();
const mockDeleteTrade = vi.fn();
const mockFetchTradeHistory = vi.fn();
const mockUpdateUserPreferences = vi.fn();
const mockListUserAccounts = vi.fn();
const mockCreateShareLink = vi.fn();
const mockDeleteShareLink = vi.fn();
const mockListUserShareLinks = vi.fn();

const createDataTransfer = () => {
  const store = new Map<string, string>();
  return {
    dropEffect: "none",
    effectAllowed: "all",
    clearData: vi.fn((format?: string) => {
      if (format) {
        store.delete(format);
        return;
      }
      store.clear();
    }),
    getData: vi.fn((format: string) => store.get(format) ?? ""),
    setData: vi.fn((format: string, value: string) => {
      store.set(format, value);
    }),
  };
};

vi.mock("../api/trades", () => ({
  fetchTrades: (...args: Parameters<typeof mockFetchTrades>) => mockFetchTrades(...args),
  fetchSummary: (...args: Parameters<typeof mockFetchSummary>) => mockFetchSummary(...args),
  fetchAggregateStats: (...args: Parameters<typeof mockFetchAggregateStats>) => mockFetchAggregateStats(...args),
  fetchTaxablePnl: (...args: Parameters<typeof mockFetchTaxablePnl>) => mockFetchTaxablePnl(...args),
  fetchAccountStats: (...args: Parameters<typeof mockFetchAccountStats>) => mockFetchAccountStats(...args),
  createTrade: (...args: Parameters<typeof mockCreateTrade>) => mockCreateTrade(...args),
  updateTrade: (...args: Parameters<typeof mockUpdateTrade>) => mockUpdateTrade(...args),
  moveTradesToClosedAt: (...args: Parameters<typeof mockMoveTradesToClosedAt>) =>
    mockMoveTradesToClosedAt(...args),
  deleteTrade: (...args: Parameters<typeof mockDeleteTrade>) => mockDeleteTrade(...args),
  fetchTradeHistory: (...args: Parameters<typeof mockFetchTradeHistory>) => mockFetchTradeHistory(...args),
}));

vi.mock("../api/users", () => ({
  updateUserPreferences: (...args: Parameters<typeof mockUpdateUserPreferences>) =>
    mockUpdateUserPreferences(...args),
  listUserAccounts: (...args: Parameters<typeof mockListUserAccounts>) =>
    mockListUserAccounts(...args),
  createUserAccount: vi.fn(),
  deleteUserAccount: vi.fn(),
}));

vi.mock("../api/shares", () => ({
  createShareLink: (...args: Parameters<typeof mockCreateShareLink>) =>
    mockCreateShareLink(...args),
  deleteShareLink: (...args: Parameters<typeof mockDeleteShareLink>) =>
    mockDeleteShareLink(...args),
  listUserShareLinks: (...args: Parameters<typeof mockListUserShareLinks>) =>
    mockListUserShareLinks(...args),
}));

const YEARLY_PNL_WIDGETS = ["TOTAL_REALIZED", "BEST_MONTH", "BEST_DAY", "DAILY_AVG_YTD", "TAX_OWED", "ACCOUNT_STATS"];

const tileText = (title: string) => screen.getByText(title).closest(".MuiCard-root")!.textContent;

// A trade opened in 2026 and closed 2027-01-11: 100 before margin, less the 10 accrued in 2027.
const expectYearlyPnlTilesToShowOnly2027Margin = async () => {
  await waitFor(() => expect(tileText("Total Realized P/L (2027)")).toContain("(2027)90.00 USD+9.00% return • 1 trade"));
  expect(tileText("Best Month (2027)")).toContain("(2027)90.00 USD2027-01 • 1 trade");
  expect(tileText("Best Day (2027-01)")).toContain("(2027-01)90.00 USD2027-01-11 • 1 trade");
  expect(tileText("Daily P/L Avg YTD (2027)")).toMatch(/[^\d]90\.00 USD avg on 1 day traded/);
  expect(tileText("Tax Owing (2027)")).toMatch(/[^\d]90\.00 USD taxable P\/L/);
  await waitFor(() => expect(tileText("Account Stats (2027)")).toMatch(/[^\d]90\.00 USD1 trade • 9% return/));
};

const logTrade = async (user: ReturnType<typeof userEvent.setup>, currency: string, fields: Array<[RegExp, string]>) => {
  await user.click(screen.getByRole("button", { name: /log trade/i }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: currency }));
  fields.forEach(([label, value]) => fireEvent.change(screen.getByLabelText(label), { target: { value } }));
  await user.click(screen.getByRole("button", { name: /save/i }));
};

describe("Home (guest mode)", () => {
  beforeEach(() => {
    authState.user = null;
    authState.profile = null;
    authState.preferences = null;
    authState.token = null;
    authState.authError = null;
    mockFetchTrades.mockResolvedValue({
      items: [],
      page: 0,
      size: 50,
      totalElements: 0,
      totalPages: 0,
      hasNext: false,
      hasPrevious: false,
    });
    mockFetchSummary.mockResolvedValue({
      totalPnl: 0,
      tradeCount: 0,
      daily: [],
      monthly: [],
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
    });
    mockFetchAggregateStats.mockResolvedValue({
      totalPnl: 0,
      tradeCount: 0,
      tradedDays: 0,
      bestDay: null,
      bestMonth: null,
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
    });
    mockFetchTaxablePnl.mockResolvedValue({
      totalPnl: 0,
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
      year: 2024,
    });
    mockListUserAccounts.mockResolvedValue([]);
    mockCreateShareLink.mockResolvedValue({
      code: "share123",
      shareType: "SUMMARY",
      data: "{}",
      requiresAuth: false,
      expiresAt: "2024-02-01T00:00:00Z",
      createdAt: "2024-01-01T00:00:00Z",
      accessCount: 0,
    });
    mockListUserShareLinks.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    cleanup();
  });

  it("shows a useful message when sign-in is blocked by the allowlist", () => {
    authState.authError =
      "You're in dev mode, but this Google account is not on the dev allowlist. Contact the repo owner to request access.";
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);

    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    expect(screen.getByText(/not on the dev allowlist/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("lets a guest log a trade locally and charges its margin to each year's P/L as the calendar crosses years", async () => {
    vi.setSystemTime(new Date("2026-12-15T18:00:00Z"));
    authState.preferences = { dashboardWidgets: ["MARGIN_CHARGED", ...YEARLY_PNL_WIDGETS] };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const readTotalPnl = (year: number) => {
      const card = screen.getByText(`Total Realized P/L (${year})`).parentElement;
      return Number(within(card!).getByText(/ USD$/).textContent!.replace(/[^\d.-]/g, ""));
    };
    await screen.findByText("Total Realized P/L (2026)");
    const demoTradesPnl = readTotalPnl(2026);

    const user = userEvent.setup();
    await logTrade(user, "USD", [
      [/symbol/i, "MSFT"], [/quantity/i, "10"], [/entry price/i, "100"], [/exit price/i, "110"],
      [/margin rate/i, "36.5"], [/opened/i, "2026-12-01"], [/closed/i, "2027-01-11"],
    ]);

    await waitFor(() => {
      expect(screen.getByText("MSFT")).toBeInTheDocument();
    });

    expect(mockCreateTrade).not.toHaveBeenCalled();
    expect(mockUpdateTrade).not.toHaveBeenCalled();
    expect(await screen.findByText("Margin Charged (2026)")).toBeInTheDocument();
    expect(await screen.findByText("31.00 USD")).toBeInTheDocument();
    expect(readTotalPnl(2026)).toBeCloseTo(demoTradesPnl - 31, 2);

    await user.click(await screen.findByRole("button", { name: "Next month" }));
    expect(await screen.findByText("Margin Charged (2027)")).toBeInTheDocument();
    expect(await screen.findByText("10.00 USD")).toBeInTheDocument();
    expect(await screen.findByText("2027-01: 10.00 USD")).toBeInTheDocument();
    await expectYearlyPnlTilesToShowOnly2027Margin();
  }, 10000);

  it("calculates a guest's yearly return before rounding the converted P/L to cents", async () => {
    vi.setSystemTime(new Date("2026-12-15T18:00:00Z"));
    authState.preferences = { dashboardWidgets: ["TOTAL_REALIZED"] };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const user = userEvent.setup();
    await logTrade(user, "CAD", [
      [/symbol/i, "SHOP"], [/quantity/i, "1"], [/entry price/i, "10"], [/exit price/i, "11"],
      [/margin rate/i, "0"], [/opened/i, "2027-01-11"], [/closed/i, "2027-01-11"],
    ]);
    await user.click(await screen.findByRole("button", { name: "Next month" }));

    // 0.732 on 7.32 is 10%; the displayed 0.73 on 7.32 would be 9.97%.
    await waitFor(() =>
      expect(tileText("Total Realized P/L (2027)")).toContain("(2027)0.73 USD+10.00% return • 1 trade")
    );
  }, 10000);
});

describe("Home (authenticated)", () => {
  beforeEach(() => {
    authState.user = { sub: "user-1" };
    authState.profile = { id: "profile-1", admin: false };
    authState.preferences = { themeMode: "LIGHT", pnlDisplayMode: "PNL" };
    authState.token = "token";
    mockFetchTrades.mockResolvedValue({
      items: [
        {
          id: "1",
          symbol: "TSLA",
          currency: "USD",
          assetType: "STOCK",
          direction: "LONG",
          quantity: 1,
          entryPrice: 10,
          exitPrice: 12,
          fees: 0,
          realizedPnl: 2,
          openedAt: "2024-01-01",
          closedAt: "2024-01-02",
          inferredOpenedAt: "2024-01-01T14:15:00Z",
          inferredClosedAt: "2024-01-02T20:30:00Z",
          createdAt: "2024-01-01T14:15:00Z",
          updatedAt: "2024-01-02T20:30:00Z",
          optionType: null,
          strikePrice: null,
          expiryDate: null,
          notes: null,
        },
      ],
      page: 0,
      size: 50,
      totalElements: 1,
      totalPages: 1,
      hasNext: false,
      hasPrevious: false,
    });
    mockFetchSummary.mockResolvedValue({
      totalPnl: 2,
      tradeCount: 1,
      daily: [{ period: "2024-01-02", pnl: 2, trades: 1 }],
      monthly: [{ period: "2024-01", pnl: 2, trades: 1 }],
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
    });
    mockFetchAggregateStats.mockResolvedValue({
      totalPnl: 1234.56,
      tradeCount: 1,
      tradedDays: 1,
      bestDay: { period: "2024-01-02", pnl: 100.5, trades: 1 },
      bestMonth: { period: "2024-01", pnl: 1234.56, trades: 1 },
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
    });
    mockFetchTaxablePnl.mockResolvedValue({
      totalPnl: 1234.56,
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
      year: 2024,
    });
    mockListUserAccounts.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    cleanup();
  });

  it("loads trades when authenticated", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("TSLA")).toBeInTheDocument();
  });

  it("shows inferred trade times when the preference is enabled", async () => {
    authState.preferences = {
      themeMode: "LIGHT",
      pnlDisplayMode: "PNL",
      showDetailedTradeTimes: true,
    };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const openTime = new Date("2024-01-01T14:15:00Z").toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
    const closeTime = new Date("2024-01-02T20:30:00Z").toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });

    expect(await screen.findByText(openTime)).toBeInTheDocument();
    expect(screen.getByText(closeTime)).toBeInTheDocument();
  });

  it("does not show admin navigation based only on user email", async () => {
    authState.user = { sub: "user-1", email: "admin@example.com", name: "Admin Person" };
    authState.profile = { id: "profile-1", admin: false };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /user menu/i }));

    expect(screen.queryByRole("menuitem", { name: /^admin$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /preferences/i })).toBeInTheDocument();
  });

  it("shows admin navigation when the backend profile marks the user as admin", async () => {
    authState.user = { sub: "user-1", email: "trader@example.com", name: "Trader" };
    authState.profile = { id: "profile-1", admin: true };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /user menu/i }));

    expect(await screen.findByRole("menuitem", { name: /^admin$/i })).toBeInTheDocument();
  });

  it("passes account and ticker filters to the paged trade fetch", async () => {
    mockListUserAccounts.mockResolvedValue([
      {
        id: "acc-1",
        name: "Webull",
        defaultStockFees: 0,
        defaultOptionFees: 0,
        defaultMarginRateUsd: 0,
        defaultMarginRateCad: 0,
        createdAt: "2024-01-01",
        updatedAt: "2024-01-01",
      },
    ]);
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalled();
      expect(mockListUserAccounts).toHaveBeenCalled();
    });

    const user = userEvent.setup();
    const tickerInput = screen.getByLabelText("Ticker");
    const accountInput = screen.getByLabelText("Accounts");
    expect(
      Boolean(tickerInput.compareDocumentPosition(accountInput) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    await user.click(accountInput);
    await user.type(accountInput, "Webull");
    await user.click(await screen.findByText("Webull"));

    await user.type(tickerInput, "TS");

    await waitFor(() => {
      expect(
        mockFetchTrades.mock.calls.some((call) => (
          call[6]?.accountIds?.[0] === "acc-1" &&
          call[6]?.includeUnassigned === false &&
          call[6]?.symbol === "TS"
        ))
      ).toBe(true);
    });
  });

  it("shows an expired session as a warning instead of an error", async () => {
    mockFetchTrades.mockRejectedValueOnce(new ApiError("Unauthorized", 401));
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);

    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const alertText = await screen.findByText("Session expired. Please sign in again.");
    const alert = alertText.closest(".MuiAlert-root");

    expect(authState.logout).toHaveBeenCalled();
    expect(alert?.className).toContain("MuiAlert-colorWarning");
    expect(alert?.className).not.toContain("MuiAlert-colorError");
  });

  it("logs out when creating a share link after the session expires", async () => {
    mockCreateShareLink.mockRejectedValueOnce(new ApiError("Unauthorized", 401));
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);

    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const shareButton = await screen.findByRole("button", { name: /share month/i });
    await waitFor(() => {
      expect(shareButton).toBeEnabled();
    });

    await userEvent.click(shareButton);

    expect(await screen.findByText("Session expired. Please sign in again.")).toBeInTheDocument();
    expect(authState.logout).toHaveBeenCalled();
    expect(screen.queryByText("Could not build the share link. Try again.")).not.toBeInTheDocument();
  });

  it("loads aggregate stats when authenticated", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchAggregateStats).toHaveBeenCalledTimes(1);
      expect(mockFetchTaxablePnl).toHaveBeenCalledTimes(1);
    });
  });

  it("renders selected dashboard widgets including the tax estimate", async () => {
    authState.preferences = {
      themeMode: "LIGHT",
      pnlDisplayMode: "PNL",
      dashboardWidgets: ["DAILY_AVG_YTD", "TAX_OWED", "TOTAL_REALIZED"],
      taxCapitalGainsRate: 50,
      taxPersonalRate: 40,
    };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    expect(await screen.findByText(/Daily P\/L Avg YTD/i)).toBeInTheDocument();
    expect(await screen.findByText(/total trading days/)).toBeInTheDocument();
    expect(await screen.findByText("1,234.56 USD avg on 1 day traded")).toBeInTheDocument();
    const taxWidget = await screen.findByText(/Tax Owing/i);
    const totalWidget = screen.getByText(/Total Realized P\/L/i);
    expect(taxWidget.compareDocumentPosition(totalWidget) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("246.91 USD")).toBeInTheDocument();
    expect(screen.queryByText(/Best Month/i)).not.toBeInTheDocument();
  });

  it("renders the margin charged widget for the year and the calendar month", async () => {
    const calendarMonth = new Date().toISOString().slice(0, 7);
    authState.preferences = {
      themeMode: "LIGHT",
      pnlDisplayMode: "PNL",
      dashboardWidgets: ["MARGIN_CHARGED"],
    };
    mockFetchSummary.mockResolvedValue({
      totalPnl: 2,
      tradeCount: 1,
      daily: [{ period: `${calendarMonth}-02`, pnl: 2, trades: 1, marginFee: 20.25 }],
      monthly: [{ period: calendarMonth, pnl: 2, trades: 1, marginFee: 20.25 }],
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
    });
    mockFetchAggregateStats.mockResolvedValue({
      totalPnl: 1234.56,
      tradeCount: 1,
      tradedDays: 1,
      bestDay: null,
      bestMonth: null,
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
      marginFee: 120.5,
    });
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    expect(await screen.findByText(/Margin Charged \(\d{4}\)/)).toBeInTheDocument();
    expect(await screen.findByText("120.50 USD")).toBeInTheDocument();
    expect(await screen.findByText(`${calendarMonth}: 20.25 USD`)).toBeInTheDocument();
  });

  it("shows the API's yearly P/L on every tile instead of the trade's recorded P/L", async () => {
    // Local noon, because the trading day count uses the local date.
    vi.setSystemTime(new Date(2027, 0, 20, 12));
    authState.preferences = { dashboardWidgets: YEARLY_PNL_WIDGETS };
    const fx = { cadToUsdRate: 0.732, fxDate: "2027-01-20" };
    const january = { pnl: 90, trades: 1, pnlPercent: 9, marginFee: 10 };
    // Recorded P/L is 59: it deducts the 31 of margin accrued in 2026 as well.
    mockFetchTrades.mockResolvedValue({
      items: [{
        id: "1", symbol: "MSFT", currency: "USD", assetType: "STOCK", direction: "LONG", quantity: 10,
        entryPrice: 100, exitPrice: 110, fees: 0, marginRate: 36.5, realizedPnl: 59,
        openedAt: "2026-12-01", closedAt: "2027-01-11",
        createdAt: "2026-12-01T15:00:00Z", updatedAt: "2026-12-01T15:00:00Z",
      }],
      page: 0, size: 50, totalPages: 1, totalElements: 1, hasNext: false, hasPrevious: false,
    });
    mockFetchAggregateStats.mockResolvedValue({
      ...fx, totalPnl: 90, tradeCount: 1, tradedDays: 1, pnlPercent: 9, marginFee: 10, year: 2027, month: "2027-01",
      bestMonth: { period: "2027-01", ...january }, bestDay: { period: "2027-01-11", ...january },
    });
    mockFetchTaxablePnl.mockResolvedValue({ ...fx, totalPnl: 90, year: 2027 });
    mockFetchAccountStats.mockResolvedValue([{
      accountId: null, accountName: "Unassigned", totalPnl: 90, monthlyAveragePnl: 90, tradedDayAveragePnl: 90,
      averageTradePnl: 90, totalNotional: 1000, pnlPercent: 9, tradeCount: 1, tradedDays: 1, activeMonths: 1, year: 2027,
    }]);
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await screen.findByText("Total Realized P/L (2027)");
    await expectYearlyPnlTilesToShowOnly2027Margin();
    // 12 NYSE trading days from January 1 to 20.
    expect(tileText("Daily P/L Avg YTD (2027)")).toContain("(2027)7.50 USD12 total trading days");
    expect(mockFetchAggregateStats).toHaveBeenLastCalledWith(2027, "2027-01", undefined);
    expect(mockFetchTaxablePnl).toHaveBeenLastCalledWith(2027);
    expect(mockFetchAccountStats).toHaveBeenLastCalledWith(2027);
  });

  it("calculates the tax widget from taxable P/L only", async () => {
    authState.preferences = {
      themeMode: "LIGHT",
      pnlDisplayMode: "PNL",
      dashboardWidgets: ["TAX_OWED"],
      taxCapitalGainsRate: 50,
      taxPersonalRate: 40,
    };
    mockFetchTaxablePnl.mockResolvedValue({
      totalPnl: 200,
      cadToUsdRate: 0.732,
      fxDate: "2024-01-01",
      year: 2024,
    });
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    expect(await screen.findByText("40.00 USD")).toBeInTheDocument();
    expect(screen.getByText(/200\.00 USD taxable P\/L/)).toBeInTheDocument();
  });

  it("lets users drag dashboard widgets into a custom order from preferences", async () => {
    authState.preferences = {
      themeMode: "LIGHT",
      pnlDisplayMode: "PNL",
      dashboardWidgets: ["TOTAL_REALIZED", "BEST_MONTH", "BEST_DAY"],
      taxCapitalGainsRate: 50,
      taxPersonalRate: 40,
    };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /user menu/i }));
    await user.click(await screen.findByRole("menuitem", { name: /preferences/i }));

    const dragHandle = await screen.findByLabelText("Drag Total Realized P/L");
    const dropTarget = screen.getByLabelText("Dashboard widget preference Best Day");
    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(dragHandle, { dataTransfer });
    fireEvent.dragOver(dropTarget, { dataTransfer });
    fireEvent.drop(dropTarget, { dataTransfer });

    await user.click(screen.getByRole("button", { name: /^save$/i }));

    expect(mockUpdateUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({
        dashboardWidgets: ["BEST_MONTH", "BEST_DAY", "TOTAL_REALIZED"],
      })
    );
  });

  it("saves the inferred trade time preference", async () => {
    authState.preferences = {
      themeMode: "LIGHT",
      pnlDisplayMode: "PNL",
      showDetailedTradeTimes: false,
    };
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /user menu/i }));
    await user.click(await screen.findByRole("menuitem", { name: /preferences/i }));
    await user.click(screen.getByRole("checkbox", { name: /show inferred trade times/i }));
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    expect(mockUpdateUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({ showDetailedTradeTimes: true })
    );
  });

  it("paginates trades for a selected day", async () => {
    mockFetchTrades.mockImplementation(
      async (requestedPage = 0, requestedSize = 20, _month, date) => ({
        items: [],
        page: requestedPage,
        size: requestedSize,
        totalElements: date ? 21 : 1,
        totalPages: date ? 2 : 1,
        hasNext: Boolean(date) && requestedPage === 0,
        hasPrevious: Boolean(date) && requestedPage > 0,
      })
    );
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalledTimes(1);
    });

    const user = userEvent.setup();
    const dayButtons = screen.getAllByRole("button", {
      name: /select \d{4}-\d{2}-\d{2}/i,
    });
    const targetButton = dayButtons[0];
    const label = targetButton.getAttribute("aria-label") || "";
    const selectedDate = label.replace(/select\s+/i, "");

    await user.click(targetButton);

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenLastCalledWith(
        0,
        20,
        undefined,
        selectedDate,
        "CLOSED_AT",
        "DESC",
        {
          accountIds: [],
          includeUnassigned: false,
          symbol: "",
        }
      );
    });

    expect(await screen.findByText("1-20 of 21")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /next page/i }));

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenLastCalledWith(
        1,
        20,
        undefined,
        selectedDate,
        "CLOSED_AT",
        "DESC",
        {
          accountIds: [],
          includeUnassigned: false,
          symbol: "",
        }
      );
    });
    expect(await screen.findByText("21-21 of 21")).toBeInTheDocument();
  });

  it("updates trade closed date when dragging a table row onto a calendar day", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalledTimes(1);
    });

    const editButton = await screen.findByRole("button", { name: /edit/i });
    const tradeRow = editButton.closest("tr");
    expect(tradeRow).not.toBeNull();

    const targetDay = screen.getAllByRole("button", {
      name: /select \d{4}-\d{2}-\d{2}/i,
    })[0];
    const label = targetDay.getAttribute("aria-label") || "";
    const targetDate = label.replace(/select\s+/i, "");

    const store = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: "none",
      dropEffect: "none",
      setData: (type: string, value: string) => {
        store.set(type, value);
      },
      getData: (type: string) => store.get(type) ?? "",
    };

    fireEvent.dragStart(tradeRow as HTMLElement, { dataTransfer });
    fireEvent.dragOver(targetDay, { dataTransfer });
    fireEvent.drop(targetDay, { dataTransfer });

    await waitFor(() => {
      expect(mockMoveTradesToClosedAt).toHaveBeenCalledWith(["1"], targetDate);
    });
  });

  it("moves every Cmd-clicked trade with one request when a selected row is dropped on a day", async () => {
    const firstPage = await mockFetchTrades();
    const [baseTrade] = firstPage.items;
    mockFetchTrades.mockResolvedValue({
      ...firstPage,
      items: [baseTrade, { ...baseTrade, id: "2", symbol: "AMD" }, { ...baseTrade, id: "3", symbol: "NVDA" }],
      totalElements: 3,
    });
    mockFetchTrades.mockClear();
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    const rowFor = async (symbol: string) => (await screen.findByText(symbol)).closest("tr") as HTMLElement;
    fireEvent.click(await rowFor("TSLA"), { metaKey: true });
    fireEvent.click(await rowFor("NVDA"), { metaKey: true });
    expect(screen.getByText(/^2 selected/)).toBeInTheDocument();
    const fetchesBeforeDrop = mockFetchTrades.mock.calls.length;

    const targetDay = screen.getAllByRole("button", {
      name: /select \d{4}-\d{2}-\d{2}/i,
    })[0];
    const targetDate = targetDay.getAttribute("data-trade-drop-date");
    const dataTransfer = { ...createDataTransfer(), setDragImage: vi.fn() };
    fireEvent.dragStart(await rowFor("NVDA"), { dataTransfer });
    fireEvent.dragOver(targetDay, { dataTransfer });
    fireEvent.drop(targetDay, { dataTransfer });

    await waitFor(() => {
      expect(mockMoveTradesToClosedAt).toHaveBeenCalledTimes(1);
    });
    expect(mockMoveTradesToClosedAt).toHaveBeenCalledWith(["1", "3"], targetDate);
    expect(mockUpdateTrade).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalledTimes(fetchesBeforeDrop + 1);
    });
  });

  it("updates trade closed date when touch-dragging a table row onto a calendar day", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalledTimes(1);
    });

    const editButton = await screen.findByRole("button", { name: /edit/i });
    const tradeRow = editButton.closest("tr") as HTMLElement;
    const targetDay = screen.getAllByRole("button", {
      name: /select \d{4}-\d{2}-\d{2}/i,
    })[0];
    const targetDate = targetDay.getAttribute("data-trade-drop-date");
    expect(targetDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const originalElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => targetDay);
    try {
      const touches = [{ identifier: 1, clientX: 20, clientY: 20 }];
      fireEvent.touchStart(tradeRow, { touches });
      await act(() => new Promise((resolve) => setTimeout(resolve, TOUCH_DRAG_DELAY_MS + 20)));
      fireEvent.touchMove(tradeRow, { changedTouches: touches });
      expect(targetDay).toHaveAttribute("data-drop-target", "true");
      fireEvent.touchEnd(tradeRow, { changedTouches: touches });
    } finally {
      document.elementFromPoint = originalElementFromPoint;
    }

    await waitFor(() => {
      expect(mockMoveTradesToClosedAt).toHaveBeenCalledWith(["1"], targetDate);
    });
  });

  it("reloads aggregate stats when changing calendar month", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchAggregateStats).toHaveBeenCalledTimes(1);
    });

    const prevButton = screen.getAllByRole("button", { name: /previous month/i })[0];
    await userEvent.click(prevButton);

    await waitFor(() => {
      expect(mockFetchSummary).toHaveBeenCalledTimes(2);
    });

    expect(mockFetchAggregateStats).toHaveBeenCalledTimes(2);
  });

  it("keeps keyboard day navigation active after crossing into a new month", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalledTimes(1);
    });

    const user = userEvent.setup();
    const dateButtons = screen.getAllByRole("button", {
      name: /select \d{4}-\d{2}-\d{2}/i,
    });
    const visibleDates = dateButtons
      .map((button) => button.getAttribute("aria-label")?.replace(/select\s+/i, ""))
      .filter((value): value is string => Boolean(value))
      .sort();
    const startDate = visibleDates[visibleDates.length - 1];
    const toIsoDate = (value: Date) => value.toISOString().slice(0, 10);
    const start = new Date(`${startDate}T00:00:00Z`);
    const nextDate1 = toIsoDate(new Date(start.getTime() + 24 * 60 * 60 * 1000));
    const nextDate2 = toIsoDate(new Date(start.getTime() + 2 * 24 * 60 * 60 * 1000));

    const startButton = screen.getByRole("button", { name: new RegExp(`select ${startDate}`, "i") });
    await user.click(startButton);
    expect(startButton).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    const day1 = await screen.findByRole("button", {
      name: new RegExp(`select ${nextDate1}`, "i"),
    });
    await waitFor(() => {
      expect(day1).toHaveAttribute("aria-pressed", "true");
    });

    await user.keyboard("{ArrowRight}");
    const day2 = await screen.findByRole("button", {
      name: new RegExp(`select ${nextDate2}`, "i"),
    });
    await waitFor(() => {
      expect(day2).toHaveAttribute("aria-pressed", "true");
    });
  });

  it("prefills option expiry from the selected calendar day when logging a trade", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <Home /> },
    ]);
    render(
      <ColorModeContext.Provider value={{ mode: "light", setMode: vi.fn(), toggleMode: vi.fn() }}>
        <RouterProvider router={router} />
      </ColorModeContext.Provider>
    );

    await waitFor(() => {
      expect(mockFetchTrades).toHaveBeenCalledTimes(1);
    });

    const user = userEvent.setup();
    const dayButtons = screen.getAllByRole("button", {
      name: /select \d{4}-\d{2}-\d{2}/i,
    });
    const targetButton = dayButtons[0];
    const label = targetButton.getAttribute("aria-label") || "";
    const selectedDate = label.replace(/select\s+/i, "");

    await user.click(targetButton);
    await user.click(screen.getByRole("button", { name: /log trade/i }));

    const closedInput = screen.getByLabelText(/closed/i) as HTMLInputElement;
    expect(closedInput.value).toBe(selectedDate);

    await user.click(screen.getByRole("button", { name: /option/i }));

    const expiryInput = screen.getByLabelText(/expiry/i) as HTMLInputElement;
    expect(expiryInput.value).toBe(selectedDate);
  });
});
