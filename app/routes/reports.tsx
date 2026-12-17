import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CheckIcon from "@mui/icons-material/Check";
import DownloadIcon from "@mui/icons-material/Download";
import HourglassTopIcon from "@mui/icons-material/HourglassTop";
import LockOpenIcon from "@mui/icons-material/LockOpen";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Container,
  Divider,
  FormControlLabel,
  LinearProgress,
  Link,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  Toolbar,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState, type Key, type ReactNode } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router";
import { fetchTaxYearPasses, startTaxYearCheckout } from "../api/billing";
import { ApiError } from "../api/client";
import {
  downloadTaxReportExport,
  fetchTaxReportSummary,
  fetchTaxYearOverview,
} from "../api/reports";
import type {
  AssetType,
  Currency,
  MarginInterestAccrued,
  PositionSummaryRow,
  SummaryRow,
  TaxReportExportType,
  TaxReportFilters,
  TaxReportInstrument,
  TaxReportSummary,
  TaxYearOverview,
  TaxYearOverviewItem,
  TaxYearPass,
  TaxYearPassStatus,
  TradeDirection,
  TradingAccount,
} from "../api/types";
import { listUserAccounts } from "../api/users";
import { useAuth } from "../auth/AuthProvider";
import type { Route } from "./+types/reports";

export const EXPORT_DISCLOSURE =
  "Exports summarize trades recorded in tradelog. They are not official tax slips, tax filings, or tax advice. The tracker's figures are in each trade's recorded currency; the CRA view is in Canadian dollars at Bank of Canada daily rates.";

export const ALL_YEARS = "all";
export const UNASSIGNED_ACCOUNT = "__UNASSIGNED__";
export const PENDING_CHECKOUT_YEAR_STORAGE_KEY = "tradelog:pending-tax-year-checkout";

const CHECKOUT_POLL_INTERVAL_MS = 2_000;
const CHECKOUT_POLL_MAX_ATTEMPTS = 30;
// A navigation to Stripe that the user stops (Esc) never unloads the page, so let them start again.
const CHECKOUT_REDIRECT_RECOVERY_MS = 10_000;
// paidAt is server time, so the window also absorbs a skewed device clock in either direction.
const RECENT_PAYMENT_WINDOW_MS = 5 * 60_000;

// Safari can cancel a download whose object URL is revoked in the same task as the click.
const OBJECT_URL_REVOKE_DELAY_MS = 10_000;
const TOP_SYMBOL_ROW_COUNT = 10;
const MAX_SYMBOL_LENGTH = 12;
const COMPACT_TABLE_SX = { "& .MuiTableCell-root": { px: { xs: 1, sm: 2 } } };

type YearSelection = number | typeof ALL_YEARS;
type SelectOption<T extends string> = { value: T; label: string };

// A checkout the user abandoned stays PENDING, so it is not a purchase.
type PurchaseHistoryStatus = Exclude<TaxYearPassStatus, "PENDING">;
type PurchaseHistoryPass = TaxYearPass & { status: PurchaseHistoryStatus };

const PASS_STATUS_LABELS: Record<PurchaseHistoryStatus, string> = {
  PROCESSING: "Processing",
  PAID: "Paid",
  FAILED: "Failed",
  REFUNDED: "Refunded",
};

const PASS_STATUS_COLORS: Record<PurchaseHistoryStatus, "info" | "success" | "error" | "warning"> = {
  PROCESSING: "info",
  PAID: "success",
  FAILED: "error",
  REFUNDED: "warning",
};

type CheckoutReturn =
  | { phase: "confirming"; taxYear: number | null }
  | { phase: "paid"; taxYear: number }
  | { phase: "timeout" };

const ASSET_TYPE_OPTIONS: SelectOption<AssetType>[] = [
  { value: "STOCK", label: "Stocks" },
  { value: "OPTION", label: "Options" },
];

const CURRENCY_OPTIONS: SelectOption<Currency>[] = [
  { value: "USD", label: "USD" },
  { value: "CAD", label: "CAD" },
];

const DIRECTION_OPTIONS: SelectOption<TradeDirection>[] = [
  { value: "LONG", label: "Long" },
  { value: "SHORT", label: "Short" },
];

const INSTRUMENT_LABELS: Record<TaxReportInstrument, string> = {
  STOCK: "Stock",
  OPTION_CALL: "Call",
  OPTION_PUT: "Put",
};

const DIRECTION_LABELS: Record<TradeDirection, string> = {
  LONG: "Long",
  SHORT: "Short",
};

const TAX_REPORT_EXPORTS: {
  reportType: TaxReportExportType;
  name: string;
  description: string;
  format: "PDF" | "Excel" | "CSV";
}[] = [
  {
    reportType: "PDF_REPORT",
    name: "PDF report",
    description:
      "The summary as a printable report, with the CRA view by tax year in CAD: gains, superficial losses, option premiums and margin interest.",
    format: "PDF",
  },
  {
    reportType: "WORKBOOK",
    name: "Excel workbook",
    description:
      "Every computed figure: CRA gains in CAD, pooled cost ledger, superficial losses, option premiums, margin interest, the tracker's lot view side by side, positions and the repurchase review.",
    format: "Excel",
  },
  {
    reportType: "TRANSACTIONS",
    name: "Transactions",
    description:
      "Raw: both sides of every trade (buys, sells, expiries and assignments) with trade and account IDs.",
    format: "CSV",
  },
  {
    reportType: "TRADE_LEDGER",
    name: "Trade ledger",
    description: "Raw: every closed trade as recorded, with fees, margin interest and recorded realized P/L.",
    format: "CSV",
  },
];

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Tax reports | tradelog" },
    {
      name: "description",
      content:
        "Summaries and accountant exports by tax year, account and symbol, unlocked with a one-time tax year pass.",
    },
  ];
}

function parseTaxYear(value: string | null) {
  return value && /^\d{4}$/.test(value) ? Number(value) : null;
}

