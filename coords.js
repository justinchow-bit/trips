// Coordinate helpers.
// Maps in mainland China (Gaode/AMap, Tencent, Apple Maps in China) use GCJ-02,
// which is offset from GPS/WGS-84 by up to ~500 m. Google-based apps that mix the
// two put pins in the wrong place. Everything in this app is stored in GCJ-02 so it
// lines up with the Gaode map; GPS and OpenStreetMap results are converted on the way in.
(function (global) {
  const PI = Math.PI, A = 6378245.0, EE = 0.00669342162296594323;

  function outOfChina(lat, lng) {
    // Rough box; Hong Kong, Macau and Taiwan are excluded because their maps use WGS-84.
    if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return true;
    if (lat > 22.13 && lat < 22.57 && lng > 113.82 && lng < 114.45) return true; // Hong Kong
    if (lat > 22.09 && lat < 22.22 && lng > 113.52 && lng < 113.6) return true;  // Macau
    if (lat > 21.8 && lat < 25.4 && lng > 119.9 && lng < 122.1) return true;     // Taiwan
    return false;
  }
  function tLat(x, y) {
    let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
    r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
    return r;
  }
  function tLng(x, y) {
    let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
    r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
    return r;
  }
  function delta(lat, lng) {
    let dLat = tLat(lng - 105, lat - 35), dLng = tLng(lng - 105, lat - 35);
    const radLat = lat / 180 * PI;
    let magic = Math.sin(radLat); magic = 1 - EE * magic * magic;
    const sq = Math.sqrt(magic);
    dLat = (dLat * 180) / ((A * (1 - EE)) / (magic * sq) * PI);
    dLng = (dLng * 180) / (A / sq * Math.cos(radLat) * PI);
    return [dLat, dLng];
  }
  function wgsToGcj(lat, lng) {
    if (outOfChina(lat, lng)) return [lat, lng];
    const [a, b] = delta(lat, lng);
    return [lat + a, lng + b];
  }
  function gcjToWgs(lat, lng) {
    if (outOfChina(lat, lng)) return [lat, lng];
    // Iterative inverse, accurate to well under a metre.
    let wLat = lat, wLng = lng;
    for (let i = 0; i < 5; i++) {
      const [gLat, gLng] = wgsToGcj(wLat, wLng);
      wLat += lat - gLat; wLng += lng - gLng;
    }
    return [wLat, wLng];
  }
  global.Coords = { wgsToGcj, gcjToWgs, outOfChina };
})(window);
