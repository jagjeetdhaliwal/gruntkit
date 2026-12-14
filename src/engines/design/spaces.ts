// Colour spaces of CSS Color 4 converted to and from sRGB (0-255 channels). The matrices and
// constants are the ones the specification gives in its sample code (section 18): CIE Lab and
// LCH use a D50 white with Bradford adaptation, OKLab is Björn Ottosson's (2020).

type Vec = [number, number, number];
type Matrix = [Vec, Vec, Vec];

const times = (m: Matrix, [x, y, z]: Vec): Vec => m.map((row) => row[0] * x + row[1] * y + row[2] * z) as Vec;

/** sRGB channel (0-255) to linear light (0-1), and back; the same curve serves display-p3. */
export const toLinear = (c: number): number => {
  const v = c / 255;
  const size = Math.abs(v);
  return size <= 0.04045 ? v / 12.92 : Math.sign(v) * ((size + 0.055) / 1.055) ** 2.4;
};
export const fromLinear = (v: number): number => {
  const size = Math.abs(v);
  return 255 * (size <= 0.0031308 ? 12.92 * v : Math.sign(v) * (1.055 * size ** (1 / 2.4) - 0.055));
};

const SRGB_TO_XYZ: Matrix = [
  [0.41239079926595934, 0.357584339383878, 0.1804807884018343],
  [0.21263900587151027, 0.715168678767756, 0.07219231536073371],
  [0.01933081871559182, 0.11919477979462598, 0.9505321522496607],
];
const XYZ_TO_SRGB: Matrix = [
  [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
  [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
];
const P3_TO_XYZ: Matrix = [
  [0.4865709486482162, 0.26566769316909306, 0.1982172852343625],
  [0.2289745640697488, 0.6917385218365064, 0.079286914093745],
  [0, 0.04511338185890264, 1.043944368900976],
];
const D50_TO_D65: Matrix = [
  [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
  [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
  [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
];
const D65_TO_D50: Matrix = [
  [1.0479297925449969, 0.022946870601609652, -0.05019226628920524],
  [0.02962780877005599, 0.9904344267538799, -0.017073799063418826],
  [-0.009243040646204504, 0.015055191490298152, 0.7518742814281371],
];
const D50: Vec = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

export interface Channels { r: number; g: number; b: number }

const rgbOf = ([r, g, b]: Vec): Channels => ({ r: fromLinear(r), g: fromLinear(g), b: fromLinear(b) });
const linearOf = (c: Channels): Vec => [toLinear(c.r), toLinear(c.g), toLinear(c.b)];

/** CIE XYZ with a D65 white to sRGB, unclamped. */
export const fromXyz65 = (xyz: Vec): Channels => rgbOf(times(XYZ_TO_SRGB, xyz));
export const fromXyz50 = (xyz: Vec): Channels => fromXyz65(times(D50_TO_D65, xyz));
/** display-p3 channels (0-1, gamma encoded) to sRGB. */
export const fromP3 = (p3: Vec): Channels => fromXyz65(times(P3_TO_XYZ, p3.map((v) => toLinear(v * 255)) as Vec));
/** srgb-linear channels (0-1) to sRGB. */
export const fromSrgbLinear = (v: Vec): Channels => rgbOf(v);

const KAPPA = 24389 / 27;
const EPSILON = 216 / 24389;

export interface Lab { L: number; a: number; b: number }

/** CIE Lab (D50, L 0-100) to sRGB, unclamped. */
export function fromLab({ L, a, b }: Lab): Channels {
  const f1 = (L + 16) / 116;
  const [f0, f2] = [a / 500 + f1, f1 - b / 200];
  const x = f0 ** 3 > EPSILON ? f0 ** 3 : (116 * f0 - 16) / KAPPA;
  const y = L > KAPPA * EPSILON ? f1 ** 3 : L / KAPPA;
  const z = f2 ** 3 > EPSILON ? f2 ** 3 : (116 * f2 - 16) / KAPPA;
  return fromXyz50([x * D50[0], y, z * D50[2]]);
}

/** sRGB to CIE Lab (D50, L 0-100). */
export function toLab(c: Channels): Lab {
  const [x, y, z] = times(D65_TO_D50, times(SRGB_TO_XYZ, linearOf(c)));
  const f = (v: number) => (v > EPSILON ? Math.cbrt(v) : (KAPPA * v + 16) / 116);
  const [fx, fy, fz] = [f(x / D50[0]), f(y), f(z / D50[2])];
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

export function toOklab(c: Channels): Lab {
  const [r, g, b] = linearOf(c);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  };
}

/** OKLab to sRGB channels 0-255, unclamped (values outside 0-255 are out of gamut). */
export function fromOklab({ L, a, b }: Lab): Channels {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return rgbOf([
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ]);
}

/** Polar (LCH) form to rectangular: chroma and hue in degrees to a and b. */
export const fromPolar = (L: number, C: number, h: number): Lab => ({ L, a: C * Math.cos((h * Math.PI) / 180), b: C * Math.sin((h * Math.PI) / 180) });
