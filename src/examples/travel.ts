import type { Examples } from './types.ts';

// Worked by hand or checked in Python 3. City coordinates are GeoNames' (CC BY 4.0).
const HAND = 'worked by hand';

export const travelExamples: Examples = {
  'tire-size-calculator': [
    { title: 'one size', args: { size: '225/45R17' }, expect: { data: { size: '225/45R17', sidewall: '101.3 mm (3.99 in)', diameter: '634.3 mm (24.97 in)', revsPerKm: 501.8, revsPerMile: 807.6 } }, source: '17 × 25.4 + 2 × 225 × 0.45 = 634.3 mm' },
    { title: 'compare two sizes', args: { size: '225/45R17', compare: '235/40R18' }, expect: { contains: ['diameter: 634.3 mm (24.97 in) → 645.2 mm (25.4 in)', 'diameterDifference: +1.72% (10.9 mm)', 'speedometer: when it shows 100, you are doing 101.7'] }, source: '645.2 / 634.3' },
    { title: 'a flotation size', args: { size: '33x12.50R15' }, expect: { data: { diameter: '838.2 mm (33 in)', sidewall: '228.6 mm (9 in)' } }, source: HAND },
    { title: 'not a size', args: { size: '225R17' }, expect: { error: 'is not a tyre size' } },
  ],
  'gear-ratio': [
    { title: 'speed in each gear at 3000 rpm', args: { gears: '3.36, 2.09, 1.47, 1.10, 0.87', finalDrive: 3.94, tyre: '205/55R16', rpm: 3000 }, expect: { contains: ['gear 1 (3.36 × 3.94 = 13.2384): 27 km/h, 16.8 mph; 11114 rpm at 100 km/h', 'gear 5 (0.87 × 3.94 = 3.4278): 104.2 km/h, 64.8 mph; 2878 rpm at 100 km/h'] }, source: 'rpm / overall ratio × π × 631.9 mm × 60' },
    { title: 'a bare 26 is not read as 26 mm', args: { gears: '1', finalDrive: 4, tyre: '26' }, expect: { error: 'if you meant 26 inches' } },
  ],
  'horsepower-torque': [
    { title: 'torque and rpm to power', args: { torque: 300, rpm: 5252 }, expect: { contains: ['power: 299.99 hp, 223.71 kW, 304.15 PS', 'torque: 300 lb-ft, 406.75 Nm'] }, source: 'the curves cross near 5252 rpm (5252.1 exactly)' },
    { title: 'kW and rpm to Nm', args: { power: 100, powerUnit: 'kW', rpm: 4000, torqueUnit: 'Nm' }, expect: { contains: ['torque: 176.08 lb-ft, 238.73 Nm'] }, source: '100000 / (4000 × 2π / 60)' },
    { title: 'exactly two values', args: { power: 100 }, expect: { error: 'exactly two' } },
  ],
  'engine-displacement': [
    { args: { bore: 86, stroke: 86, cylinders: 4 }, expect: { data: { displacement: '1998.2 cc', litres: '2 L', cubicInches: '121.9 cu in', boreStrokeRatio: '1 (square)' } }, source: 'π / 4 × 8.6² × 8.6 × 4' },
  ],
  'two-stroke-mix': [
    { title: '5 litres at 50:1', args: { ratio: 50, fuel: 5 }, expect: { data: { oil: '100 mL', oilUsFlOz: '3.38 US fl oz' } }, source: '5000 / 50' },
    { title: 'a US gallon at 50:1', args: { ratio: 50, fuel: 1, fuelUnit: 'US gal' }, expect: { data: { oil: '75.7 mL', oilUsFlOz: '2.56 US fl oz' } }, source: '128 fl oz / 50' },
  ],
  'car-depreciation': [
    { args: { price: 30000, years: 5 }, expect: { contains: ['value after 5 years: 12,528.15', 'total depreciation: 17,471.85 (58.2%)', 'year 1: worth 24,000.00, lost 6,000.00'] }, source: '30000 × 0.8 × 0.85⁴' },
  ],
  'ev-charging-cost': [
    { title: '20 to 80% on a 7 kW wallbox', args: { battery: 60, from: 20, to: 80, power: 7, price: 0.3, consumption: 16 }, expect: { data: { cost: 12, energyAdded: '36 kWh into the battery', energyDrawn: '40 kWh from the charger', time: '5 h 43 min at a steady 7 kW', rangeAdded: '225 km (140 mi)' } }, source: '36 kWh / 0.9 = 40 kWh; 40 / 7 h' },
  ],
  'ev-range': [
    { title: 'will a 250 km trip work', args: { battery: 75, charge: 80, consumption: 18, trip: 250 }, expect: { data: { range: '333.3 km (207.1 mi) to empty', arrivalCharge: '20%', verdict: 'yes: you arrive with 20%' } }, source: '60 kWh / 0.18 kWh per km' },
  ],
  'vin-check-digit': [
    { title: 'a valid VIN with X as its check digit', args: { vin: '1M8GDM9AXKP042788' }, expect: { data: { checkDigit: 'X: correct', region: 'North America', country: 'United States', modelYear: '1989' } }, source: 'a widely quoted sample VIN; weighted sum mod 11 = 10, written X' },
    { title: 'a wrong check digit', args: { vin: '1M8GDM9A1KP042788' }, expect: { contains: ['checkDigit: 1: wrong, the other characters call for X'] }, source: HAND },
    { title: 'letters I, O and Q are never used', args: { vin: '1M8GDM9AXKP04278O' }, expect: { error: 'I, O and Q are never used' } },
  ],
  'speed-eta': [
    { args: { depart: '08:30', distance: 300, speed: 90, breaks: 30 }, expect: { data: { arrival: '12:20', drivingTime: '3 h 20 min', totalTime: '3 h 50 min' } }, source: HAND },
    { title: 'overnight, with a date', args: { depart: '2026-07-01 22:00', distance: 500, unit: 'mi', speed: 60 }, expect: { data: { arrival: '2026-07-02 06:20' } }, source: HAND },
  ],
  'distance-between-cities': [
    { title: 'London to Paris', args: { from: 'London', to: 'Paris' }, expect: { data: { distance: '344 km', miles: '214 mi', initialBearing: '148° (SSE)' } }, source: 'Vincenty on GeoNames city centres' },
    { title: 'other names work too', args: { from: 'NYC', to: 'Tokyo' }, expect: { data: { from: 'New York City, United States (40.714, -74.006)', distance: '10873 km' } }, source: 'Vincenty on GeoNames city centres' },
    { title: 'a country tells two cities apart', args: { from: 'Valencia, Spain', to: 'Valencia, Venezuela' }, expect: { contains: ['from: Valencia, Spain', 'to: Valencia, Venezuela'] } },
    { title: 'unknown cities are refused', args: { from: 'Atlantis', to: 'Paris' }, expect: { error: 'is not in the table' } },
  ],
  'plug-voltage-by-country': [
    { title: 'from the UK to Japan', args: { country: 'Japan', from: 'UK' }, expect: { contains: ['Japan: plug types A, B; 100 V, 50/60 Hz', 'from United Kingdom: you need an adapter', 'different voltage (230 V at home, 100 V there)'] }, source: 'IEC World Plugs' },
    { title: 'France to Germany needs nothing', args: { country: 'Germany', from: 'France' }, expect: { data: { adapter: 'no adapter needed' } }, source: 'IEC World Plugs' },
  ],
  'tipping-by-country': [
    { args: { country: 'Japan' }, expect: { contains: ['restaurants: no tipping'] } },
    { title: 'by code', args: { country: 'us' }, expect: { data: { country: 'United States' } } },
  ],
  'random-country': [
    { title: 'repeatable with a seed', args: { count: 3, seed: 'quiz' }, expect: { text: '🇲🇦 Morocco (MA), capital Rabat, Africa\n🇷🇸 Serbia (RS), capital Belgrade, Europe\n🇨🇮 Ivory Coast (CI), capital Yamoussoukro, Africa' } },
    { title: 'one continent', args: { count: 5, continent: 'Oceania', seed: 'x' }, expect: { matches: '^(.*, Oceania\\n){4}.*, Oceania$' } },
  ],
  'plant-spacing': [
    { title: 'a 240 × 120 cm bed at 30 cm', args: { length: 240, width: 120, spacing: 30 }, expect: { data: { plants: 32, rows: 4, perRow: '8' } }, source: '8 across × 4 down, half a space from each edge' },
    { title: 'staggered rows', args: { length: 240, width: 120, spacing: 30, layout: 'triangular' }, expect: { data: { plants: 30, perRow: '8 and 7 alternately' } }, source: HAND },
  ],
};
