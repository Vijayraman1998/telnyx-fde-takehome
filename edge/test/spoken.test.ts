import test from "node:test";
import assert from "node:assert/strict";
import { pincodeSpoken, rupeesSpoken, ticketSpoken, visitSpoken } from "../src/spoken";

test("ticket numbers are grouped for speech", () => {
  assert.equal(ticketSpoken("VG-482915"), "V G, four eight two, nine one five");
});

test("rupees use Indian grouping and spoken hyphens", () => {
  assert.equal(rupeesSpoken(350), "three hundred and fifty rupees");
  assert.equal(rupeesSpoken(1450), "one thousand four hundred and fifty rupees");
  assert.equal(rupeesSpoken(125000), "one lakh twenty-five thousand rupees");
  assert.equal(rupeesSpoken(99999), "ninety-nine thousand nine hundred and ninety-nine rupees");
});

test("visit windows use the IST date and times", () => {
  assert.equal(
    visitSpoken("2025-12-02T04:30:00.000Z", "2025-12-02T07:30:00.000Z"),
    "Tuesday, the second of December, between ten in the morning and one in the afternoon",
  );
});

test("pincodes are read digit by digit", () => {
  assert.equal(pincodeSpoken("560034"), "five six zero zero three four");
});
