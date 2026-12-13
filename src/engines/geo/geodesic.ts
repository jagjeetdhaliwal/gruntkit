// The inverse geodesic problem on the WGS 84 ellipsoid: the shortest distance between two points
// and the azimuths at each end. This follows C. F. F. Karney, "Algorithms for geodesics", Journal of
// Geodesy 87 (2013) 43-55: the geodesic is mapped onto an auxiliary sphere, the distance and
// longitude integrals are series in the small parameter eps (to sixth order, good to a few
// nanometres on the Earth), and the azimuth at the first point is found by Newton's method on the
// longitude, kept inside a bracket and backed by bisection. Unlike Vincenty's iteration, this
// converges for every pair of points, nearly opposite ones included.

const A = 6378137;
const F = 1 / 298.257223563;
const F1 = 1 - F;
const B = A * F1;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
/** The third flattening. */
const N = F / (2 - F);
const RAD = Math.PI / 180;
const TINY = Math.sqrt(Number.MIN_VALUE);
const TOL0 = Number.EPSILON;
const TOLB = TOL0;
const NEWTON_STEPS = 20;
const MAX_STEPS = NEWTON_STEPS + 53 + 10;

/** sin and cos of an angle in degrees, exact at multiples of 90°. */
function sincosd(deg: number): [number, number] {
  let r = deg % 360;
  const q = Math.round(r / 90);
  r -= 90 * q;
  const s = Math.sin(r * RAD), c = Math.cos(r * RAD);
  switch (((q % 4) + 4) % 4) {
    case 0: return [s + 0, c + 0];
    case 1: return [c + 0, -s + 0];
    case 2: return [-s + 0, -c + 0];
    default: return [-c + 0, s + 0];
  }
}

/** The difference lon2 - lon1 reduced to (-180, 180]. */
function angDiff(lon1: number, lon2: number): number {
  let d = (lon2 - lon1) % 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
}

const norm = (s: number, c: number): [number, number] => { const h = Math.hypot(s, c); return [s / h, c / h]; };

/** Sum of c[l] sin(2 l sigma) for l = 1..6, with sigma given by its sine and cosine. */
function sinSeries(s: number, c: number, coeffs: number[]): number {
  const sigma = Math.atan2(s, c);
  let sum = 0;
  for (let l = 1; l < coeffs.length; l++) sum += coeffs[l]! * Math.sin(2 * l * sigma);
  return sum;
}

// Series for the distance integral I1 (Karney 2013, eqs. 17-18) and the reduced-length integral I2 (eqs. 42-43).
function a1m1(eps: number): number {
  const e2 = eps * eps;
  return (1 + e2 * (1 / 4 + e2 * (1 / 64 + e2 / 256))) / (1 - eps) - 1;
}
function c1(eps: number): number[] {
  const e2 = eps * eps, e3 = e2 * eps, e4 = e3 * eps, e5 = e4 * eps, e6 = e5 * eps;
  return [0,
    -eps / 2 + (3 / 16) * e3 - e5 / 32,
    -e2 / 16 + e4 / 32 - (9 / 2048) * e6,
    -e3 / 48 + (3 / 256) * e5,
    -(5 / 512) * e4 + (3 / 512) * e6,
    -(7 / 1280) * e5,
    -(7 / 2048) * e6];
}
function a2m1(eps: number): number {
  const e2 = eps * eps;
  return (1 - eps) * (1 + e2 * (1 / 4 + e2 * (9 / 64 + (25 / 256) * e2))) - 1;
}
function c2(eps: number): number[] {
  const e2 = eps * eps, e3 = e2 * eps, e4 = e3 * eps, e5 = e4 * eps, e6 = e5 * eps;
  return [0,
    eps / 2 + e3 / 16 + e5 / 32,
    (3 / 16) * e2 + e4 / 32 + (35 / 2048) * e6,
    (5 / 48) * e3 + (5 / 256) * e5,
    (35 / 512) * e4 + (7 / 512) * e6,
    (63 / 1280) * e5,
    (77 / 2048) * e6];
}
// Series for the longitude integral I3 (eqs. 24-25), in eps and the third flattening n.
function a3(eps: number): number {
  const n = N, n2 = n * n;
  return 1
    - (1 / 2 - n / 2) * eps
    - (1 / 4 + n / 8 - (3 / 8) * n2) * eps ** 2
    - (1 / 16 + (3 / 16) * n + n2 / 16) * eps ** 3
    - (3 / 64 + n / 32) * eps ** 4
    - (3 / 128) * eps ** 5;
}
function c3(eps: number): number[] {
  const n = N, n2 = n * n;
  const e = (k: number) => eps ** k;
  return [0,
    (1 / 4 - n / 4) * e(1) + (1 / 8 - n2 / 8) * e(2) + (3 / 64 + (3 / 64) * n - n2 / 64) * e(3) + (5 / 128 + n / 64) * e(4) + (3 / 128) * e(5),
    (1 / 16 - (3 / 32) * n + n2 / 32) * e(2) + (3 / 64 - n / 32 - (3 / 64) * n2) * e(3) + (3 / 128 + n / 128) * e(4) + (5 / 256) * e(5),
    (5 / 192 - (3 / 64) * n + (5 / 192) * n2) * e(3) + (3 / 128 - (5 / 192) * n) * e(4) + (7 / 512) * e(5),
    (7 / 512 - (7 / 256) * n) * e(4) + (7 / 512) * e(5),
    (21 / 2560) * e(5),
    0];
}

