import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DownloadIcon from "@mui/icons-material/Download";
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
import { Link as RouterLink, useSearchParams } from "react-router";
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
  TradeDirection,
  TradeReportType,
  TradingAccount,
} from "../api/types";
import { listUserAccounts } from "../api/users";
import { useAuth } from "../auth/AuthProvider";
import { toLocalIsoDate } from "../utils/localDate";
import type { Route } from "./+types/reports";

export const EXPORT_DISCLOSURE =
  "Exports summarize trades recorded in tradelog. They are not official tax slips, tax filings, or tax advice. The tracker's figures are in each trade's recorded currency; the CRA view is in Canadian dollars at Bank of Canada daily rates.";

export const ALL_YEARS = "all";
export const UNASSIGNED_ACCOUNT = "__UNASSIGNED__";

// Safari can cancel a download whose object URL is revoked in the same task as the click.
const OBJECT_URL_REVOKE_DELAY_MS = 10_000;
const TOP_SYMBOL_ROW_COUNT = 10;
const MAX_SYMBOL_LENGTH = 12;
const COMPACT_TABLE_SX = { "& .MuiTableCell-root": { px: { xs: 1, sm: 2 } } };

type YearSelection = number | typeof ALL_YEARS;
type SelectOption<T extends string> = { value: T; label: string };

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

type ReportExport<T extends TaxReportExportType> = {
  reportType: T;
  name: string;
  description: string;
  format: "PDF" | "Excel" | "CSV";
};