function readPendingCheckoutYear() {
  try {
    return parseTaxYear(window.sessionStorage.getItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writePendingCheckoutYear(taxYear: number) {
  try {
    window.sessionStorage.setItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY, String(taxYear));
  } catch {
    // Without storage the return flow waits for a recently paid pass instead.
  }
}

function clearPendingCheckoutYear() {
  try {
    window.sessionStorage.removeItem(PENDING_CHECKOUT_YEAR_STORAGE_KEY);
  } catch {
    // Nothing was stored when storage is unavailable.
  }
}

// Checkout reuses an older PENDING or FAILED pass for the year, so createdAt can't tell which pass
// was just bought. A pass Stripe marked PAID moments ago can.
function recentlyPaidPassYear(passes: TaxYearPass[], now: number) {
  const recentlyPaid = passes
    .filter(
      (pass): pass is TaxYearPass & { paidAt: string } =>
        pass.status === "PAID" &&
        pass.paidAt !== null &&
        Math.abs(now - Date.parse(pass.paidAt)) <= RECENT_PAYMENT_WINDOW_MS
    )
    .sort((left, right) => Date.parse(right.paidAt) - Date.parse(left.paidAt));
  return recentlyPaid[0]?.taxYear ?? null;
}

function isPurchaseHistoryPass(pass: TaxYearPass): pass is PurchaseHistoryPass {
  return pass.status !== "PENDING";
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function parseYearSelection(value: string | null): YearSelection | null {
  if (value === ALL_YEARS) {
    return ALL_YEARS;
  }
  return value && /^\d{4}$/.test(value) ? Number(value) : null;
}

// Too-long tickers stay in the field, marked invalid, instead of vanishing and widening the report.
function invalidSymbolsMessage(symbols: string[]) {
  const tooLong = symbols.filter((symbol) => symbol.length > MAX_SYMBOL_LENGTH);
  return tooLong.length > 0
    ? `Tickers are at most ${MAX_SYMBOL_LENGTH} characters: ${tooLong.join(", ")}`
    : null;
}

function normalizeSymbols(symbols: string[]) {
  return Array.from(
    new Set(
      symbols
        .flatMap((symbol) => symbol.split(/[\s,]+/))
        .map((symbol) => symbol.trim().toUpperCase())
        .filter((symbol) => symbol.length > 0)
    )
  );
}

function resolveYearSelection(
  overview: TaxYearOverview,
  selectedYear: YearSelection | null,
  requestedYear: YearSelection | null
): YearSelection {
  // All years is admin-only; a tax year pass covers one year.
  const isAvailable = (year: YearSelection | null): year is YearSelection =>
    year === ALL_YEARS
      ? overview.allYearsUnlocked
      : year !== null && overview.years.some((item) => item.taxYear === year);
  if (isAvailable(selectedYear)) {
    return selectedYear;
  }
  if (isAvailable(requestedYear)) {
    return requestedYear;
  }
  // The current year is still in progress, so tax work most likely wants the newest finished one,
  // preferably one the reader can already open. A pass for one year never unlocks another.
  const isFinishedWithTrades = (item: TaxYearOverviewItem) =>
    item.taxYear < overview.currentTaxYear && item.closedTradeCount > 0;
  return (
    newestTaxYear(overview.years.filter((item) => item.unlocked && isFinishedWithTrades(item))) ??
    newestTaxYear(overview.years.filter((item) => item.unlocked)) ??
    newestTaxYear(overview.years.filter(isFinishedWithTrades)) ??
    overview.currentTaxYear
  );
}

// By value, so the default doesn't depend on the order the API lists years in.
function newestTaxYear(items: { taxYear: number }[]) {
  return items.reduce<number | null>(
    (newest, item) => (newest === null || item.taxYear > newest ? item.taxYear : newest),
    null
  );
}

function isUnauthorized(error: unknown) {
  return error instanceof ApiError && error.status === 401;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function saveBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), OBJECT_URL_REVOKE_DELAY_MS);
}

function formatMoney(value: number, currency: string) {
  return `${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

// Option and stock prices keep up to 4 decimals, like the recorded prices.
function formatPrice(value: number) {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function formatMinorUnits(amount: number, currency: string) {
  try {
    const formatter = new Intl.NumberFormat(undefined, { style: "currency", currency });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amount / 10 ** fractionDigits);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency}`;
  }
}

function formatInstantDate(instant: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(instant));
}

function formatWinRate(row: SummaryRow) {
  const decidedTrades = row.winningTrades + row.losingTrades;
  if (decidedTrades === 0) {
    return "—";
  }
  return new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(
    row.winningTrades / decidedTrades
  );
}

function formatIsoDate(isoDate: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${isoDate}T00:00:00Z`)
  );
}

function formatMonthLabel(row: SummaryRow) {
  if (!/^\d{4}-\d{2}$/.test(row.key)) {
    return row.label;
  }
  return new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${row.key}-01T00:00:00Z`)
  );
}

function formatClosedTradeCount(count: number) {
  return `${count.toLocaleString()} closed ${count === 1 ? "trade" : "trades"}`;
}

function formatYearSelection(year: YearSelection) {
  return year === ALL_YEARS ? "all years" : String(year);
}

function pnlColor(value: number) {
  if (value > 0) {
    return "success.main";
  }
  if (value < 0) {
    return "error.main";
  }
  return "text.primary";
}

// "2025 · IBKR, Unassigned · AAPL, MSFT", so the export buttons say what they will download.
function describeSelection(
  year: YearSelection,
  accountLabels: string[],
  symbols: string[],
  otherFilterCount: number
) {
  const parts = [year === ALL_YEARS ? "All years" : String(year)];
  parts.push(accountLabels.length > 0 ? accountLabels.join(", ") : "All accounts");
  parts.push(symbols.length > 0 ? symbols.join(", ") : "All symbols");
  if (otherFilterCount > 0) {
    parts.push(`${otherFilterCount} more ${otherFilterCount === 1 ? "filter" : "filters"}`);
  }
  return parts.join(" · ");
}

