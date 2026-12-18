import { request, requestBlob } from "./client";
import type {
  TaxReportExportRequest,
  TaxReportExportType,
  TaxReportFilters,
  TaxReportSummary,
  TaxYearOverview,
} from "./types";

type ExportFormat = "csv" | "xlsx" | "pdf";

const EXPORT_MEDIA_TYPES: Record<ExportFormat, string> = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

// The server's filename slug and extension for each export, used only as a fallback filename.
const EXPORT_FILENAMES: Record<TaxReportExportType, { slug: string; extension: ExportFormat }> = {
  TRANSACTIONS: { slug: "transactions", extension: "csv" },
  TRADE_LEDGER: { slug: "trade-ledger", extension: "csv" },
  CLOSED_TRADES: { slug: "closed-trades", extension: "csv" },
  OPEN_TRADES: { slug: "open-trades", extension: "csv" },
  WORKBOOK: { slug: "workbook", extension: "xlsx" },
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
    headers: { Accept: `${EXPORT_MEDIA_TYPES[extension]}, application/json` },
    body: JSON.stringify(exportRequest),
    // The API exposes Content-Disposition through CORS, so the server names the file after the
    // filters. This fallback is only for a response that arrives without the header.
    fallbackFilename: `tradelog-${yearPart}-${slug}.${extension}`,
  });
}