/** Distance (divided by b) and reduced length (divided by b) along the arc sig12 of the auxiliary sphere. */
function lengths(eps: number, sig12: number, ssig1: number, csig1: number, dn1: number, ssig2: number, csig2: number, dn2: number): { s12b: number; m12b: number } {
  const A1m1 = a1m1(eps), C1 = c1(eps), A2m1 = a2m1(eps), C2 = c2(eps);
  const A1 = 1 + A1m1, A2 = 1 + A2m1;
  const B1 = sinSeries(ssig2, csig2, C1) - sinSeries(ssig1, csig1, C1);
  const B2 = sinSeries(ssig2, csig2, C2) - sinSeries(ssig1, csig1, C2);
  const J12 = (A1m1 - A2m1) * sig12 + (A1 * B1 - A2 * B2);
  return { s12b: A1 * (sig12 + B1), m12b: dn2 * (csig1 * ssig2) - dn1 * (ssig1 * csig2) - csig1 * csig2 * J12 };
}

interface Arc { v: number; dv: number; salp2: number; calp2: number; sig12: number; ssig1: number; csig1: number; ssig2: number; csig2: number; eps: number }

/**
 * For a trial azimuth alp1 at the first point, how far the longitude reached at the second point's
 * latitude overshoots the wanted lam12 (v), and its derivative with respect to alp1 (dv).
 */
function lambda12(sbet1: number, cbet1: number, dn1: number, sbet2: number, cbet2: number, dn2: number, salp1: number, calp1In: number, slam120: number, clam120: number): Arc {
  let calp1 = calp1In;
  if (sbet1 === 0 && calp1 === 0) calp1 = -TINY;
  const salp0 = salp1 * cbet1;
  const calp0 = Math.hypot(calp1, salp1 * sbet1);
  let ssig1 = sbet1, csig1 = calp1 * cbet1;
  const somg1 = salp0 * sbet1, comg1 = calp1 * cbet1;
  [ssig1, csig1] = norm(ssig1, csig1);
  // Clairaut's relation gives the azimuth at the second point.
  const salp2 = cbet2 !== cbet1 ? salp0 / cbet2 : salp1;
  const calp2 = cbet2 !== cbet1 || Math.abs(sbet2) !== -sbet1
    ? Math.sqrt((calp1 * cbet1) ** 2 + (cbet1 < -sbet1 ? (cbet2 - cbet1) * (cbet1 + cbet2) : (sbet1 - sbet2) * (sbet1 + sbet2))) / cbet2
    : Math.abs(calp1);
  let ssig2 = sbet2, csig2 = calp2 * cbet2;
  const somg2 = salp0 * sbet2, comg2 = calp2 * cbet2;
  [ssig2, csig2] = norm(ssig2, csig2);
  const sig12 = Math.atan2(Math.max(0, csig1 * ssig2 - ssig1 * csig2), csig1 * csig2 + ssig1 * ssig2);
  const somg12 = Math.max(0, comg1 * somg2 - somg1 * comg2), comg12 = comg1 * comg2 + somg1 * somg2;
  // omg12 - lam120, without losing accuracy near 180°.
  const eta = Math.atan2(somg12 * clam120 - comg12 * slam120, comg12 * clam120 + somg12 * slam120);
  const k2 = calp0 * calp0 * EP2;
  const eps = k2 / (2 * (1 + Math.sqrt(1 + k2)) + k2);
  const C3 = c3(eps);
  const B312 = sinSeries(ssig2, csig2, C3) - sinSeries(ssig1, csig1, C3);
  const domg12 = -F * a3(eps) * salp0 * (sig12 + B312);
  const v = eta + domg12;
  let dv: number;
  if (calp2 === 0) dv = (-2 * F1 * dn1) / sbet1;
  else dv = (lengths(eps, sig12, ssig1, csig1, dn1, ssig2, csig2, dn2).m12b * F1) / (calp2 * cbet2);
  return { v, dv, salp2, calp2, sig12, ssig1, csig1, ssig2, csig2, eps };
}