export default function Reports() {
  const { user, token, initializing, loginButton, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isSignedIn = Boolean(user && token);
  const requestedYear = parseYearSelection(searchParams.get("year"));
  const checkoutParam = searchParams.get("checkout");

  const [overview, setOverview] = useState<TaxYearOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [passes, setPasses] = useState<TaxYearPass[]>([]);
  const [passesError, setPassesError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<TradingAccount[]>([]);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState<YearSelection | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [checkoutReturn, setCheckoutReturn] = useState<CheckoutReturn | null>(null);
  const [checkoutStartingYear, setCheckoutStartingYear] = useState<number | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  // Tagged with the filters it was loaded for, so a summary for other filters is never shown.
  const [summary, setSummary] = useState<{ filtersKey: string; data: TaxReportSummary } | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryReloadCount, setSummaryReloadCount] = useState(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingReportTypes, setDownloadingReportTypes] = useState<TaxReportExportType[]>([]);
  const downloadsInFlightRef = useRef(new Set<TaxReportExportType>());
  const overviewRequestIdRef = useRef(0);
  const passesRequestIdRef = useRef(0);
  const unmountedRef = useRef(false);
  // Bumped on every sign-in and sign-out, so a download for an earlier session is dropped.
  const sessionGenerationRef = useRef(0);
  const checkoutRecoveryTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Account selection holds account ids plus UNASSIGNED_ACCOUNT, like the trade list's filter.
  const [accountSelection, setAccountSelection] = useState<string[]>([]);
  const [symbols, setSymbols] = useState<string[]>([]);
  const [assetTypes, setAssetTypes] = useState<AssetType[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [directions, setDirections] = useState<TradeDirection[]>([]);
  const [includeNotes, setIncludeNotes] = useState(false);

  const yearSelection = overview ? resolveYearSelection(overview, selectedYear, requestedYear) : null;
  const selectedItem =
    overview && yearSelection !== ALL_YEARS
      ? overview.years.find((item) => item.taxYear === yearSelection) ?? null
      : null;
  const selectionUnlocked =
    yearSelection === ALL_YEARS ? Boolean(overview?.allYearsUnlocked) : Boolean(selectedItem?.unlocked);
  const confirmingTaxYear = checkoutReturn?.phase === "confirming" ? checkoutReturn.taxYear : null;
  // A retried FAILED pass stays FAILED until its webhook lands, so don't call that payment failed yet.
  const awaitingCheckoutConfirmation =
    checkoutReturn?.phase === "confirming" || checkoutReturn?.phase === "timeout";

  const reportFilters: TaxReportFilters = {
    taxYear: yearSelection === ALL_YEARS ? null : yearSelection,
    accountIds: accountSelection.filter((value) => value !== UNASSIGNED_ACCOUNT),
    includeUnassigned: accountSelection.includes(UNASSIGNED_ACCOUNT),
    symbols,
    assetTypes,
    currencies,
    directions,
  };
  // A value key, so a re-render with equal filters doesn't refetch.
  const reportFiltersKey = JSON.stringify(reportFilters);
  const symbolsError = invalidSymbolsMessage(symbols);

  const accountOptions = useMemo<SelectOption<string>[]>(
    () => [
      ...accounts.map((account) => ({ value: account.id, label: account.name })),
      { value: UNASSIGNED_ACCOUNT, label: "Unassigned" },
    ],
    [accounts]
  );
  const symbolOptions = useMemo(() => {
    if (!overview || yearSelection === null) {
      return [];
    }
    const years =
      yearSelection === ALL_YEARS
        ? overview.years
        : overview.years.filter((item) => item.taxYear === yearSelection);
    return Array.from(new Set(years.flatMap((item) => item.symbols))).sort();
  }, [overview, yearSelection]);
  const allYearsTradeCount =
    overview?.years.reduce((total, item) => total + item.closedTradeCount, 0) ?? 0;
  const otherFilterCount = assetTypes.length + currencies.length + directions.length;
  const hasFilters = accountSelection.length > 0 || symbols.length > 0 || otherFilterCount > 0;
  const accountLabels = accountSelection.map(
    (value) => accountOptions.find((option) => option.value === value)?.label ?? "Deleted account"
  );

  const handleUnauthorized = useCallback(() => {
    setSessionExpired(true);
    logout();
  }, [logout]);

  const handleLoadError = useCallback(
    (error: unknown, setError: (message: string) => void, fallback: string) => {
      if (isUnauthorized(error)) {
        handleUnauthorized();
        return;
      }
      setError(errorMessage(error, fallback));
    },
    [handleUnauthorized]
  );

  // Only the newest request may write, so a slow initial load can't undo a fresher poll result.
  const loadOverview = useCallback(async () => {
    const requestId = ++overviewRequestIdRef.current;
    try {
      const latest = await fetchTaxYearOverview();
      if (requestId !== overviewRequestIdRef.current) {
        return null;
      }
      setOverview(latest);
      setOverviewError(null);
      return latest;
    } catch (error) {
      if (requestId === overviewRequestIdRef.current) {
        handleLoadError(error, setOverviewError, "Tax years could not be loaded.");
      }
      return null;
    }
  }, [handleLoadError]);

  const loadPasses = useCallback(async () => {
    const requestId = ++passesRequestIdRef.current;
    try {
      const latest = await fetchTaxYearPasses();
      if (requestId === passesRequestIdRef.current) {
        setPasses(latest);
        setPassesError(null);
      }
    } catch (error) {
      if (requestId === passesRequestIdRef.current) {
        handleLoadError(error, setPassesError, "Purchase history could not be loaded.");
      }
    }
  }, [handleLoadError]);

  useEffect(() => {
    sessionGenerationRef.current += 1;
  }, [isSignedIn]);

  // Leaving the page drops its late replies too: no saved file and no sign-out from an old request.
  useEffect(
    () => () => {
      sessionGenerationRef.current += 1;
      overviewRequestIdRef.current += 1;
    },
    []
  );

  useEffect(() => {
    if (!isSignedIn) {
      // Nothing from one session may carry over to the next sign-in.
      overviewRequestIdRef.current += 1;
      passesRequestIdRef.current += 1;
      setOverview(null);
      setOverviewError(null);
      setPasses([]);
      setPassesError(null);
      setAccounts([]);
      setAccountsError(null);
      setAccountSelection([]);
      setSymbols([]);
      setAssetTypes([]);
      setCurrencies([]);
      setDirections([]);
      setIncludeNotes(false);
      setDownloadError(null);
      setSelectedYear(null);
      setCheckoutReturn(null);
      return;
    }

    setSessionExpired(false);
    void loadOverview();
    void loadPasses();
    let active = true;
    listUserAccounts()
      .then((loadedAccounts) => {
        if (active) {
          setAccounts(loadedAccounts);
          setAccountsError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          handleLoadError(
            error,
            setAccountsError,
            "Accounts could not be loaded, so the account filter is empty."
          );
        }
      });
    return () => {
      active = false;
    };
  }, [handleLoadError, isSignedIn, loadOverview, loadPasses]);

  // Stripe returns here after payment, usually before or just after its webhook marks the pass PAID.
  useEffect(() => {
    if (!isSignedIn || checkoutParam !== "success") {
      return;
    }
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const waitForNextPoll = () =>
      new Promise<void>((resolve) => {
        pollTimer = setTimeout(resolve, CHECKOUT_POLL_INTERVAL_MS);
      });
    const finishCheckoutReturn = (taxYear: number | null) => {
      clearPendingCheckoutYear();
      const remainingParams = new URLSearchParams(searchParams);
      remainingParams.delete("checkout");
      remainingParams.delete("session_id");
      if (taxYear !== null) {
        // A reload, which the timeout alert asks for, must reopen this year, not the default one.
        remainingParams.set("year", String(taxYear));
      }
      const search = remainingParams.toString();
      navigate({ search: search ? `?${search}` : "" }, { replace: true });
    };

    const confirmCheckout = async () => {
      let taxYear = readPendingCheckoutYear();
      setCheckoutReturn({ phase: "confirming", taxYear });
      if (taxYear !== null) {
        setSelectedYear(taxYear);
      }
      for (let attempt = 1; attempt <= CHECKOUT_POLL_MAX_ATTEMPTS; attempt += 1) {
        if (attempt > 1) {
          await waitForNextPoll();
        }
        if (cancelled) return;
        if (taxYear === null) {
          // Checkout started in another tab or origin, so wait until a pass shows up as just paid.
          try {
            taxYear = recentlyPaidPassYear(await fetchTaxYearPasses(), Date.now());
          } catch (error) {
            if (cancelled) return;
            if (isUnauthorized(error)) {
              handleUnauthorized();
              return;
            }
          }
          if (cancelled) return;
          if (taxYear === null) continue;
        }
        const latest = await loadOverview();
        if (cancelled) return;
        const passStatus = latest?.years.find((item) => item.taxYear === taxYear)?.passStatus;
        if (passStatus === "PAID" || passStatus === "PROCESSING") {
          // PROCESSING can take days to clear, so stop polling; the unlock panel explains it.
          setSelectedYear(taxYear);
          setCheckoutReturn(passStatus === "PAID" ? { phase: "paid", taxYear } : null);
          finishCheckoutReturn(taxYear);
          void loadPasses();
          return;
        }
      }
      setCheckoutReturn({ phase: "timeout" });
      finishCheckoutReturn(taxYear);
      void loadPasses();
    };

    void confirmCheckout();
    return () => {
      cancelled = true;
      clearTimeout(pollTimer);
    };
  }, [checkoutParam, handleUnauthorized, isSignedIn, loadOverview, loadPasses, navigate, searchParams]);

  // Pin the default so a later refetch (say, after a refund) can't move the selection elsewhere.
  useEffect(() => {
    if (overview && selectedYear === null) {
      setSelectedYear(resolveYearSelection(overview, null, requestedYear));
    }
  }, [overview, requestedYear, selectedYear]);

  // A back navigation from Stripe can restore this page from the bfcache mid-redirect.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        clearTimeout(checkoutRecoveryTimerRef.current);
        setCheckoutStartingYear(null);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearTimeout(checkoutRecoveryTimerRef.current);
    };
  }, []);

  // Resolves to the message to show for a failed report request, or null when there is none.
  const resolveReportError = useCallback(
    async (error: unknown, taxYear: number | null) => {
      if (isUnauthorized(error)) {
        handleUnauthorized();
        return null;
      }
      if (error instanceof ApiError && error.status === 403 && taxYear !== null) {
        // Either the pass is gone (refund) or a filtered account is not the caller's.
        void loadPasses();
        const latest = await loadOverview();
        const stillUnlocked = latest?.years.some(
          (item) => item.taxYear === taxYear && item.unlocked
        );
        // The unlock panel replaces the report and explains a lost pass. A failed or superseded
        // refetch proves nothing, so the message stays.
        if (latest && !stillUnlocked) {
          return null;
        }
      }
      return errorMessage(error, "The report could not be loaded.");
    },
    [handleUnauthorized, loadOverview, loadPasses]
  );

  useEffect(() => {
    setSummaryError(null);
    if (!isSignedIn || yearSelection === null || !selectionUnlocked) {
      setSummary(null);
      return;
    }
    if (symbolsError) {
      setSummary(null);
      setSummaryError(symbolsError);
      return;
    }
    let active = true;
    const filtersKey = reportFiltersKey;
    const filters = JSON.parse(filtersKey) as TaxReportFilters;
    setSummaryLoading(true);
    fetchTaxReportSummary(filters)
      .then((loadedSummary) => {
        if (active) {
          setSummary({ filtersKey, data: loadedSummary });
        }
      })
      .catch(async (error: unknown) => {
        if (!active) {
          return;
        }
        setSummary(null);
        const message = await resolveReportError(error, filters.taxYear ?? null);
        if (active) {
          setSummaryError(message);
        }
      })
      .finally(() => {
        if (active) {
          setSummaryLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [
    isSignedIn,
    reportFiltersKey,
    resolveReportError,
    selectionUnlocked,
    summaryReloadCount,
    symbolsError,
    yearSelection,
  ]);

  const handleSelectYear = (year: YearSelection) => {
    setSelectedYear(year);
    setCheckoutError(null);
  };

  const handleClearFilters = () => {
    setAccountSelection([]);
    setSymbols([]);
    setAssetTypes([]);
    setCurrencies([]);
    setDirections([]);
  };

  const handleUnlock = async (taxYear: number) => {
    if (checkoutStartingYear !== null) {
      return;
    }
    setCheckoutError(null);
    setCheckoutStartingYear(taxYear);
    try {
      const { checkoutUrl } = await startTaxYearCheckout(taxYear);
      if (unmountedRef.current) {
        // The user left this page while checkout was starting, so don't send them to Stripe.
        return;
      }
      if (!isHttpsUrl(checkoutUrl)) {
        throw new Error("Checkout link is invalid. Try again later.");
      }
      writePendingCheckoutYear(taxYear);
      window.location.assign(checkoutUrl);
      checkoutRecoveryTimerRef.current = setTimeout(
        () => setCheckoutStartingYear(null),
        CHECKOUT_REDIRECT_RECOVERY_MS
      );
    } catch (error) {
      setCheckoutStartingYear(null);
      if (isUnauthorized(error)) {
        handleUnauthorized();
        return;
      }
      setCheckoutError(errorMessage(error, "Checkout could not be started."));
      if (error instanceof ApiError && error.status === 409) {
        void loadOverview();
        void loadPasses();
      }
    }
  };

  const handleDownload = async (reportType: TaxReportExportType) => {
    if (yearSelection === null || downloadsInFlightRef.current.has(reportType)) {
      return;
    }
    if (symbolsError) {
      setDownloadError(symbolsError);
      return;
    }
    const sessionGeneration = sessionGenerationRef.current;
    downloadsInFlightRef.current.add(reportType);
    setDownloadingReportTypes(Array.from(downloadsInFlightRef.current));
    setDownloadError(null);
    try {
      const { blob, filename } = await downloadTaxReportExport({
        reportType,
        filters: reportFilters,
        includeNotes: reportType === "TRADE_LEDGER" && includeNotes,
      });
      if (sessionGeneration === sessionGenerationRef.current) {
        saveBlob(blob, filename);
      }
    } catch (error) {
      if (sessionGeneration !== sessionGenerationRef.current) {
        return;
      }
      const message = await resolveReportError(error, reportFilters.taxYear ?? null);
      if (message !== null) {
        setDownloadError(message);
      }
    } finally {
      downloadsInFlightRef.current.delete(reportType);
      setDownloadingReportTypes(Array.from(downloadsInFlightRef.current));
    }
  };

  // A summary for other filters stays hidden while the new one loads.
  const visibleSummary = summary?.filtersKey === reportFiltersKey ? summary.data : null;
  const purchaseHistory = passes.filter(isPurchaseHistoryPass);

  return (
    <>
      <Toolbar sx={{ px: { xs: 2, sm: 3 } }}>
        <Button
          component={RouterLink}
          to="/"
          variant="outlined"
          size="small"
          startIcon={<ArrowBackIcon />}
        >
          Back to app
        </Button>
      </Toolbar>

      <Container maxWidth="lg" sx={{ pb: { xs: 3, md: 5 } }}>
        <Stack spacing={3}>
          <Box>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="h4" component="h1" fontWeight={800}>
                Tax reports
              </Typography>
              {overview?.allYearsUnlocked && (
                <Chip label="Admin: all years unlocked" size="small" color="warning" variant="outlined" />
              )}
            </Stack>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              Summaries and accountant exports of your closed trades, by tax year, account and
              symbol. One-time payment per tax year, no subscription.
            </Typography>
          </Box>

          {checkoutReturn?.phase === "confirming" && (
            <Alert severity="info" icon={<CircularProgress size={20} />}>
              Payment received — confirming your tax year pass…
            </Alert>
          )}
          {checkoutReturn?.phase === "paid" && (
            <Alert severity="success" onClose={() => setCheckoutReturn(null)}>
              Your {checkoutReturn.taxYear} tax year pass is active. Reports and exports are
              unlocked.
            </Alert>
          )}
          {checkoutReturn?.phase === "timeout" && (
            <Alert severity="warning" onClose={() => setCheckoutReturn(null)}>
              Still confirming — refresh in a minute.
            </Alert>
          )}

          {initializing && !user && <Alert severity="info">Checking session…</Alert>}
          {!initializing && !isSignedIn && (
            <Stack spacing={2} alignItems="flex-start">
              {sessionExpired ? (
                <Alert severity="warning" sx={{ alignSelf: "stretch" }}>
                  Your session expired. Sign in again to view your tax reports.
                </Alert>
              ) : (
                <Alert severity="info" sx={{ alignSelf: "stretch" }}>
                  {checkoutParam === "success"
                    ? "Payment received. Sign in to confirm your tax year pass."
                    : "Sign in to view your tax years, unlock reports, and download exports."}
                </Alert>
              )}
              <Box>{loginButton}</Box>
            </Stack>
          )}

          {isSignedIn && overviewError && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={() => void loadOverview()}>
                  Retry
                </Button>
              }
            >
              {overviewError}
            </Alert>
          )}
          {isSignedIn && !overview && !overviewError && (
            <LinearProgress aria-label="Loading tax years" />
          )}

          {isSignedIn && overview && yearSelection !== null && (
            <>
              <Box component="section" aria-labelledby="tax-year-heading">
                <Typography id="tax-year-heading" variant="h6" component="h2" sx={{ mb: 1.5 }}>
                  Tax year
                </Typography>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
                    gap: 1.5,
                  }}
                >
                  {overview.allYearsUnlocked && (
                    <YearTile
                      label="All years"
                      closedTradeCount={allYearsTradeCount}
                      selected={yearSelection === ALL_YEARS}
                      // Stripe's page doesn't name the year, so keep the started year on screen.
                      disabled={checkoutStartingYear !== null}
                      onSelect={() => handleSelectYear(ALL_YEARS)}
                    />
                  )}
                  {overview.years.map((item) => (
                    <YearTile
                      key={item.taxYear}
                      label={String(item.taxYear)}
                      closedTradeCount={item.closedTradeCount}
                      item={item}
                      selected={item.taxYear === yearSelection}
                      disabled={checkoutStartingYear !== null}
                      onSelect={() => handleSelectYear(item.taxYear)}
                    />
                  ))}
                </Box>
              </Box>

              {selectionUnlocked ? (
                <>
                  <ReportFiltersPanel
                    accountOptions={accountOptions}
                    accountsError={accountsError}
                    accountSelection={accountSelection}
                    onAccountSelectionChange={setAccountSelection}
                    symbolOptions={symbolOptions}
                    symbols={symbols}
                    onSymbolsChange={(nextSymbols) => setSymbols(normalizeSymbols(nextSymbols))}
                    symbolsError={symbolsError}
                    assetTypes={assetTypes}
                    onAssetTypesChange={setAssetTypes}
                    currencies={currencies}
                    onCurrenciesChange={setCurrencies}
                    directions={directions}
                    onDirectionsChange={setDirections}
                    hasFilters={hasFilters}
                    onClearFilters={handleClearFilters}
                  />
                  <SummaryOverview
                    yearSelection={yearSelection}
                    summary={visibleSummary}
                    loading={summaryLoading}
                    error={summaryError}
                    onRetry={() => setSummaryReloadCount((count) => count + 1)}
                  />
                  {visibleSummary && visibleSummary.positions.length > 0 && (
                    <PositionsTable positions={visibleSummary.positions} />
                  )}
                  <ExportsPanel
                    selectionDescription={describeSelection(
                      yearSelection,
                      accountLabels,
                      symbols,
                      otherFilterCount
                    )}
                    downloadingReportTypes={downloadingReportTypes}
                    includeNotes={includeNotes}
                    onIncludeNotesChange={setIncludeNotes}
                    onDownload={(reportType) => void handleDownload(reportType)}
                    error={downloadError}
                    onDismissError={() => setDownloadError(null)}
                  />
                  {visibleSummary && visibleSummary.tradeCount > 0 && (
                    <SummaryBreakdowns summary={visibleSummary} />
                  )}
                </>
              ) : (
                selectedItem && (
                  <UnlockPanel
                    item={selectedItem}
                    overview={overview}
                    checkoutStartingYear={checkoutStartingYear}
                    confirming={confirmingTaxYear === selectedItem.taxYear}
                    awaitingCheckoutConfirmation={awaitingCheckoutConfirmation}
                    error={checkoutError}
                    onUnlock={(taxYear) => void handleUnlock(taxYear)}
                  />
                )
              )}
            </>
          )}

          {isSignedIn && passesError && <Alert severity="warning">{passesError}</Alert>}
          {isSignedIn && purchaseHistory.length > 0 && <PurchaseHistory passes={purchaseHistory} />}
        </Stack>
      </Container>
    </>
  );
}

