export const VISIT_CHARGE_RUPEES = 279;

export const PINCODES: Record<string, string> = {
  "560001": "M G Road, Bengaluru",
  "560034": "Koramangala, Bengaluru",
  "682017": "Kochi",
  "600040": "Anna Nagar, Chennai",
  "400076": "Powai, Mumbai",
  "110017": "Malviya Nagar, Delhi",
};

export interface CatalogProduct {
  type: string;
  aliases: string[];
  models: Array<{ name: string; name_spoken?: string; warranty_months: number }>;
  warranty_months: number;
}

export const CATALOG: CatalogProduct[] = [
  {
    type: "fan",
    aliases: [
      "fan", "ceiling fan", "table fan", "pedestal fan",
      "insight", "insight-g", "insight-x", "enviro", "enviro neo", "enviro pro", "enviro 32",
      "glado prime bldc", "haize pro", "mistal", "sonce prime", "sturdee vx", "glado prime vx",
    ],
    models: [
      { name: "Insight-G", warranty_months: 60 },
      { name: "Insight-X", warranty_months: 60 },
      { name: "Enviro Neo", warranty_months: 36 },
      { name: "Enviro Pro", warranty_months: 48 },
      { name: "Enviro 32", name_spoken: "Enviro thirty-two", warranty_months: 36 },
      { name: "Glado Prime BLDC", warranty_months: 60 },
      { name: "Haize Pro", warranty_months: 24 },
      { name: "Mistal", warranty_months: 24 },
      { name: "Sonce Prime", warranty_months: 24 },
      { name: "Sturdee VX", warranty_months: 30 },
      { name: "Glado Prime VX", warranty_months: 36 },
    ],
    warranty_months: 24,
  },
  {
    type: "water heater",
    aliases: [
      "water heater", "geyser", "water geyser", "hot water heater",
      "pebble", "pebble shine", "pebble shine plus", "pebble smart", "pebble max",
      "victo", "victo plus", "divino", "vistora", "glado", "valco", "sieta", "arizo", "luxecube",
    ],
    models: [
      { name: "Pebble Shine", warranty_months: 24 },
      { name: "Pebble Shine 15", name_spoken: "Pebble Shine fifteen litre", warranty_months: 24 },
      { name: "Pebble Shine Plus", warranty_months: 24 },
      { name: "Pebble Smart", warranty_months: 24 },
      { name: "Pebble Max", warranty_months: 24 },
      { name: "Victo", warranty_months: 24 },
      { name: "Victo Plus", warranty_months: 24 },
      { name: "Divino", warranty_months: 24 },
      { name: "Vistora", warranty_months: 24 },
      { name: "Glado", warranty_months: 24 },
      { name: "Valco", warranty_months: 24 },
      { name: "Sieta", warranty_months: 24 },
      { name: "Arizo", warranty_months: 24 },
      { name: "Luxecube", warranty_months: 24 },
    ],
    warranty_months: 24,
  },
  {
    type: "stabiliser",
    aliases: [
      "stabiliser", "stabilizer", "voltage stabiliser", "voltage stabilizer",
      "vei 400 plus", "vnd 400 plus", "vwi 500", "vg 300", "vgmew 500 plus", "crystal 150",
    ],
    models: [
      { name: "VEI 400 Plus", name_spoken: "V E I four hundred Plus", warranty_months: 24 },
      { name: "VND 400 Plus", name_spoken: "V N D four hundred Plus", warranty_months: 24 },
      { name: "VWI 500", name_spoken: "V W I five hundred", warranty_months: 24 },
      { name: "VG 300", name_spoken: "V G three hundred", warranty_months: 24 },
      { name: "VGMEW 500 Plus", name_spoken: "V G M E W five hundred Plus", warranty_months: 24 },
      { name: "Crystal 150", name_spoken: "Crystal one fifty", warranty_months: 24 },
    ],
    warranty_months: 24,
  },
  {
    type: "inverter",
    aliases: [
      "inverter", "home inverter", "ups", "prime", "prime 1050", "prime 1100", "prime 1250",
      "prime 1450", "prime 1575", "jaadoo 1150", "smart 1350",
    ],
    models: [
      { name: "Prime 1050", name_spoken: "Prime ten fifty", warranty_months: 24 },
      { name: "Prime 1100", name_spoken: "Prime eleven hundred", warranty_months: 24 },
      { name: "Prime 1250", name_spoken: "Prime twelve fifty", warranty_months: 24 },
      { name: "Prime 1450", name_spoken: "Prime fourteen fifty", warranty_months: 24 },
      { name: "Prime 1575", name_spoken: "Prime fifteen seventy-five", warranty_months: 24 },
      { name: "Jaadoo 1150", name_spoken: "Jaadoo eleven fifty", warranty_months: 24 },
      { name: "Smart 1350", name_spoken: "Smart thirteen fifty", warranty_months: 24 },
    ],
    warranty_months: 24,
  },
  { type: "inverter battery", aliases: ["inverter battery", "battery", "tubular battery"], models: [], warranty_months: 24 },
  {
    type: "mixer grinder",
    aliases: [
      "mixer grinder", "mixer", "grinder", "mixie", "velocity", "velocity 500", "invidia",
      "invidia dx", "wizmix 750", "envy 750 nx", "celera",
    ],
    models: [
      { name: "Velocity", warranty_months: 24 },
      { name: "Velocity 500", name_spoken: "Velocity five hundred", warranty_months: 24 },
      { name: "Invidia", warranty_months: 24 },
      { name: "Invidia DX", warranty_months: 24 },
      { name: "Wizmix 750", name_spoken: "Wizmix seven fifty", warranty_months: 24 },
      { name: "Envy 750 NX", name_spoken: "Envy seven fifty N X", warranty_months: 24 },
      { name: "Celera", warranty_months: 24 },
    ],
    warranty_months: 24,
  },
  { type: "air cooler", aliases: ["air cooler", "cooler", "desert cooler"], models: [], warranty_months: 24 },
  { type: "solar water heater", aliases: ["solar water heater", "solar geyser", "solar heater"], models: [], warranty_months: 24 },
  { type: "pump", aliases: ["pump", "water pump", "motor pump"], models: [], warranty_months: 24 },
  { type: "wire", aliases: ["wire", "wires", "cable", "house wire"], models: [], warranty_months: 24 },
];