/** Shortest distance in metres between two points on WGS 84, and the azimuths (degrees from north) at each end. */
export function geodesicInverse(p1: { lat: number; lon: number }, p2: { lat: number; lon: number }): { distance: number; initial: number; final: number } {
  // Reduce to lon12 in [0, 180], |lat1| >= |lat2| and lat1 <= 0, and undo that at the end.
  let lon12 = angDiff(p1.lon, p2.lon);
  let lonsign = lon12 >= 0 ? 1 : -1;
  lon12 *= lonsign;
  let lat1 = p1.lat, lat2 = p2.lat;
  // Swapping the points reverses the direction of travel in longitude too.
  const swapp = Math.abs(lat1) < Math.abs(lat2) ? -1 : 1;
  if (swapp < 0) { lonsign = -lonsign; [lat1, lat2] = [lat2, lat1]; }
  const latsign = lat1 < 0 ? 1 : -1;
  lat1 *= latsign;
  lat2 *= latsign;
  const [slam12, clam12] = sincosd(lon12);
  const lam12 = lon12 * RAD;

  let [sbet1, cbet1] = sincosd(lat1);
  sbet1 *= F1;
  [sbet1, cbet1] = norm(sbet1, cbet1);
  cbet1 = Math.max(TINY, cbet1);
  let [sbet2, cbet2] = sincosd(lat2);
  sbet2 *= F1;
  [sbet2, cbet2] = norm(sbet2, cbet2);
  cbet2 = Math.max(TINY, cbet2);
  // Make the two latitudes match exactly when they are equal or opposite.
  if (cbet1 < -sbet1) { if (cbet2 === cbet1) sbet2 = sbet2 < 0 ? sbet1 : -sbet1; }
  else if (Math.abs(sbet2) === -sbet1) cbet2 = cbet1;
  const dn1 = Math.sqrt(1 + EP2 * sbet1 * sbet1), dn2 = Math.sqrt(1 + EP2 * sbet2 * sbet2);

  let salp1 = 0, calp1 = 0, salp2 = 0, calp2 = 0, s12 = NaN;
  let meridian = lat1 === -90 || slam12 === 0;
  if (meridian) {
    // Along a meridian (or through a pole): the azimuths are 0 or 180 and sigma comes straight from the latitudes.
    salp1 = slam12; calp1 = clam12;
    salp2 = 0; calp2 = 1;
    const [ssig1, csig1] = norm(sbet1, calp1 * cbet1);
    const [ssig2, csig2] = norm(sbet2, calp2 * cbet2);
    const sig12 = Math.atan2(Math.max(0, csig1 * ssig2 - ssig1 * csig2), csig1 * csig2 + ssig1 * ssig2);
    const k2 = EP2; // calp0 = 1 on a meridian
    const eps = k2 / (2 * (1 + Math.sqrt(1 + k2)) + k2);
    const { s12b, m12b } = lengths(eps, sig12, ssig1, csig1, dn1, ssig2, csig2, dn2);
    // The meridian is the shortest path unless it passes a conjugate point (m12 < 0).
    if (sig12 < 1 || m12b >= 0) s12 = B * s12b;
    else meridian = false;
  }
  if (!meridian && sbet1 === 0 && lon12 <= 180 * F1) {
    // Both on the equator, and closer along it than over a pole.
    salp1 = salp2 = 1; calp1 = calp2 = 0;
    s12 = A * lam12;
  } else if (!meridian) {
    // A first guess for alp1 from a sphere, then Newton's method kept inside a bracket [a, b].
    const sbet12 = sbet2 * cbet1 - cbet2 * sbet1, cbet12 = cbet2 * cbet1 + sbet2 * sbet1;
    const sbet12a = sbet2 * cbet1 + cbet2 * sbet1;
    let somg12 = slam12, comg12 = clam12;
    if (cbet12 >= 0 && sbet12 < 0.5 && cbet2 * lam12 < 0.5) {
      let sbetm2 = (sbet1 + sbet2) ** 2;
      sbetm2 /= sbetm2 + (cbet1 + cbet2) ** 2;
      const omg12 = lam12 / (F1 * Math.sqrt(1 + EP2 * sbetm2));
      somg12 = Math.sin(omg12); comg12 = Math.cos(omg12);
    }
    salp1 = cbet2 * somg12;
    calp1 = comg12 >= 0 ? sbet12 + (cbet2 * sbet1 * somg12 * somg12) / (1 + comg12) : sbet12a - (cbet2 * sbet1 * somg12 * somg12) / (1 - comg12);
    [salp1, calp1] = norm(salp1, calp1);
    if (!(salp1 > 0)) { salp1 = TINY; calp1 = calp1 < 0 ? -1 : 1; [salp1, calp1] = norm(salp1, calp1); }

    let salp1a = TINY, calp1a = 1, salp1b = TINY, calp1b = -1;
    let arc!: Arc;
    let tripn = false, tripb = false;
    for (let step = 0; step < MAX_STEPS; step++) {
      arc = lambda12(sbet1, cbet1, dn1, sbet2, cbet2, dn2, salp1, calp1, slam12, clam12);
      const { v, dv } = arc;
      if (tripb || !(Math.abs(v) >= (tripn ? 8 : 1) * TOL0) || step === MAX_STEPS - 1) break;
      // v grows with alp1: keep the tightest bracket.
      if (v > 0 && (step > NEWTON_STEPS || calp1 / salp1 > calp1b / salp1b)) { salp1b = salp1; calp1b = calp1; }
      else if (v < 0 && (step > NEWTON_STEPS || calp1 / salp1 < calp1a / salp1a)) { salp1a = salp1; calp1a = calp1; }
      if (step < NEWTON_STEPS && dv > 0) {
        const dalp1 = -v / dv;
        if (Math.abs(dalp1) < Math.PI) {
          const sd = Math.sin(dalp1), cd = Math.cos(dalp1);
          const nsalp1 = salp1 * cd + calp1 * sd;
          if (nsalp1 > 0) {
            calp1 = calp1 * cd - salp1 * sd;
            salp1 = nsalp1;
            [salp1, calp1] = norm(salp1, calp1);
            tripn = Math.abs(v) <= 16 * TOL0;
            continue;
          }
        }
      }
      // Newton left the bracket or stalled: bisect it.
      [salp1, calp1] = norm((salp1a + salp1b) / 2, (calp1a + calp1b) / 2);
      tripn = false;
      tripb = Math.abs(salp1a - salp1) + (calp1a - calp1) < TOLB || Math.abs(salp1 - salp1b) + (calp1 - calp1b) < TOLB;
    }
    const dn1s = Math.sqrt(1 + EP2 * sbet1 * sbet1), dn2s = Math.sqrt(1 + EP2 * sbet2 * sbet2);
    s12 = B * lengths(arc.eps, arc.sig12, arc.ssig1, arc.csig1, dn1s, arc.ssig2, arc.csig2, dn2s).s12b;
    salp2 = arc.salp2; calp2 = arc.calp2;
  }

  if (swapp < 0) { [salp1, salp2] = [salp2, salp1]; [calp1, calp2] = [calp2, calp1]; }
  salp1 *= swapp * lonsign; calp1 *= swapp * latsign;
  salp2 *= swapp * lonsign; calp2 *= swapp * latsign;
  // The same point twice has no direction; call it north.
  if (s12 === 0) return { distance: 0, initial: 0, final: 0 };
  const azimuth = (s: number, c: number) => { const d = Math.atan2(s, c) / RAD; return d < 0 ? d + 360 : d + 0; };
  return { distance: s12, initial: azimuth(salp1, calp1), final: azimuth(salp2, calp2) };
}
