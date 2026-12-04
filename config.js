// Mapbox public token (pk.*). Create one at account.mapbox.com and restrict it to the hosting URL.
export const MAPBOX_TOKEN = "pk.eyJ1IjoiY25lZWt5MSIsImEiOiJjbXVyamNweHIwOHA5MnpwcGlwemcwcmF1In0.X_AlQ66e9n-BYRLb1CgbLg";

export const STYLES = {
  light: "mapbox://styles/mapbox/light-v11",
  satellite: "mapbox://styles/mapbox/satellite-streets-v12",
};

export const DATA = {
  segments: "data/segments.geojson",
  collisions: "data/collisions.geojson",
  wards: "data/wards.geojson",
  points: "data/count_points.geojson",
  summary: "data/summary.json",
};

export const CENTER = [-97.43, 35.225];
export const ZOOM = 11.6;

// Validated palettes (dataviz validator, light surface). Sequential: one hue, light -> dark.
export const RAMP = ["#808a9c", "#536898", "#304581", "#aa4148", "#901c28"];
export const BLUE_RAMP = ["#86b6ef", "#5598e7", "#2a78d6", "#1c5cab", "#0d366b"];
export const WARD_COLORS = { 1: "#31558c", 2: "#a42430", 3: "#247445", 4: "#a96916", 5: "#8745a2", 6: "#087789", 7: "#bc5426", 8: "#526071" };
export const MUTED = "#898781";

// Class breaks per metric (values below the first break get RAMP[0], and so on)
export const BREAKS = {
  combined: [10, 25, 50, 100],
  v_c: [0.5, 0.7, 0.9, 1.0],
  collisions: [10, 25, 50, 100],
};
export const METRIC_LABEL = { combined: "Combined score", v_c: "Volume / capacity", collisions: "Collisions" };

export const RANK_COLORS = { top: "#931c2b", next: "#273e81", other: "#818a9c", selected: "#f1b400" };