const TAX_REPORT_EXPORTS: ReportExport<Exclude<TaxReportExportType, TradeReportType>>[] = [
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

const TRADE_REPORT_EXPORTS: ReportExport<TradeReportType>[] = [
  {
    reportType: "CLOSED_TRADES",
    name: "Closed trades",
    description: "Raw: every trade with a close date before today.",
    format: "CSV",
  },
  {
    reportType: "OPEN_TRADES",
    name: "Open trades",
    description: "Raw: every trade with a close date after today. Exit prices and P/L are the planned ones.",
    format: "CSV",
  },
];

function isTradeReportType(reportType: TaxReportExportType): reportType is TradeReportType {
  return TRADE_REPORT_EXPORTS.some((report) => report.reportType === reportType);
}

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Reports | Admin" },
    {
      name: "description",
      content: "Trade reports, tax summaries and accountant exports by account and symbol.",
    },
  ];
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
  const isAvailable = (year: YearSelection | null): year is YearSelection =>
    year === ALL_YEARS || (year !== null && overview.years.some((item) => item.taxYear === year));
  if (isAvailable(selectedYear)) {
    return selectedYear;
  }
  if (isAvailable(requestedYear)) {
    return requestedYear;
  }
  // The current year is still in progress, so tax work most likely wants the newest finished one.
  return (
    newestTaxYear(
      overview.years.filter(
        (item) => item.taxYear < overview.currentTaxYear && item.closedTradeCount > 0
      )
    ) ?? overview.currentTaxYear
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
  const { user, token, initializing, loginButton, logout, profile } = useAuth();
  const [searchParams] = useSearchParams();
  const isSignedIn = Boolean(user && token);
  const isAdmin = Boolean(profile?.admin);
  const canViewReports = isSignedIn && isAdmin;
  const requestedYear = parseYearSelection(searchParams.get("year"));

  const [overview, setOverview] = useState<TaxYearOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<TradingAccount[]>([]);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState<YearSelection | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  // Tagged with the filters it was loaded for, so a summary for other filters is never shown.
  const [summary, setSummary] = useState<{ filtersKey: string; data: TaxReportSummary } | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryReloadCount, setSummaryReloadCount] = useState(0);
  // Per section, so exports failing at the same time in both don't replace each other's error.
  const [tradeReportsError, setTradeReportsError] = useState<string | null>(null);
  const [taxExportsError, setTaxExportsError] = useState<string | null>(null);
  const [downloadingReportTypes, setDownloadingReportTypes] = useState<TaxReportExportType[]>([]);
  const downloadsInFlightRef = useRef(new Set<TaxReportExportType>());
  // Bumped on every sign-in and sign-out, so a response for an earlier session is dropped.
  const sessionGenerationRef = useRef(0);
  const overviewRequestIdRef = useRef(0);

  // Account selection holds account ids plus UNASSIGNED_ACCOUNT, like the trade list's filter.
  const [accountSelection, setAccountSelection] = useState<string[]>([]);
  const [symbols, setSymbols] = useState<string[]>([]);
  const [assetTypes, setAssetTypes] = useState<AssetType[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [directions, setDirections] = useState<TradeDirection[]>([]);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [reportTypesIncludingToday, setReportTypesIncludingToday] = useState<TradeReportType[]>([]);

  const yearSelection = overview ? resolveYearSelection(overview, selectedYear, requestedYear) : null;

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
  // Every year's symbols, since the filters also apply to the trade reports, which cover every year.
  const symbolOptions = useMemo(
    () => Array.from(new Set(overview?.years.flatMap((item) => item.symbols))).sort(),
    [overview]
  );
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

  // Only the newest request may write, so a retry or an earlier session's late reply can't win.
  const loadOverview = useCallback(async () => {
    const requestId = ++overviewRequestIdRef.current;
    setOverviewError(null);
    try {
      const latest = await fetchTaxYearOverview();
      if (requestId === overviewRequestIdRef.current) {
        setOverview(latest);
      }
    } catch (error) {
      if (requestId !== overviewRequestIdRef.current) {
        return;
      }
      if (isUnauthorized(error)) {
        handleUnauthorized();
        return;
      }
      setOverviewError(errorMessage(error, "Tax years could not be loaded."));
    }
  }, [handleUnauthorized]);

  useEffect(() => {
    if (isSignedIn) {
      setSessionExpired(false);
    }
  }, [isSignedIn]);

  useEffect(() => {
    sessionGenerationRef.current += 1;
  }, [canViewReports]);

  // Leaving the page drops its late replies too: no saved file and no sign-out from an old request.
  useEffect(
    () => () => {
      sessionGenerationRef.current += 1;
      overviewRequestIdRef.current += 1;
    },
    []
  );

  useEffect(() => {
    if (!canViewReports) {
      // Nothing from one admin's session may carry over to the next sign-in.
      overviewRequestIdRef.current += 1;
      setOverview(null);
      setOverviewError(null);
      setAccounts([]);
      setSelectedYear(null);
      setAccountSelection([]);
      setSymbols([]);
      setAssetTypes([]);
      setCurrencies([]);
      setDirections([]);
      setIncludeNotes(false);
      setReportTypesIncludingToday([]);
      setTradeReportsError(null);
      setTaxExportsError(null);
      return;
    }
    void loadOverview();
    let active = true;
    setAccountsError(null);
    listUserAccounts()
      .then((loadedAccounts) => {
        if (active) {
          setAccounts(loadedAccounts);
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        if (isUnauthorized(error)) {
          handleUnauthorized();
          return;
        }
        setAccountsError(errorMessage(error, "Accounts could not be loaded, so the account filter is empty."));
      });
    return () => {
      active = false;
    };
  }, [canViewReports, handleUnauthorized, loadOverview]);

  useEffect(() => {
    setSummaryError(null);
    if (!canViewReports || yearSelection === null) {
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
    setSummaryLoading(true);
    fetchTaxReportSummary(JSON.parse(filtersKey) as TaxReportFilters)
      .then((loadedSummary) => {
        if (active) {
          setSummary({ filtersKey, data: loadedSummary });
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setSummary(null);
        if (isUnauthorized(error)) {
          handleUnauthorized();
          return;
        }
        setSummaryError(errorMessage(error, "The report could not be loaded."));
      })
      .finally(() => {
        if (active) {
          setSummaryLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [canViewReports, handleUnauthorized, reportFiltersKey, summaryReloadCount, symbolsError, yearSelection]);

  const handleClearFilters = () => {
    setAccountSelection([]);
    setSymbols([]);
    setAssetTypes([]);
    setCurrencies([]);
    setDirections([]);
  };

  const handleDownload = async (reportType: TaxReportExportType) => {
    if (yearSelection === null || downloadsInFlightRef.current.has(reportType)) {
      return;
    }
    const setDownloadError = isTradeReportType(reportType) ? setTradeReportsError : setTaxExportsError;
    if (symbolsError) {
      setDownloadError(symbolsError);
      return;
    }
    const sessionGeneration = sessionGenerationRef.current;
    downloadsInFlightRef.current.add(reportType);
    setDownloadingReportTypes(Array.from(downloadsInFlightRef.current));
    setDownloadError(null);
    try {
      const { blob, filename } = await downloadTaxReportExport(
        isTradeReportType(reportType)
          ? {
              reportType,
              filters: { ...reportFilters, taxYear: null },
              today: toLocalIsoDate(new Date()),
              includeTradesClosingToday: reportTypesIncludingToday.includes(reportType),
            }
          : {
              reportType,
              filters: reportFilters,
              includeNotes: reportType === "TRADE_LEDGER" && includeNotes,
            }
      );
      if (sessionGeneration === sessionGenerationRef.current) {
        saveBlob(blob, filename);
      }
    } catch (error) {
      if (sessionGeneration !== sessionGenerationRef.current) {
        return;
      }
      if (isUnauthorized(error)) {
        handleUnauthorized();
      } else {
        setDownloadError(errorMessage(error, "The export could not be downloaded."));
      }
    } finally {
      downloadsInFlightRef.current.delete(reportType);
      setDownloadingReportTypes(Array.from(downloadsInFlightRef.current));
    }
  };

  // A summary for other filters stays hidden while the new one loads.
  const visibleSummary = summary?.filtersKey === reportFiltersKey ? summary.data : null;

  return (
    <>
      <Toolbar sx={{ px: { xs: 2, sm: 3 } }}>
        <Button
          component={RouterLink}
          to="/admin"
          variant="outlined"
          size="small"
          startIcon={<ArrowBackIcon />}
        >
          Back to admin
        </Button>
      </Toolbar>

      <Container maxWidth="lg" sx={{ pb: { xs: 3, md: 5 } }}>
        <Stack spacing={3}>
          <Box>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="h4" component="h1" fontWeight={800}>
                Reports
              </Typography>
              <Chip label="Admin preview" size="small" color="warning" variant="outlined" />
            </Stack>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              Trade reports list your closed and open trades. Tax reports summarize them by tax year
              for you and your accountant.
            </Typography>
          </Box>

          {initializing && !user && <Alert severity="info">Checking session…</Alert>}
          {!initializing && !isSignedIn && (
            <Stack spacing={2} alignItems="flex-start">
              <Alert severity={sessionExpired ? "warning" : "info"} sx={{ alignSelf: "stretch" }}>
                {sessionExpired
                  ? "Your session expired. Sign in again to view your reports."
                  : "Sign in to view your reports."}
              </Alert>
              <Box>{loginButton}</Box>
            </Stack>
          )}
          {isSignedIn && !isAdmin && (
            <Alert severity="info">
              Reports are in preview and available to admins only for now.
            </Alert>
          )}

          {canViewReports && overviewError && (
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
          {canViewReports && !overview && !overviewError && (
            <LinearProgress aria-label="Loading tax years" />
          )}

          {canViewReports && overview && yearSelection !== null && (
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
              <TradeReportsPanel
                selectionDescription={describeSelection(
                  ALL_YEARS,
                  accountLabels,
                  symbols,
                  otherFilterCount
                )}
                downloadingReportTypes={downloadingReportTypes}
                reportTypesIncludingToday={reportTypesIncludingToday}
                onReportTypesIncludingTodayChange={setReportTypesIncludingToday}
                onDownload={(reportType) => void handleDownload(reportType)}
                error={tradeReportsError}
                onDismissError={() => setTradeReportsError(null)}
              />
              <Stack component="section" aria-labelledby="tax-reports-heading" spacing={3}>
                <Box>
                  <Typography id="tax-reports-heading" variant="h5" component="h2" fontWeight={700}>
                    Tax reports
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Summary and accountant exports for one tax year, or all years.
                  </Typography>
                </Box>
                <Box component="section" aria-labelledby="tax-year-heading">
                  <Typography id="tax-year-heading" variant="h6" component="h3" sx={{ mb: 1.5 }}>
                    Tax year
                  </Typography>
                  <Box
                    sx={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
                      gap: 1.5,
                    }}
                  >
                    <YearTile
                      label="All years"
                      closedTradeCount={allYearsTradeCount}
                      selected={yearSelection === ALL_YEARS}
                      onSelect={() => setSelectedYear(ALL_YEARS)}
                    />
                    {overview.years.map((item) => (
                      <YearTile
                        key={item.taxYear}
                        label={String(item.taxYear)}
                        closedTradeCount={item.closedTradeCount}
                        selected={item.taxYear === yearSelection}
                        onSelect={() => setSelectedYear(item.taxYear)}
                      />
                    ))}
                  </Box>
                </Box>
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
                  error={taxExportsError}
                  onDismissError={() => setTaxExportsError(null)}
                />
                {visibleSummary && visibleSummary.tradeCount > 0 && (
                  <SummaryBreakdowns summary={visibleSummary} />
                )}
              </Stack>
            </>
          )}
        </Stack>
      </Container>
    </>
  );
}

function YearTile({
  label,
  closedTradeCount,
  selected,
  onSelect,
}: {
  label: string;
  closedTradeCount: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <ToggleButton
      value={label}
      selected={selected}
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
      <Typography variant="h6" component="span" fontWeight={700}>
        {label}
      </Typography>
      <Typography variant="caption" component="span" color="text.secondary" sx={{ display: "block" }}>
        {formatClosedTradeCount(closedTradeCount)}
      </Typography>
    </ToggleButton>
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
              Filters apply to every report on this page. Leave a filter empty to include everything.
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
                helperText={symbolsError ?? "Pick a symbol, or type one and press Enter."}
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
      <Typography variant="subtitle1" component="h4" fontWeight={700}>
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
      <Typography id="summary-heading" variant="h6" component="h3" fontWeight={700}>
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

function ExportOptionCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <FormControlLabel
      control={
        <Checkbox size="small" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      }
      label={label}
      slotProps={{ typography: { variant: "body2" } }}
    />
  );
}

function ExportRow({
  report,
  downloading,
  onDownload,
  children,
}: {
  report: ReportExport<TaxReportExportType>;
  downloading: boolean;
  onDownload: (reportType: TaxReportExportType) => void;
  children?: ReactNode;
}) {
  return (
    <Stack
      role="group"
      aria-label={report.name}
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
        {children}
      </Box>
      <Button
        variant="outlined"
        size="small"
        aria-label={`Download ${report.format}: ${report.name}`}
        startIcon={downloading ? <CircularProgress size={16} color="inherit" /> : <DownloadIcon />}
        // Not disabled, which would drop keyboard focus; the download handler ignores repeats.
        aria-disabled={downloading}
        onClick={() => onDownload(report.reportType)}
        sx={{ whiteSpace: "nowrap", flexShrink: 0 }}
      >
        Download {report.format}
      </Button>
    </Stack>
  );
}

function TradeReportsPanel({
  selectionDescription,
  downloadingReportTypes,
  reportTypesIncludingToday,
  onReportTypesIncludingTodayChange,
  onDownload,
  error,
  onDismissError,
}: {
  selectionDescription: string;
  downloadingReportTypes: TaxReportExportType[];
  reportTypesIncludingToday: TradeReportType[];
  onReportTypesIncludingTodayChange: (value: TradeReportType[]) => void;
  onDownload: (reportType: TaxReportExportType) => void;
  error: string | null;
  onDismissError: () => void;
}) {
  return (
    <Box component="section" aria-labelledby="trade-reports-heading">
      <Typography id="trade-reports-heading" variant="h5" component="h2" fontWeight={700}>
        Trade reports
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Every trade in every year, split by close date. Files for: <strong>{selectionDescription}</strong>
      </Typography>
      <Paper variant="outlined" sx={{ mt: 1.5, px: { xs: 2, sm: 3 }, py: 1 }}>
        <Stack divider={<Divider flexItem />}>
          {TRADE_REPORT_EXPORTS.map((report) => (
            <ExportRow
              key={report.reportType}
              report={report}
              downloading={downloadingReportTypes.includes(report.reportType)}
              onDownload={onDownload}
            >
              <ExportOptionCheckbox
                label="Include trades closing today"
                checked={reportTypesIncludingToday.includes(report.reportType)}
                onChange={(checked) =>
                  onReportTypesIncludingTodayChange(
                    checked
                      ? [...reportTypesIncludingToday, report.reportType]
                      : reportTypesIncludingToday.filter((reportType) => reportType !== report.reportType)
                  )
                }
              />
            </ExportRow>
          ))}
        </Stack>
        {error && (
          <Alert severity="error" onClose={onDismissError} sx={{ my: 1 }}>
            {error}
          </Alert>
        )}
      </Paper>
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
      <Typography id="exports-heading" variant="h6" component="h3">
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
        {TAX_REPORT_EXPORTS.map((report) => (
          <ExportRow
            key={report.reportType}
            report={report}
            downloading={downloadingReportTypes.includes(report.reportType)}
            onDownload={onDownload}
          >
            {report.reportType === "TRADE_LEDGER" && (
              <ExportOptionCheckbox
                label="Include trade notes"
                checked={includeNotes}
                onChange={onIncludeNotesChange}
              />
            )}
          </ExportRow>
        ))}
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
      <Typography id="positions-heading" variant="h6" component="h3">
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
      <Typography variant="subtitle1" component="h4" fontWeight={700}>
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