function YearTile({
  label,
  closedTradeCount,
  item,
  selected,
  disabled,
  onSelect,
}: {
  label: string;
  closedTradeCount: number;
  // The tax year's pass state; the All years tile has none.
  item?: TaxYearOverviewItem;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const processing = item !== undefined && !item.unlocked && item.passStatus === "PROCESSING";
  const statusLabel = item === undefined ? null : item.unlocked ? "Unlocked" : processing ? "Processing" : "Locked";
  const statusIcon =
    item === undefined ? null : item.unlocked ? (
      <LockOpenIcon fontSize="small" color="success" />
    ) : processing ? (
      <HourglassTopIcon fontSize="small" color="info" />
    ) : (
      <LockOutlinedIcon fontSize="small" color="action" />
    );

  return (
    <ToggleButton
      value={label}
      selected={selected}
      disabled={disabled}
      onChange={onSelect}
      color="primary"
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 0.25,
        p: 1.5,
        textAlign: "left",
        textTransform: "none",
        // The selected tint alone is about 1.4:1 against the dark background, so outline it too.
        "&.Mui-selected": {
          borderColor: "primary.main",
          boxShadow: (theme) => `inset 0 0 0 1px ${theme.palette.primary.main}`,
        },
      }}
    >
      <Stack component="span" direction="row" spacing={1} alignItems="center" sx={{ width: "100%" }}>
        <Typography variant="h6" component="span" fontWeight={700} sx={{ flexGrow: 1 }}>
          {label}
        </Typography>
        {statusIcon}
      </Stack>
      <Typography variant="caption" component="span" color="text.secondary" sx={{ display: "block" }}>
        {formatClosedTradeCount(closedTradeCount)}
      </Typography>
      {statusLabel && (
        <Typography variant="caption" component="span" fontWeight={600} sx={{ display: "block" }}>
          {statusLabel}
        </Typography>
      )}
    </ToggleButton>
  );
}

