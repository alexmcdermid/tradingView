import { request, requestBlob } from "./client";
import type {
  TaxReportExportRequest,
  TaxReportExportType,
  TaxReportFilters,
  TaxReportSummary,
  TaxYearOverview,
} from "./types";

// The server's filename slug and extension for each export, used only as a fallback filename.
const EXPORT_FILENAMES: Record<TaxReportExportType, { slug: string; extension: "csv" | "pdf" }> = {
  TRADE_LEDGER: { slug: "trade-ledger", extension: "csv" },
  DISPOSITIONS: { slug: "dispositions", extension: "csv" },
  ANNUAL_SUMMARY: { slug: "annual-summary", extension: "csv" },
  POSITION_SUMMARY: { slug: "position-summary", extension: "csv" },
  REPURCHASE_REVIEW: { slug: "repurchase-review", extension: "csv" },
  PDF_REPORT: { slug: "report", extension: "pdf" },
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
  const { slug, extension } = EXPORT_FILENAMES[exportRequest.reportType];
  return requestBlob("/reports/exports", {
    method: "POST",
    // JSON stays acceptable so error responses keep their message.
    headers: { Accept: `${extension === "pdf" ? "application/pdf" : "text/csv"}, application/json` },
    body: JSON.stringify(exportRequest),
    // The API exposes Content-Disposition through CORS, so the server names the file after the
    // filters. This fallback is only for a response that arrives without the header.
    fallbackFilename: `tradelog-${yearPart}-${slug}.${extension}`,
  });
}
