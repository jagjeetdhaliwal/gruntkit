import { defineTool, type Tool } from '../registry.ts';
import { carDepreciation, engineDisplacement, evChargingCost, evRange, gearRatio, horsepowerTorque, twoStrokeMix, tyreSize, vinCheck } from '../engines/travel/cars.ts';
import { cityDistance, speedEta } from '../engines/travel/trips.ts';
import { plugVoltage, randomCountry, tipping } from '../engines/travel/countries.ts';
import { plantSpacing } from '../engines/travel/garden.ts';

// Cars, electric vehicles, trips and travel abroad, plus the garden. Country and city
// tables are bundled; nothing is looked up online.
export const travelTools: Tool[] = [
  // Cars and engines
  defineTool(tyreSize, { id: 'tire-size-calculator', name: 'Tyre Size Calculator', category: 'utilities',
    description: 'Read a tyre size such as 225/45R17 as sidewall, diameter and revs per mile, or compare two sizes with the speedometer error.',
    keywords: ['tire size calculator', 'tyre size comparison', 'tire size comparison', 'wheel size', 'speedometer error', 'plus sizing'] }),
  defineTool(gearRatio, { id: 'gear-ratio', name: 'Gear Ratio and Speed Calculator', category: 'utilities',
    description: 'Road speed in each gear at an engine rpm, from the gear ratios, final drive and tyre size, with the rpm at 100 km/h.',
    keywords: ['gear ratio calculator', 'rpm to speed', 'final drive', 'gearing', 'mph per 1000 rpm', 'differential ratio'] }),
  defineTool(horsepowerTorque, { id: 'horsepower-torque', name: 'Horsepower and Torque Calculator', category: 'utilities',
    description: 'Give two of power, torque and rpm to get the third, in hp, kW or PS and lb-ft or Nm: hp = lb-ft × rpm / 5252.',
    keywords: ['hp to torque', 'torque to horsepower', 'kw to nm', '5252', 'engine power', 'brake horsepower'] }),
  defineTool(engineDisplacement, { id: 'engine-displacement', name: 'Engine Displacement Calculator', category: 'utilities',
    description: 'Engine capacity in cc, litres and cubic inches from the bore, stroke and number of cylinders, with the bore-to-stroke ratio.',
    keywords: ['engine cc calculator', 'bore and stroke', 'cubic inches', 'engine size', 'displacement formula', 'cylinder volume'] }),
  defineTool(twoStrokeMix, { id: 'two-stroke-mix', name: 'Two-Stroke Oil Mix Calculator', category: 'utilities',
    description: 'How much two-stroke oil to add to petrol for a 50:1, 40:1 or any ratio, in mL and fluid ounces, for litres or gallons.',
    keywords: ['2 stroke mix', '50:1 mix', 'chainsaw oil mix', 'petrol oil ratio', 'premix calculator', 'two cycle oil'] }),
  defineTool(carDepreciation, { id: 'car-depreciation', name: 'Car Depreciation Calculator', category: 'utilities',
    description: 'What a car may be worth in 1 to 30 years, with a steeper first year and a yearly rate after, year by year.',
    keywords: ['car value', 'vehicle depreciation', 'resale value', 'how much is my car worth', 'depreciation rate', 'used car value'] }),
  defineTool(evChargingCost, { id: 'ev-charging-cost', name: 'EV Charging Cost and Time Calculator', category: 'utilities',
    description: 'Cost and time to charge an electric car from one percentage to another, from battery size, charger power, price and charging losses.',
    keywords: ['ev charging cost', 'electric car charging time', 'kwh cost', 'home charger', 'charge time calculator', 'tesla charging cost'] }),
  defineTool(evRange, { id: 'ev-range', name: 'EV Range Calculator', category: 'utilities',
    description: 'How far an electric car goes on its charge, and whether it makes a trip with a reserve left, from battery size and energy use.',
    keywords: ['ev range', 'will i make it', 'electric car range', 'miles per kwh', 'range anxiety', 'state of charge'] }),
  defineTool(vinCheck, { id: 'vin-check-digit', name: 'VIN Decoder and Check Digit Validator', category: 'utilities',
    description: 'Check a 17-character VIN\'s check digit and read its region, maker code, model year, plant and serial, worked out offline.',
    keywords: ['vin decoder', 'vin check', 'vehicle identification number', 'check digit', 'model year from vin', 'wmi'] }),

  // Trips and travel
  defineTool(speedEta, { id: 'speed-eta', name: 'Arrival Time (ETA) Calculator', category: 'utilities',
    description: 'When you will arrive, from the departure time, distance, average speed and time for stops, with the driving and total time.',
    keywords: ['eta calculator', 'arrival time', 'what time will i arrive', 'drive time', 'road trip time', 'travel time'] }),
  defineTool(cityDistance, { id: 'distance-between-cities', name: 'Distance Between Cities', category: 'utilities',
    description: 'Straight-line distance between two of about 600 large cities and capitals in km, miles and nautical miles, with bearing and flight time. City and country names from GeoNames (CC BY 4.0).',
    keywords: ['city distance', 'how far is', 'flight distance', 'distance from london to paris', 'great circle', 'as the crow flies'] }),
  defineTool(plugVoltage, { id: 'plug-voltage-by-country', name: 'Plug Type and Voltage by Country', category: 'utilities',
    description: 'Plug types, mains voltage and frequency for about 130 countries, and whether your plugs from home need an adapter or a voltage converter. City and country names from GeoNames (CC BY 4.0).',
    keywords: ['travel adapter', 'plug type', 'do i need an adapter', 'voltage by country', 'power socket', 'type g plug'] }),
  defineTool(tipping, { id: 'tipping-by-country', name: 'Tipping Customs by Country', category: 'utilities',
    description: 'How much to tip in restaurants, taxis and hotels in about 50 countries, as general guidance for travellers. City and country names from GeoNames (CC BY 4.0).',
    keywords: ['tipping guide', 'how much to tip', 'tipping in japan', 'service charge', 'gratuity abroad', 'travel etiquette'] }),
  defineTool(randomCountry, { id: 'random-country', name: 'Random Country Generator', category: 'utilities',
    description: 'Pick random countries with their flag, capital and continent, from one continent or all, for quizzes and games; repeatable with a seed. The list holds every sovereign state and the territories of 100,000 people or more (such as Puerto Rico, Hong Kong and Guam), so a territory can come up. City and country names from GeoNames (CC BY 4.0).',
    keywords: ['random country', 'country generator', 'geography quiz', 'pick a country', 'random flag', 'capital cities'] }),

  // Garden
  defineTool(plantSpacing, { id: 'plant-spacing', name: 'Plant Spacing Calculator', category: 'utilities',
    description: 'How many plants fit in a bed at a given spacing, in square rows or staggered (triangular) rows, with plants per square metre.',
    keywords: ['how many plants', 'garden bed spacing', 'square foot gardening', 'triangular spacing', 'plant count', 'raised bed'] }),
];