function UnlockPanel({
  item,
  overview,
  checkoutStartingYear,
  confirming,
  awaitingCheckoutConfirmation,
  error,
  onUnlock,
}: {
  item: TaxYearOverviewItem;
  overview: TaxYearOverview;
  checkoutStartingYear: number | null;
  confirming: boolean;
  awaitingCheckoutConfirmation: boolean;
  error: string | null;
  onUnlock: (taxYear: number) => void;
}) {
  const starting = checkoutStartingYear === item.taxYear;
  const inProgress = item.taxYear === overview.currentTaxYear;
  const price = overview.price
    ? formatMinorUnits(overview.price.amountCents, overview.price.currency)
    : null;
  const included = [
    {
      name: "Summary in the app, filtered by account and symbol",
      description:
        "Totals, margin interest for the year, position round-ups, and breakdowns by month, account, symbol and asset type, per currency.",
    },
    ...TAX_REPORT_EXPORTS.map((report) => ({
      name: report.format === "CSV" ? `${report.name} CSV` : report.name,
      description: report.description,
    })),
  ];

  return (
    <Paper
      variant="outlined"
      component="section"
      aria-labelledby="unlock-heading"
      sx={{ p: { xs: 2, sm: 3 } }}
    >
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} alignItems="center">
          <LockOutlinedIcon color="action" />
          <Typography id="unlock-heading" variant="h5" component="h2" fontWeight={700}>
            Unlock {item.taxYear}
          </Typography>
        </Stack>
        <Box>
          {price && (
            <Typography variant="h4" component="p" fontWeight={800}>
              {price}
            </Typography>
          )}
          <Typography color="text.secondary">
            One-time payment for the {item.taxYear} tax year pass. No subscription and no renewal.
          </Typography>
        </Box>
        <Box>
          <Typography>
            {formatClosedTradeCount(item.closedTradeCount)} recorded in {item.taxYear}
            {inProgress ? " so far" : ""}.
          </Typography>
          {inProgress && (
            <Typography variant="body2" color="text.secondary">
              The {item.taxYear} tax year is still in progress. The pass also covers trades you add
              later.
            </Typography>
          )}
        </Box>
        {item.closedTradeCount === 0 && (
          <Alert severity="warning" role="note">
            No closed trades are recorded in {item.taxYear} yet. A {item.taxYear} pass does not
            unlock any other tax year.
          </Alert>
        )}

        <Box>
          <Typography variant="subtitle2" component="h3">
            What&apos;s included
          </Typography>
          <List dense disablePadding>
            {included.map((feature) => (
              <ListItem key={feature.name} disableGutters alignItems="flex-start">
                <ListItemIcon sx={{ minWidth: 32, mt: 0.75 }}>
                  <CheckIcon fontSize="small" color="success" />
                </ListItemIcon>
                <ListItemText primary={feature.name} secondary={feature.description} />
              </ListItem>
            ))}
          </List>
        </Box>

        {item.passStatus === "PROCESSING" && (
          <Alert severity="info">
            Payment processing — reports unlock when your payment clears.
          </Alert>
        )}
        {item.passStatus === "FAILED" && !awaitingCheckoutConfirmation && (
          <Alert severity="warning">
            Your last payment for {item.taxYear} did not go through. You can try again.
          </Alert>
        )}
        {item.passStatus === "REFUNDED" && (
          <Alert severity="info">Your {item.taxYear} tax year pass was refunded.</Alert>
        )}

        <Stack spacing={1} alignItems="flex-start">
          <Button
            variant="contained"
            onClick={() => onUnlock(item.taxYear)}
            disabled={!item.purchasable || checkoutStartingYear !== null || confirming}
            startIcon={starting ? <CircularProgress size={18} color="inherit" /> : <LockOpenIcon />}
          >
            Unlock {item.taxYear}
          </Button>
          {!overview.checkoutEnabled && (
            <Typography variant="body2" color="text.secondary">
              Checkout is not available yet.
            </Typography>
          )}
          {overview.checkoutEnabled && !item.purchasable && item.passStatus !== "PROCESSING" && (
            <Typography variant="body2" color="text.secondary">
              {item.taxYear > overview.currentTaxYear
                ? `The ${item.taxYear} tax year hasn't started yet. You can unlock it from January 1, ${item.taxYear}.`
                : "This tax year can't be unlocked."}
            </Typography>
          )}
          {confirming && (
            <Typography variant="body2" color="text.secondary">
              Confirming your payment…
            </Typography>
          )}
          {(item.passStatus === "PENDING" || item.passStatus === "FAILED") && !confirming && (
            <Typography variant="body2" color="text.secondary">
              Already paid? Confirmation can take a minute, so refresh before paying again.
            </Typography>
          )}
          {error && (
            <Alert severity="error" sx={{ alignSelf: "stretch" }}>
              {error}
            </Alert>
          )}
          <Typography variant="caption" color="text.secondary">
            Payments are processed by Stripe. Refunds and other tax year pass terms are in the{" "}
            <Link component={RouterLink} to="/terms-of-service">
              Terms of Service
            </Link>
            .
          </Typography>
        </Stack>

        <Divider />
        <Typography variant="body2" color="text.secondary">
          {EXPORT_DISCLOSURE}
        </Typography>
      </Stack>
    </Paper>
  );
}

