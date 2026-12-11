import { describe, expect, it } from "vitest";
import { canStep, checkLineQuantities, fromMilli, nextStatus, orderCode, shortages, toMilli } from "./rules";

describe("warehouse order life cycle", () => {
  it("follows site → logistics manager → warehouse → site", () => {
    expect(nextStatus("DRAFT", "submit")).toBe("SUBMITTED");
    expect(nextStatus("SUBMITTED", "approve")).toBe("APPROVED");
    expect(nextStatus("APPROVED", "confirm")).toBe("CONFIRMED");
    expect(nextStatus("CONFIRMED", "ship")).toBe("SHIPPED");
    expect(nextStatus("SHIPPED", "receive")).toBe("RECEIVED");
  });

  it("never skips a step or reopens a closed order", () => {
    expect(canStep("SUBMITTED", "confirm")).toBe(false); // the logistics manager approves first
    expect(canStep("APPROVED", "ship")).toBe(false); // the warehouse confirms first
    expect(canStep("CONFIRMED", "receive")).toBe(false);
    for (const s of ["RECEIVED", "REJECTED", "CANCELLED"] as const) for (const step of ["submit", "approve", "confirm", "ship", "receive", "cancel"] as const) expect(canStep(s, step)).toBe(false);
  });

  it("can be cancelled until the goods have left, and declined by the warehouse", () => {
    expect(canStep("CONFIRMED", "cancel")).toBe(true);
    expect(canStep("SHIPPED", "cancel")).toBe(false);
    expect(nextStatus("APPROVED", "decline")).toBe("REJECTED");
    expect(canStep("SUBMITTED", "decline")).toBe(false);
  });
});

describe("quantities", () => {
  it("are compared exactly in thousandths", () => {
    expect(toMilli("2.5")).toBe(2500);
    expect(toMilli("0.001")).toBe(1);
    expect(toMilli("-3")).toBe(-3000);
    expect(fromMilli(2500)).toBe("2.5");
    expect(fromMilli(-1)).toBe("-0.001");
    expect(fromMilli(12000)).toBe("12");
  });

  it("checks every line against its limit", () => {
    const lines = [
      { id: "a", limit: "10" },
      { id: "b", limit: "2.5" },
    ];
    expect(checkLineQuantities(lines, [{ lineId: "a", quantity: "10" }, { lineId: "b", quantity: "0" }])).toEqual({});
    expect(checkLineQuantities(lines, [{ lineId: "a", quantity: "10.001" }, { lineId: "b", quantity: "2.5" }])).toEqual({ a: "warehouse.overLimit" });
    expect(checkLineQuantities(lines, [{ lineId: "a", quantity: "1" }])).toEqual({ b: "warehouse.lineMissing" });
    expect(checkLineQuantities(lines, [{ lineId: "a", quantity: "1" }, { lineId: "b", quantity: "1" }, { lineId: "x", quantity: "1" }])).toEqual({ x: "warehouse.lineMissing" });
  });

  it("finds shortages on receipt", () => {
    expect(shortages([{ id: "a", shippedQty: "5", receivedQty: "4" }, { id: "b", shippedQty: "5", receivedQty: "5" }, { id: "c", shippedQty: null, receivedQty: null }])).toEqual(["a"]);
  });

  it("formats the order number", () => {
    expect(orderCode(42)).toBe("VT-0042");
  });
});
