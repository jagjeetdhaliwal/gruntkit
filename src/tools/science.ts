import { defineTool, type Tool } from '../registry.ts';
import { density, dilution, equationBalancer, halfLife, idealGas, molarMass, molarity } from '../engines/science/chemistry.ts';
import { projectileMotion, speedDistanceTime, suvat } from '../engines/science/physics.ts';
import { batteryLife, ledResistor, ohmsLaw, resistorColorCode, voltageDrop } from '../engines/science/electronics.ts';

// Chemistry, physics and electronics for the lab, the bench and homework.
export const scienceTools: Tool[] = [
  // Chemistry
  defineTool(molarMass, { id: 'molar-mass-calculator', name: 'Molar Mass Calculator', category: 'utilities',
    description: 'Molar mass of a chemical formula such as Ca(OH)2 or CuSO4·5H2O from IUPAC atomic weights, with the mass percent of each element and grams to moles.',
    keywords: ['molecular weight', 'formula mass', 'g/mol', 'grams to moles', 'percent composition', 'chemistry'] }),
  defineTool(equationBalancer, { id: 'equation-balancer', name: 'Chemical Equation Balancer', category: 'utilities',
    description: 'Balance a chemical equation such as C3H8 + O2 = CO2 + H2O with the smallest whole-number coefficients, solved exactly, ions and charges included.',
    keywords: ['balance chemical equations', 'stoichiometry', 'reaction balancer', 'redox', 'coefficients', 'chemistry'] }),
  defineTool(dilution, { id: 'dilution-calculator', name: 'Dilution Calculator (C1V1 = C2V2)', category: 'utilities',
    description: 'Work out the missing one of C1, V1, C2 and V2 for diluting a stock solution, with the solvent to add and the dilution factor.',
    keywords: ['c1v1 c2v2', 'dilute a solution', 'stock solution', 'lab prep', 'serial dilution', 'concentration'] }),
  defineTool(molarity, { id: 'molarity-calculator', name: 'Molarity Calculator', category: 'utilities',
    description: 'Molarity, mass of solute or volume of solution, whichever is missing, from a formula or molar mass: how many grams make 250 mL of 0.1 M NaCl.',
    keywords: ['molar concentration', 'mol/l', 'grams to make a solution', 'lab prep', 'moles', 'molar solution'] }),
  defineTool(idealGas, { id: 'ideal-gas-calculator', name: 'Ideal Gas Law Calculator', category: 'utilities',
    description: 'PV = nRT: find pressure, volume, moles or temperature from the other three, in kPa, atm, bar, mmHg or psi, litres or m³, and K, °C or °F.',
    keywords: ['pv=nrt', 'gas law', 'pressure volume temperature', 'moles of gas', 'stp', 'physics'] }),
  defineTool(halfLife, { id: 'half-life-calculator', name: 'Half-Life Calculator', category: 'utilities',
    description: 'Radioactive or any exponential decay: find the amount left, the starting amount, the time or the half-life from the other three, with the decay constant.',
    keywords: ['radioactive decay', 'decay constant', 'carbon dating', 'half life formula', 'exponential decay', 'drug half life'] }),
  defineTool(density, { id: 'density-calculator', name: 'Density Calculator', category: 'utilities',
    description: 'Density, mass or volume, whichever is missing, in kg/m³, g/cm³, lb/ft³ and more, and whether it would float in water.',
    keywords: ['density formula', 'mass volume density', 'g/cm3', 'kg/m3', 'specific gravity', 'school physics'] }),

  // Physics
  defineTool(suvat, { id: 'suvat-calculator', name: 'SUVAT Calculator', category: 'utilities',
    description: 'Constant-acceleration motion: give three of s, u, v, a and t to get the other two, both answers where there are two, with the equations used.',
    keywords: ['kinematics', 'equations of motion', 'constant acceleration', 'displacement velocity time', 'free fall', 'physics'] }),
  defineTool(speedDistanceTime, { id: 'speed-distance-time', name: 'Speed, Distance and Time Calculator', category: 'utilities',
    description: 'Find speed, distance or time from the other two, in km, miles and knots, with times like 1:30:00, and the pace per kilometre and mile.',
    keywords: ['speed calculator', 'distance calculator', 'travel time', 'average speed', 'how long will it take', 'mph'] }),
  defineTool(projectileMotion, { id: 'projectile-motion', name: 'Projectile Motion Calculator', category: 'utilities',
    description: 'Range, flight time, highest point and landing speed of a projectile from its launch speed, angle and height, without air resistance.',
    keywords: ['projectile range', 'trajectory', 'launch angle', 'time of flight', 'maximum height', 'physics'] }),

  // Electronics
  defineTool(ohmsLaw, { id: 'ohms-law', name: 'Ohm\'s Law Calculator', category: 'utilities',
    description: 'Give any two of voltage, current, resistance and power to get the other two, with the formulas, written with SI prefixes such as 4.7 kΩ.',
    keywords: ['ohms law', 'v=ir', 'power formula', 'watts volts amps', 'resistance', 'electronics'] }),
  defineTool(resistorColorCode, { id: 'resistor-color-code', name: 'Resistor Colour Code Calculator', category: 'utilities',
    description: 'Read a 3-, 4-, 5- or 6-band resistor\'s colours as ohms and tolerance (IEC 60062), or turn a value such as 4k7 into its bands.',
    keywords: ['resistor color code', 'resistor bands', 'colour bands', '4 band resistor', '5 band resistor', 'electronics'] }),
  defineTool(ledResistor, { id: 'led-resistor', name: 'LED Resistor Calculator', category: 'utilities',
    description: 'Series resistor for one LED or a string of them from the supply voltage, forward voltage and current, with the next standard E12 and E24 values and wattage.',
    keywords: ['led series resistor', 'current limiting resistor', 'led calculator', 'arduino led', 'forward voltage', 'electronics'] }),
  defineTool(voltageDrop, { id: 'voltage-drop', name: 'Voltage Drop Calculator', category: 'utilities',
    description: 'Voltage drop on a cable run from current, length and wire size (AWG or mm²), copper or aluminium, DC, single or three phase, with the smallest size that fits.',
    keywords: ['wire size calculator', 'cable size', 'awg', 'voltage drop formula', 'wire gauge', 'cable run'] }),
  defineTool(batteryLife, { id: 'battery-life', name: 'Battery Life Calculator', category: 'utilities',
    description: 'How long a battery lasts from its capacity (mAh, Ah or Wh) and the load, with sleep current and duty cycle for devices that wake now and then.',
    keywords: ['battery runtime', 'mah calculator', 'how long will my battery last', 'battery capacity', 'power bank', 'iot battery'] }),
];