function PurchaseHistory({ passes }: { passes: PurchaseHistoryPass[] }) {
  return (
    <Paper
      variant="outlined"
      component="section"
      aria-labelledby="purchase-history-heading"
      sx={{ p: { xs: 2, sm: 3 } }}
    >
      <Typography id="purchase-history-heading" variant="h6" component="h2">
        Purchase history
      </Typography>
      <TableContainer sx={{ mt: 1 }}>
        <Table size="small" aria-label="Purchase history" sx={COMPACT_TABLE_SX}>
          <TableHead>
            <TableRow>
              <TableCell>Tax year</TableCell>
              <TableCell>Status</TableCell>
              <TableCell align="right">Amount</TableCell>
              <TableCell>Paid</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {passes.map((pass) => (
              <TableRow key={pass.id}>
                <TableCell>{pass.taxYear}</TableCell>
                <TableCell>
                  <Chip
                    label={PASS_STATUS_LABELS[pass.status]}
                    color={PASS_STATUS_COLORS[pass.status]}
                    size="small"
                    variant="outlined"
                  />
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {pass.amountTotal !== null && pass.currency
                    ? formatMinorUnits(pass.amountTotal, pass.currency)
                    : "—"}
                </TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  {pass.paidAt ? formatInstantDate(pass.paidAt) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

function MultiSelectField<T extends string>({
  label,
  emptyLabel,
  options,
  value,
  onChange,
}: {
  label: string;
  emptyLabel: string;
  options: SelectOption<T>[];
  value: T[];
  onChange: (value: T[]) => void;
}) {
  const labelsByValue = new Map(options.map((option) => [option.value, option.label]));
  return (
    <TextField
      select
      fullWidth
      size="small"
      label={label}
      value={value}
      onChange={(event) => {
        const nextValue = event.target.value as unknown as T[] | string;
        onChange(typeof nextValue === "string" ? (nextValue.split(",") as T[]) : nextValue);
      }}
      slotProps={{
        inputLabel: { shrink: true },
        select: {
          multiple: true,
          displayEmpty: true,
          renderValue: (selected) => {
            const selectedValues = selected as T[];
            return selectedValues.length === 0
              ? emptyLabel
              : selectedValues.map((item) => labelsByValue.get(item) ?? item).join(", ");
          },
        },
      }}
    >
      {options.map((option) => (
        <MenuItem key={option.value} value={option.value}>
          <Checkbox size="small" checked={value.includes(option.value)} sx={{ py: 0 }} />
          <ListItemText primary={option.label} />
        </MenuItem>
      ))}
    </TextField>
  );
}

function ReportFiltersPanel({
  accountOptions,
  accountsError,
  accountSelection,
  onAccountSelectionChange,
  symbolOptions,
  symbols,
  onSymbolsChange,
  symbolsError,
  assetTypes,
  onAssetTypesChange,
  currencies,
  onCurrenciesChange,
  directions,
  onDirectionsChange,
  hasFilters,
  onClearFilters,
}: {
  accountOptions: SelectOption<string>[];
  accountsError: string | null;
  accountSelection: string[];
  onAccountSelectionChange: (value: string[]) => void;
  symbolOptions: string[];
  symbols: string[];
  onSymbolsChange: (value: string[]) => void;
  symbolsError: string | null;
  assetTypes: AssetType[];
  onAssetTypesChange: (value: AssetType[]) => void;
  currencies: Currency[];
  onCurrenciesChange: (value: Currency[]) => void;
  directions: TradeDirection[];
  onDirectionsChange: (value: TradeDirection[]) => void;
  hasFilters: boolean;
  onClearFilters: () => void;
}) {
  const selectedAccountOptions = accountSelection
    .map((value) => accountOptions.find((option) => option.value === value))
    .filter((option): option is SelectOption<string> => option !== undefined);
  return (
    <Paper
      variant="outlined"
      component="section"
      aria-labelledby="report-filters-heading"
      sx={{ p: { xs: 2, sm: 3 } }}
    >
      <Stack spacing={2}>
        <Stack direction="row" spacing={2} alignItems="flex-start">
          <Box sx={{ flex: 1 }}>
            <Typography id="report-filters-heading" variant="h6" component="h2">
              Filters
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Filters apply to the summary and to every export. Leave a filter empty to include
              everything.
            </Typography>
          </Box>
          <Button size="small" onClick={onClearFilters} disabled={!hasFilters}>
            Clear filters
          </Button>
        </Stack>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))" },
            gap: 2,
          }}
        >
          <Autocomplete
            multiple
            disableCloseOnSelect
            size="small"
            options={accountOptions}
            value={selectedAccountOptions}
            onChange={(_, selected) => onAccountSelectionChange(selected.map((option) => option.value))}
            getOptionLabel={(option) => option.label}
            isOptionEqualToValue={(option, value) => option.value === value.value}
            renderOption={(props, option, { selected }) => {
              const { key, ...optionProps } = props as typeof props & { key: Key };
              return (
                <li key={key} {...optionProps}>
                  <Checkbox checked={selected} size="small" sx={{ mr: 1 }} />
                  {option.label}
                </li>
              );
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Accounts"
                placeholder={selectedAccountOptions.length === 0 ? "All accounts" : ""}
                slotProps={{ inputLabel: { ...params.InputLabelProps, shrink: true } }}
              />
            )}
          />
          <Autocomplete
            multiple
            freeSolo
            disableCloseOnSelect
            size="small"
            options={symbolOptions}
            value={symbols}
            onChange={(_, selected) => onSymbolsChange(selected)}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Symbols"
                placeholder={symbols.length === 0 ? "All symbols" : ""}
                error={symbolsError !== null}
                helperText={symbolsError ?? "Pick from the selected year, or type a symbol and press Enter."}
                slotProps={{ inputLabel: { ...params.InputLabelProps, shrink: true } }}
              />
            )}
          />
        </Box>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "minmax(0, 1fr)",
              sm: "repeat(3, minmax(0, 1fr))",
            },
            gap: 2,
          }}
        >
          <MultiSelectField
            label="Asset type"
            emptyLabel="All asset types"
            options={ASSET_TYPE_OPTIONS}
            value={assetTypes}
            onChange={onAssetTypesChange}
          />
          <MultiSelectField
            label="Currency"
            emptyLabel="All currencies"
            options={CURRENCY_OPTIONS}
            value={currencies}
            onChange={onCurrenciesChange}
          />
          <MultiSelectField
            label="Direction"
            emptyLabel="Long and short"
            options={DIRECTION_OPTIONS}
            value={directions}
            onChange={onDirectionsChange}
          />
        </Box>
        {accountsError && <Alert severity="warning">{accountsError}</Alert>}
      </Stack>
    </Paper>
  );
}

