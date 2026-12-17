import { request, requestBlob } from "./client";
import type {
  TaxReportExportRequest,
  TaxReportExportType,
  TaxReportFilters,
  TaxReportSummary,
  TaxYearOverview,
} from "./types";

const EXPORT_FILENAME_SLUGS: Record<TaxReportExportType, string> = {
  TRADE_LEDGER: "trade-ledger",
  DISPOSITIONS: "dispositions",
  ANNUAL_SUMMARY: "annual-summary",
  REPURCHASE_REVIEW: "repurchase-review",
};

export async function fetchTaxYearOverview() {
  return request<TaxYearOverview>("/reports/tax-years");
}

export async function fetchTaxReportSummary(filters: TaxReportFilters) {
  return request<TaxReportSummary>("/reports/summary", {
    method: "POST",
    body: JSON.stringify(filters),
  });
}

export async function downloadTaxReportExport(exportRequest: TaxReportExportRequest) {
  const yearPart = exportRequest.filters?.taxYear ?? "all-years";
  return requestBlob("/reports/exports", {
    method: "POST",
    // JSON stays acceptable so error responses keep their message.
    headers: { Accept: "text/csv, application/json" },
    body: JSON.stringify(exportRequest),
    // The API exposes Content-Disposition through CORS, so the server names the file after the
    // filters. This fallback is only for a response that arrives without the header.
    fallbackFilename: `tradelog-${yearPart}-${EXPORT_FILENAME_SLUGS[exportRequest.reportType]}.csv`,
  });
}
