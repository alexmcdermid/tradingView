import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearCsrfToken } from "../api/client";
import { downloadTaxReportExport } from "../api/reports";

type SentRequest = { url: string; init?: RequestInit };

function mockExportResponse(responseHeaders: Record<string, string>) {
  const sentRequests: SentRequest[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/auth/csrf")) {
      return new Response(JSON.stringify({ headerName: "X-XSRF-TOKEN", token: "csrf-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    sentRequests.push({ url, init });
    return new Response("trade_id,description\r\n", {
      status: 200,
      headers: { "Content-Type": "text/csv; charset=UTF-8", ...responseHeaders },
    });
  });
  return sentRequests;
}

describe("downloadTaxReportExport", () => {
  beforeEach(() => {
    clearCsrfToken();
    vi.restoreAllMocks();
  });

  it("names the file from the Content-Disposition header the API exposes", async () => {
    const sentRequests = mockExportResponse({
      "Content-Disposition": 'attachment; filename="tradelog-2025-dispositions-ibkr-AAPL.csv"',
    });

    const download = await downloadTaxReportExport({
      reportType: "DISPOSITIONS",
      filters: { taxYear: 2025, accountIds: ["account-1"], symbols: ["AAPL"] },
      includeNotes: false,
    });

    expect(download.filename).toBe("tradelog-2025-dispositions-ibkr-AAPL.csv");
    expect(await download.blob.text()).toBe("trade_id,description\r\n");
    expect(sentRequests).toHaveLength(1);
    const [{ url, init }] = sentRequests;
    expect(url).toMatch(/\/reports\/exports$/);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Accept")).toBe("text/csv, application/json");
    expect(JSON.parse(String(init?.body))).toEqual({
      reportType: "DISPOSITIONS",
      filters: { taxYear: 2025, accountIds: ["account-1"], symbols: ["AAPL"] },
      includeNotes: false,
    });
  });

  it("falls back to the server's naming scheme without the header", async () => {
    mockExportResponse({});

    const yearDownload = await downloadTaxReportExport({
      reportType: "REPURCHASE_REVIEW",
      filters: { taxYear: 2024 },
    });
    const allYearsDownload = await downloadTaxReportExport({ reportType: "ANNUAL_SUMMARY" });

    expect(yearDownload.filename).toBe("tradelog-2024-repurchase-review.csv");
    expect(allYearsDownload.filename).toBe("tradelog-all-years-annual-summary.csv");
  });

  it("asks for a PDF and falls back to a .pdf name for the PDF report", async () => {
    const sentRequests = mockExportResponse({});

    const download = await downloadTaxReportExport({
      reportType: "PDF_REPORT",
      filters: { taxYear: 2025, symbols: ["AAPL"] },
    });

    expect(download.filename).toBe("tradelog-2025-report.pdf");
    expect(new Headers(sentRequests[0].init?.headers).get("Accept")).toBe("application/pdf, application/json");
  });
});