function Kpi({
  label,
  value,
  detail,
  valueColor = "text.primary",
}: {
  label: string;
  value: string;
  detail?: string;
  valueColor?: string;
}) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography
        variant="h6"
        component="p"
        fontWeight={700}
        color={valueColor}
        sx={{ overflowWrap: "anywhere" }}
      >
        {value}
      </Typography>
      {detail && (
        <Typography variant="caption" color="text.secondary">
          {detail}
        </Typography>
      )}
    </Box>
  );
}

function MarginInterestAccruedPanel({
  yearSelection,
  rows,
}: {
  yearSelection: YearSelection;
  rows: MarginInterestAccrued[];
}) {
  const period = yearSelection === ALL_YEARS ? "across all years" : `in ${yearSelection}`;
  return (
    <Paper
      variant="outlined"
      component="section"
      aria-label="Margin interest accrued"
      sx={{ p: 2 }}
    >
      <Typography variant="subtitle1" component="h3" fontWeight={700}>
        Margin interest accrued {period}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {yearSelection === ALL_YEARS
          ? "Estimated from each trade's margin rate over its whole holding."
          : `Estimated from each trade's margin rate for the days held in ${yearSelection}, including positions closed in another year.`}
      </Typography>
      <Stack direction="row" spacing={4} useFlexGap sx={{ mt: 1, flexWrap: "wrap" }}>
        {rows.map((row) => (
          <Kpi
            key={row.currency}
            label={row.currency}
            value={formatMoney(row.marginInterest, row.currency)}
            detail={`${row.tradeCount.toLocaleString()} margin ${row.tradeCount === 1 ? "trade" : "trades"}`}
          />
        ))}
      </Stack>
    </Paper>
  );
}

