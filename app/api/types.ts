export type AssetType = "STOCK" | "OPTION";
export type Currency = "USD" | "CAD";

export type TradeDirection = "LONG" | "SHORT";

export type OptionType = "CALL" | "PUT";
export type TradeHistoryAction = "CREATE" | "EDIT" | "DELETE";
export type ThemeMode = "LIGHT" | "DARK";
export type PnlDisplayMode = "PNL" | "PERCENT";
export type TradeSortField =
  | "SYMBOL"
  | "ASSET_TYPE"
  | "CURRENCY"
  | "DIRECTION"
  | "QUANTITY"
  | "ENTRY_PRICE"
  | "EXIT_PRICE"
  | "REALIZED_PNL"
  | "FEES"
  | "MARGIN_RATE"
  | "OPTION_TYPE"
  | "STRIKE_PRICE"
  | "EXPIRY_DATE"
  | "OPENED_AT"
  | "CLOSED_AT"
  | "ACCOUNT_ID"
  | "NOTES"
  | "CREATED_AT"
  | "UPDATED_AT";
export type TradeSortDirection = "ASC" | "DESC";

export interface TradeFilters {
  accountIds?: string[];
  includeUnassigned?: boolean;
  symbol?: string;
}

export interface Trade {
  id: string;
  symbol: string;
  currency: Currency;
  assetType: AssetType;
  direction: TradeDirection;
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  fees: number;
  marginRate?: number | null;
  accountId?: string | null;
  optionType?: OptionType | null;
  strikePrice?: number | null;
  expiryDate?: string | null;
  openedAt: string;
  closedAt: string;
  realizedPnl: number;
  pnlPercent?: number | null;
  notes?: string | null;
  inferredOpenedAt?: string | null;
  inferredClosedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TradePayload {
  symbol: string;
  currency: Currency;
  assetType: AssetType;
  direction: TradeDirection;
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  fees?: number;
  marginRate?: number;
  accountId?: string;
  optionType?: OptionType;
  strikePrice?: number;
  expiryDate?: string;
  openedAt: string;
  closedAt: string;
  notes?: string;
}

export interface TradeHistory {
  id: string;
  tradeId: string;
  action: TradeHistoryAction;
  userId: string;
  symbol: string;
  currency: Currency;
  assetType: AssetType;
  direction: TradeDirection;
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  fees: number;
  marginRate: number;
  accountId?: string | null;
  optionType?: OptionType | null;
  strikePrice?: number | null;
  expiryDate?: string | null;
  openedAt: string;
  closedAt: string;
  realizedPnl: number;
  notes?: string | null;
  tradeCreatedAt: string;
  tradeUpdatedAt: string;
  actionAt: string;
}

export interface PnlBucket {
  period: string;
  pnl: number;
  trades: number;
  pnlPercent?: number | null;
  marginFee?: number | null;
}

export interface PnlSummary {
  totalPnl: number;
  tradeCount: number;
  daily: PnlBucket[];
  monthly: PnlBucket[];
  pnlPercent?: number;
  cadToUsdRate?: number;
  fxDate?: string;
  displayCurrency?: Currency;
}

export interface AggregateStats {
  totalPnl: number;
  tradeCount: number;
  tradedDays?: number;
  bestDay: PnlBucket | null;
  bestMonth: PnlBucket | null;
  pnlPercent?: number;
  cadToUsdRate?: number;
  fxDate?: string;
  displayCurrency?: Currency;
  year?: number | null;
  month?: string | null;
  day?: string | null;
  // Margin charged during the scoped year, including positions still open at year end.
  marginFee?: number | null;
}

export interface TaxablePnl {
  totalPnl: number;
  cadToUsdRate?: number | null;
  fxDate?: string | null;
  year?: number | null;
}

export interface AccountStats {
  accountId?: string | null;
  accountName: string;
  totalPnl: number;
  monthlyAveragePnl: number;
  tradedDayAveragePnl: number;
  averageTradePnl: number;
  totalNotional: number;
  pnlPercent?: number | null;
  tradeCount: number;
  tradedDays: number;
  activeMonths: number;
  year?: number | null;
}

export interface TradeCountStats {
  accountId?: string | null;
  accountName: string;
  yearTradeCount: number;
  monthTradeCount: number;
  dayTradeCount: number;
  yearTradedDays: number;
  averageTradesPerTradedDay: number;
  averageTradesPerTradingDay: number;
  year?: number | null;
  month?: string | null;
  day?: string | null;
}

export interface InferredAccountTradeCounts {
  accountId?: string | null;
  accountName: string;
  recordedTradeCount: number;
  inferredBuyCount: number;
  inferredSellCount: number;
  inferredTotalCount: number;
  monthInferredTotalCount: number;
  dayInferredTotalCount: number;
  inferredAddCount: number;
  monthInferredAddCount: number;
  dayInferredAddCount: number;
  inferredAddedQuantity: number;
  averageInferredAddPrice: number;
  year?: number | null;
  month?: string | null;
  day?: string | null;
}

export interface PagedResult<T> {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
  hasPrevious: boolean;
}

export interface AdminUser {
  id: string;
  authId: string;
  email?: string | null;
  premium: boolean;
  createdAt: string;
  updatedAt: string;
}

export type DashboardWidgetId =
  | "TOTAL_REALIZED"
  | "BEST_MONTH"
  | "BEST_DAY"
  | "DAILY_AVG_YTD"
  | "TAX_OWED"
  | "ACCOUNT_STATS"
  | "TRADE_COUNTS"
  | "INFERRED_ACCOUNT_TRADE_COUNTS"
  | "MARGIN_CHARGED";

export interface UserPreferences {
  themeMode?: ThemeMode | null;
  pnlDisplayMode?: PnlDisplayMode | null;
  defaultTradeSortBy?: TradeSortField | null;
  defaultTradeSortDirection?: TradeSortDirection | null;
  showTradeHistory?: boolean | null;
  showDetailedTradeTimes?: boolean | null;
  dashboardWidgets?: DashboardWidgetId[] | null;
  displayCurrency?: Currency | null;
  taxCapitalGainsRate?: number | null;
  taxPersonalRate?: number | null;
}

export interface UserProfile {
  id: string;
  authId: string;
  email?: string | null;
  admin: boolean;
  premium: boolean;
  createdAt: string;
  updatedAt: string;
  themeMode?: ThemeMode | null;
  pnlDisplayMode?: PnlDisplayMode | null;
  defaultTradeSortBy?: TradeSortField | null;
  defaultTradeSortDirection?: TradeSortDirection | null;
  showTradeHistory?: boolean | null;
  showDetailedTradeTimes?: boolean | null;
  dashboardWidgets?: DashboardWidgetId[] | null;
  displayCurrency?: Currency | null;
  taxCapitalGainsRate?: number | null;
  taxPersonalRate?: number | null;
  termsAcceptedAt?: string | null;
  privacyPolicyAcceptedAt?: string | null;
}

export interface TradingAccount {
  id: string;
  name: string;
  taxFree: boolean;
  defaultStockFees: number;
  defaultOptionFees: number;
  defaultMarginRateUsd: number;
  defaultMarginRateCad: number;
  createdAt: string;
  updatedAt: string;
}

export interface TradingAccountPayload {
  name: string;
  taxFree: boolean;
  defaultStockFees: number;
  defaultOptionFees: number;
  defaultMarginRateUsd: number;
  defaultMarginRateCad: number;
}

export type ShareType = "SUMMARY" | "TRADES";

export interface CreateShareLinkRequest {
  shareType: ShareType;
  data: string;
  requiresAuth: boolean;
  expiryDays: number;
}

export interface ShareLinkResponse {
  code: string;
  shareType: ShareType;
  data: string;
  requiresAuth: boolean;
  expiresAt: string;
  accessCount: number;
  createdAt: string;
}

export type TaxYearPassStatus = "PENDING" | "PROCESSING" | "PAID" | "FAILED" | "REFUNDED";

export interface TaxYearPass {
  id: string;
  taxYear: number;
  status: TaxYearPassStatus;
  // Minor units and upper-case ISO currency, as charged by Stripe. Null until Stripe reports a charge.
  amountTotal: number | null;
  currency: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
}

export interface TaxYearCheckoutResponse {
  checkoutUrl: string;
}

export interface TaxYearPrice {
  amountCents: number;
  currency: string;
}

export interface TaxYearOverviewItem {
  taxYear: number;
  closedTradeCount: number;
  // Symbols of the trades closed that year, alphabetical.
  symbols: string[];
  passStatus: TaxYearPassStatus | null;
  // True for admins, or with a PAID pass.
  unlocked: boolean;
  purchasable: boolean;
}

export interface TaxYearOverview {
  currentTaxYear: number;
  checkoutEnabled: boolean;
  price: TaxYearPrice | null;
  // Admins read every year and all-years reports without a pass.
  allYearsUnlocked: boolean;
  years: TaxYearOverviewItem[];
}

// Every field is optional and fields combine with AND. Accounts work like the trade list: the
// selection is accountIds plus unassigned trades when includeUnassigned is true, and an empty
// selection means every account. A null or missing taxYear means all years.
export interface TaxReportFilters {
  taxYear?: number | null;
  accountIds?: string[];
  includeUnassigned?: boolean;
  symbols?: string[];
  assetTypes?: AssetType[];
  currencies?: Currency[];
  directions?: TradeDirection[];
}

// Raw CSVs (transactions, trade ledger) and computed reports (Excel workbook, PDF) with the CRA view.
export type TaxReportExportType = "TRANSACTIONS" | "TRADE_LEDGER" | "WORKBOOK" | "PDF_REPORT";

export interface TaxReportExportRequest {
  reportType: TaxReportExportType;
  filters?: TaxReportFilters;
  includeNotes?: boolean;
}

export interface SummaryRow {
  key: string;
  label: string;
  currency: Currency;
  taxFree: boolean | null;
  tradeCount: number;
  winningTrades: number;
  losingTrades: number;
  gains: number;
  losses: number;
  fees: number;
  marginInterest: number;
  netRealizedPnl: number;
}

export type TaxReportInstrument = "STOCK" | "OPTION_CALL" | "OPTION_PUT";

// Round-up of one symbol, instrument, direction and currency. A long buys at entry and sells at exit,
// a short sells at entry and buys back at exit, so totalSold on short options is premium collected.
// Average prices are per share (the quoted option price); averageNetPnlPerUnit is per share or contract.
export interface PositionSummaryRow {
  symbol: string;
  instrument: TaxReportInstrument;
  direction: TradeDirection;
  currency: Currency;
  tradeCount: number;
  winningTrades: number;
  losingTrades: number;
  quantity: number;
  averageBuyPrice: number;
  averageSellPrice: number;
  totalBought: number;
  totalSold: number;
  fees: number;
  marginInterest: number;
  netRealizedPnl: number;
  averageNetPnlPerTrade: number;
  averageNetPnlPerUnit: number;
  averageDaysHeld: number;
}

export interface MarginInterestAccrued {
  currency: Currency;
  tradeCount: number;
  marginInterest: number;
}

export interface TaxReportSummary {
  // Null for all years.
  taxYear: number | null;
  tradeCount: number;
  // Null when no closed trade matches the filters.
  firstClosedOn: string | null;
  lastClosedOn: string | null;
  repurchaseFlagCount: number;
  totals: SummaryRow[];
  years: SummaryRow[];
  months: SummaryRow[];
  accounts: SummaryRow[];
  symbols: SummaryRow[];
  positions: PositionSummaryRow[];
  assetTypes: SummaryRow[];
  taxTreatment: SummaryRow[];
  // Interest accrued during the year by margin trades held in it, whenever they closed.
  marginInterestAccrued: MarginInterestAccrued[];
}
