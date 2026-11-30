import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG } from "../src/seed";
import { pincodeSpoken, rupeesSpoken, ticketSpoken, visitSpoken } from "../src/spoken";

test("every digit-bearing catalog model has its exact spoken name", () => {
  const spokenNames = Object.fromEntries(CATALOG
    .flatMap((product) => product.models)
    .filter((model) => /\d/.test(model.name))
    .map((model) => [model.name, model.name_spoken]));

  assert.deepEqual(spokenNames, {
    "Enviro 32": "Enviro thirty-two",
    "Pebble Shine 15": "Pebble Shine fifteen litre",
    "VEI 400 Plus": "V E I four hundred Plus",
    "VND 400 Plus": "V N D four hundred Plus",
    "VWI 500": "V W I five hundred",
    "VG 300": "V G three hundred",
    "VGMEW 500 Plus": "V G M E W five hundred Plus",
    "Crystal 150": "Crystal one fifty",
    "Prime 1050": "Prime ten fifty",
    "Prime 1100": "Prime eleven hundred",
    "Prime 1250": "Prime twelve fifty",
    "Prime 1450": "Prime fourteen fifty",
    "Prime 1575": "Prime fifteen seventy-five",
    "Jaadoo 1150": "Jaadoo eleven fifty",
    "Smart 1350": "Smart thirteen fifty",
    "Velocity 500": "Velocity five hundred",
    "Wizmix 750": "Wizmix seven fifty",
    "Envy 750 NX": "Envy seven fifty N X",
  });
});

test("ticket numbers are grouped for speech", () => {
  assert.equal(ticketSpoken("VG-482915"), "V G, four eight two, nine one five");
});

test("rupees use Indian grouping and spoken hyphens", () => {
  assert.equal(rupeesSpoken(279), "two hundred and seventy-nine rupees");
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
