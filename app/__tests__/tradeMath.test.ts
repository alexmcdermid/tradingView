import { describe, expect, it } from "vitest";
import { computeAnnualMarginFee, computeClosingMonthMarginFee, computeMarginFee } from "../utils/tradeMath";

// $1,000 notional at 36.5% accrues $1.00 of margin per day.
const marginTrade = {
  entryPrice: 100,
  quantity: 10,
  assetType: "STOCK" as const,
  marginRate: 36.5,
};

describe("computeAnnualMarginFee", () => {
  it("keeps the prior year's cents fixed when the close moves further into January", () => {
    const trade = { ...marginTrade, quantity: 100, marginRate: 4, openedAt: "2026-12-01", closedAt: "2027-01-01" };
    expect(computeAnnualMarginFee(trade, 2026)).toBe(33.97);
    expect(computeAnnualMarginFee(trade, 2027)).toBe(0);

    const extended = { ...trade, closedAt: "2027-01-15" };
    expect(computeMarginFee(extended)).toBe(49.32);
    expect(computeAnnualMarginFee(extended, 2026)).toBe(33.97);
    expect(computeAnnualMarginFee(extended, 2027)).toBe(15.35);
    expect(computeClosingMonthMarginFee(extended)).toBe(15.35);
  });

  it("includes a whole leap year and reconciles the converted charges to the trade total", () => {
    const trade = { ...marginTrade, openedAt: "2027-12-31", closedAt: "2029-01-01" };
    expect(computeAnnualMarginFee(trade, 2028)).toBe(366);
    expect(computeAnnualMarginFee(trade, 2029)).toBe(0);
    expect(computeAnnualMarginFee(trade, 2027, 0.696)).toBe(0.7);
    expect(computeAnnualMarginFee(trade, 2028, 0.696)).toBe(254.73);
  });
});

describe("computeClosingMonthMarginFee", () => {
  it("returns only the margin accrued in the closing month", () => {
    expect(computeClosingMonthMarginFee({ ...marginTrade, openedAt: "2024-01-15", closedAt: "2024-03-10" })).toBe(9);
  });

  it("returns the full margin when the trade opens in its closing month", () => {
    expect(computeClosingMonthMarginFee({ ...marginTrade, openedAt: "2024-03-01", closedAt: "2024-03-10" })).toBe(9);
  });

  it("returns zero when the trade closes on the first of a month", () => {
    expect(computeClosingMonthMarginFee({ ...marginTrade, openedAt: "2024-01-21", closedAt: "2024-02-01" })).toBe(0);
  });

  it("returns zero without a margin rate", () => {
    expect(
      computeClosingMonthMarginFee({ ...marginTrade, marginRate: 0, openedAt: "2024-01-01", closedAt: "2024-03-10" })
    ).toBe(0);
  });
});