export const PRODUCT_TYPES = CATALOG.map((product) => product.type) as [string, ...string[]];
export const PURCHASE_CHANNELS = ["online", "store", "canteen"] as const;
export type PurchaseChannel = (typeof PURCHASE_CHANNELS)[number];

export interface CustomerProduct {
  product_id: string;
  type: string;
  name_spoken: string;
  purchase_month: string;
}

export interface Customer {
  first_name: string;
  pincode: string;
  address_short: string;
  products: CustomerProduct[];
}

export const CUSTOMERS: Record<string, Customer> = {
  "+919800000001": {
    first_name: "Priya",
    pincode: "560034",
    address_short: "near Forum Mall, Koramangala",
    products: [
      { product_id: "priya-insight-g-fan", type: "fan", name_spoken: "Insight-G ceiling fan", purchase_month: "2026-03" },
      { product_id: "priya-pebble-shine-15", type: "water heater", name_spoken: "Pebble Shine fifteen litre water heater", purchase_month: "2023-01" },
    ],
  },
  "+919800000003": {
    first_name: "Rahul",
    pincode: "682017",
    address_short: "Panampilly Nagar, Kochi",
    products: [
      { product_id: "rahul-vei400-plus", type: "stabiliser", name_spoken: "V E I four hundred Plus stabiliser", purchase_month: "2025-08" },
    ],
  },
  "+919800000004": {
    first_name: "Meera",
    pincode: "600040",
    address_short: "Anna Nagar, Chennai",
    products: [
      { product_id: "meera-prime1250", type: "inverter", name_spoken: "Prime twelve fifty inverter", purchase_month: "2026-10" },
    ],
  },
};

export interface ProductRef {
  type: string;
  name_spoken: string;
}

export interface Ticket {
  id: string;
  type: "complaint" | "installation";
  product: ProductRef;
  status: string;
  visit_window?: { start: string; end: string };
  overdue: boolean;
  phone: string;
  purchase_channel?: PurchaseChannel;
  purchase_date?: string;
  whatsapp?: boolean;
  area?: string;
  pincode?: string;
  address_to_confirm?: boolean;
}

export const TICKETS: Ticket[] = [
  {
    id: "VG-482915",
    type: "complaint",
    product: { type: "stabiliser", name_spoken: "V E I four hundred Plus stabiliser" },
    status: "Technician assigned, but the visit is overdue",
    visit_window: { start: "2026-11-27T04:30:00.000Z", end: "2026-11-27T07:30:00.000Z" },
    overdue: true,
    phone: "+919800000003",
  },
  {
    id: "VG-731604",
    type: "installation",
    product: { type: "inverter", name_spoken: "Prime twelve fifty inverter" },
    status: "Installation scheduled",
    visit_window: { start: "2026-12-01T04:30:00.000Z", end: "2026-12-01T07:30:00.000Z" },
    overdue: false,
    phone: "+919800000004",
  },
];

export function productsSpoken(customer: Customer | undefined): string {
  if (!customer || customer.products.length === 0) return "";
  const names = customer.products.map((product) => product.name_spoken);
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