function SummaryOverview({
  yearSelection,
  summary,
  loading,
  error,
  onRetry,
}: {
  yearSelection: YearSelection;
  summary: TaxReportSummary | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const repurchaseFlagCount = summary?.repurchaseFlagCount ?? 0;
  const heading = yearSelection === ALL_YEARS ? "All years summary" : `${yearSelection} summary`;
  return (
    <Box component="section" aria-labelledby="summary-heading">
      <Typography id="summary-heading" variant="h5" component="h2" fontWeight={700}>
        {heading}
      </Typography>
      {summary && summary.tradeCount > 0 && (
        <Typography variant="body2" color="text.secondary">
          {formatClosedTradeCount(summary.tradeCount)}
          {summary.firstClosedOn && summary.lastClosedOn
            ? ` · ${formatIsoDate(summary.firstClosedOn)} – ${formatIsoDate(summary.lastClosedOn)}`
            : ""}
        </Typography>
      )}
      {loading && <LinearProgress aria-label="Loading summary" sx={{ mt: 1.5 }} />}
      {error && (
        <Alert
          severity="error"
          sx={{ mt: 1.5 }}
          action={
            <Button color="inherit" size="small" onClick={onRetry}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}
      {summary && summary.tradeCount === 0 && (
        <Alert severity="info" sx={{ mt: 1.5 }}>
          No closed trades in {formatYearSelection(yearSelection)} match these filters.
        </Alert>
      )}
      {summary && (summary.tradeCount > 0 || summary.marginInterestAccrued.length > 0) && (
        <Stack spacing={2} sx={{ mt: 2 }}>
          {summary.totals.map((row) => (
            <Paper
              key={row.currency}
              variant="outlined"
              component="section"
              aria-label={`${row.currency} totals`}
              sx={{ p: 2 }}
            >
              <Typography variant="overline" color="text.secondary" fontWeight={700}>
                {row.currency}
              </Typography>
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: {
                    xs: "repeat(2, minmax(0, 1fr))",
                    md: "repeat(4, minmax(0, 1fr))",
                  },
                  gap: 2,
                }}
              >
                <Kpi
                  label="Net realized P/L"
                  value={formatMoney(row.netRealizedPnl, row.currency)}
                  valueColor={pnlColor(row.netRealizedPnl)}
                />
                <Kpi
                  label="Trades"
                  value={row.tradeCount.toLocaleString()}
                  detail={`${row.winningTrades.toLocaleString()} winning · ${row.losingTrades.toLocaleString()} losing`}
                />
                <Kpi label="Win rate" value={formatWinRate(row)} />
                <Kpi
                  label="Fees + margin interest"
                  value={formatMoney(row.fees + row.marginInterest, row.currency)}
                  detail="Deducted in realized P/L"
                />
              </Box>
            </Paper>
          ))}
          {summary.marginInterestAccrued.length > 0 && (
            <MarginInterestAccruedPanel
              yearSelection={yearSelection}
              rows={summary.marginInterestAccrued}
            />
          )}
          {repurchaseFlagCount > 0 && (
            <Alert severity="warning" variant="outlined" role="note">
              {repurchaseFlagCount === 1
                ? "1 loss has"
                : `${repurchaseFlagCount.toLocaleString()} losses have`}{" "}
              a same-symbol position opened within 30 days. Check them in the Excel workbook's
              Superficial losses and Repurchase review sheets.
            </Alert>
          )}
        </Stack>
      )}
    </Box>
  );
}

function ExportsPanel({
  selectionDescription,
  downloadingReportTypes,
  includeNotes,
  onIncludeNotesChange,
  onDownload,
  error,
  onDismissError,
}: {
  selectionDescription: string;
  downloadingReportTypes: TaxReportExportType[];
  includeNotes: boolean;
  onIncludeNotesChange: (value: boolean) => void;
  onDownload: (reportType: TaxReportExportType) => void;
  error: string | null;
  onDismissError: () => void;
}) {
  return (
    <Paper
      variant="outlined"
      component="section"
      aria-labelledby="exports-heading"
      sx={{ p: { xs: 2, sm: 3 } }}
    >
      <Typography id="exports-heading" variant="h6" component="h2">
        Exports
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Files for: <strong>{selectionDescription}</strong>
      </Typography>
      <Typography variant="body2" color="text.secondary">
        CSVs are the raw records. The workbook and PDF add the CRA view in CAD, which pools cost across
        all your taxable accounts, so account and asset filters don&apos;t narrow it.
      </Typography>
      <Stack divider={<Divider flexItem />} sx={{ mt: 1 }}>
        {TAX_REPORT_EXPORTS.map((report) => {
          const downloading = downloadingReportTypes.includes(report.reportType);
          return (
            <Stack
              key={report.reportType}
              direction={{ xs: "column", sm: "row" }}
              spacing={{ xs: 1, sm: 2 }}
              alignItems={{ xs: "flex-start", sm: "center" }}
              sx={{ py: 1.5 }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontWeight={600}>{report.name}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {report.description}
                </Typography>
                {report.reportType === "TRADE_LEDGER" && (
                  <FormControlLabel
                    control={
                      <Checkbox
                        size="small"
                        checked={includeNotes}
                        onChange={(event) => onIncludeNotesChange(event.target.checked)}
                      />
                    }
                    label="Include trade notes"
                    slotProps={{ typography: { variant: "body2" } }}
                  />
                )}
              </Box>
              <Button
                variant="outlined"
                size="small"
                aria-label={`Download ${report.format}: ${report.name}`}
                startIcon={
                  downloading ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />
                }
                // Not disabled, which would drop keyboard focus; the download handler ignores repeats.
                aria-disabled={downloading}
                onClick={() => onDownload(report.reportType)}
                sx={{ whiteSpace: "nowrap", flexShrink: 0 }}
              >
                Download {report.format}
              </Button>
            </Stack>
          );
        })}
      </Stack>
      {error && (
        <Alert severity="error" onClose={onDismissError} sx={{ mt: 1 }}>
          {error}
        </Alert>
      )}
      <Alert severity="info" variant="outlined" role="note" sx={{ mt: 2 }}>
        {EXPORT_DISCLOSURE}
      </Alert>
    </Paper>
  );
}

function PositionsTable({ positions }: { positions: PositionSummaryRow[] }) {
  const secondaryColumn = { display: { xs: "none", md: "table-cell" } };
  return (
    <Paper
      variant="outlined"
      component="section"
      aria-labelledby="positions-heading"
      sx={{ p: { xs: 2, sm: 3 }, minWidth: 0 }}
    >
      <Typography id="positions-heading" variant="h6" component="h2">
        Positions
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Round-up per symbol, stock or option type, and side. Shorts sell at entry and buy back at exit,
        so total sold on short options is the premium collected. Average prices are per share (the
        quoted option price); P/L per unit is per share or per contract.
      </Typography>
      <TableContainer sx={{ mt: 1 }}>
        <Table size="small" aria-label="Positions" sx={COMPACT_TABLE_SX}>
          <TableHead>
            <TableRow>
              <TableCell>Position</TableCell>
              <TableCell align="right">Trades</TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Quantity
              </TableCell>
              <TableCell align="right">Avg buy</TableCell>
              <TableCell align="right">Avg sell</TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Total bought
              </TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Total sold
              </TableCell>
              <TableCell align="right">Net realized P/L</TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Avg P/L per trade
              </TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Avg P/L per unit
              </TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Avg days held
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {positions.map((row) => (
              <TableRow key={`${row.symbol}:${row.instrument}:${row.direction}:${row.currency}`}>
                <TableCell sx={{ whiteSpace: "nowrap" }}>
                  <strong>{row.symbol}</strong> {INSTRUMENT_LABELS[row.instrument]}{" "}
                  {DIRECTION_LABELS[row.direction]} · {row.currency}
                </TableCell>
                <TableCell align="right">{row.tradeCount.toLocaleString()}</TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {row.quantity.toLocaleString(undefined, { maximumFractionDigits: 8 })}
                </TableCell>
                <TableCell align="right">{formatPrice(row.averageBuyPrice)}</TableCell>
                <TableCell align="right">{formatPrice(row.averageSellPrice)}</TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {formatMoney(row.totalBought, row.currency)}
                </TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {formatMoney(row.totalSold, row.currency)}
                </TableCell>
                <TableCell align="right" sx={{ color: pnlColor(row.netRealizedPnl), whiteSpace: "nowrap" }}>
                  {formatMoney(row.netRealizedPnl, row.currency)}
                </TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {formatMoney(row.averageNetPnlPerTrade, row.currency)}
                </TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {formatMoney(row.averageNetPnlPerUnit, row.currency)}
                </TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {row.averageDaysHeld.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

function SummaryTable({
  title,
  labelHeader,
  rows,
  caption,
  renderLabel = (row) => row.label,
}: {
  title: string;
  labelHeader: string;
  rows: SummaryRow[];
  caption?: string;
  renderLabel?: (row: SummaryRow) => ReactNode;
}) {
  const secondaryColumn = { display: { xs: "none", sm: "table-cell" } };
  return (
    <Paper variant="outlined" sx={{ p: 2, minWidth: 0 }}>
      <Typography variant="subtitle1" component="h3" fontWeight={700}>
        {title}
      </Typography>
      {caption && (
        <Typography variant="caption" color="text.secondary">
          {caption}
        </Typography>
      )}
      <TableContainer sx={{ mt: 1 }}>
        <Table size="small" aria-label={title} sx={COMPACT_TABLE_SX}>
          <TableHead>
            <TableRow>
              <TableCell>{labelHeader}</TableCell>
              <TableCell align="right">Trades</TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Win rate
              </TableCell>
              <TableCell align="right" sx={secondaryColumn}>
                Fees + interest
              </TableCell>
              <TableCell align="right">Net realized P/L</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={`${row.key}:${row.currency}`}>
                <TableCell sx={{ overflowWrap: "anywhere" }}>{renderLabel(row)}</TableCell>
                <TableCell align="right">{row.tradeCount.toLocaleString()}</TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {formatWinRate(row)}
                </TableCell>
                <TableCell align="right" sx={secondaryColumn}>
                  {formatMoney(row.fees + row.marginInterest, row.currency)}
                </TableCell>
                <TableCell align="right" sx={{ color: pnlColor(row.netRealizedPnl), whiteSpace: "nowrap" }}>
                  {formatMoney(row.netRealizedPnl, row.currency)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

function SummaryBreakdowns({ summary }: { summary: TaxReportSummary }) {
  const allYears = summary.taxYear === null;
  return (
    <Box
      component="section"
      aria-label={allYears ? "All years breakdowns" : `${summary.taxYear} breakdowns`}
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))" },
        gap: 2,
        alignItems: "start",
      }}
    >
      {allYears ? (
        <SummaryTable title="By year" labelHeader="Year" rows={summary.years} />
      ) : (
        <SummaryTable
          title="By month"
          labelHeader="Month"
          rows={summary.months}
          renderLabel={formatMonthLabel}
        />
      )}
      <SummaryTable
        title="By account"
        labelHeader="Account"
        rows={summary.accounts}
        renderLabel={(row) => (
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: "wrap" }}>
            <span>{row.label}</span>
            {row.taxFree && <Chip label="Tax-free" size="small" variant="outlined" color="success" />}
          </Stack>
        )}
      />
      <SummaryTable
        title="Top symbols"
        labelHeader="Symbol"
        rows={summary.symbols.slice(0, TOP_SYMBOL_ROW_COUNT)}
        caption={`Top ${TOP_SYMBOL_ROW_COUNT} by net realized P/L. The Excel workbook lists every symbol.`}
      />
      <SummaryTable title="By asset type" labelHeader="Asset type" rows={summary.assetTypes} />
      <SummaryTable title="Taxable vs tax-free" labelHeader="Accounts" rows={summary.taxTreatment} />
    </Box>
  );
}
