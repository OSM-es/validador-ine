const map = L.map("map", {
  center: [40.463667, -3.74922],
  zoom: 6,
});

const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

const ign = L.tileLayer.wms("https://www.ign.es/wms-inspire/mapa-raster", {
  layers: "mtn_rasterizado",
  format: "image/png",
  transparent: true,
  attribution:
    'Mapa ráster <a href="https://www.ign.es">Instituto Geográfico Nacional</a>',
});

const layerControl = L.control
  .layers({
    IGN: ign,
    OpenStreetMap: osm,
  })
  .addTo(map);

const addLinkControl = (position, href, content, extraClass = "") => {
  const control = L.control({ position });
  control.onAdd = () => {
    const div = L.DomUtil.create("div", "leaflet-control-zoom leaflet-bar");
    div.innerHTML = `<a class="leaflet-control-zoom-in ${extraClass}" href="${href}" target="_blank" rel="noopener noreferrer">${content}</a>`;
    return div;
  };
  control.addTo(map);
};

addLinkControl(
  "topleft",
  "https://community.openstreetmap.org/t/proyecto-colaborativo-referencias-ine/7405",
  "i",
);
addLinkControl(
  "topleft",
  "https://github.com/OSM-es/validador-ine",
  '<svg viewBox="0 0 16 16"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"></path></svg>',
  "leaflet-github",
);

// https://github.com/openstreetmap/iD/blob/develop/API.md#id-standalone
const getUrlId = ({ lat, lng, type = "editor", id = "id" }) => {
  const qs = new URLSearchParams({
    map: [19, lat, lng].join("/"),
    source: "https://osm-es.github.io/validador-ine/",
  });
  return `https://www.openstreetmap.org/edit?${type}=${id}#${qs.toString()}`;
};

// https://josm.openstreetmap.de/wiki/Help/RemoteControlCommands
const getUrlJOSM = ({ buffer, type, id }) => {
  const qs = new URLSearchParams({
    left: buffer.getWest(),
    bottom: buffer.getSouth(),
    right: buffer.getEast(),
    top: buffer.getNorth(),
    changeset_source: "https://osm-es.github.io/validador-ine/",
    ...(!!type && !!id && { select: `${type}${id}` }),
  });
  return `http://127.0.0.1:8111/load_and_zoom?${qs.toString()}`;
};

const getUrlShare = ({ lat, lng }) => `geo:${lat},${lng}?z=15`;

// Fecha fija intencional: corresponde a un día en que todos los datos estaban correctos
const getOverpass = ({ ine }) =>
  `https://overpass-turbo.eu/?Q=%5Bdate%3A%222026-05-01T00%3A00%3A00Z%22%5D%3Bnwr%5B%22ref%3Aine%22%3D%22${ine}%22%5D%3Bout%20geom%3B&R`;

const getUrlMarkup = ({ editorId, editorJosm, overpass, share }) => {
  const idLink = `<a href="${editorId}" target="_blank" rel="noopener">iD</a>`;
  const josmLink = `<a href="${editorJosm}" target="remote">JOSM</a>`;
  const overpassLink = overpass
    ? `<a href="${overpass}" target="_blank" title="Útil para recuperar un nodo que ha sido eliminado. Te lleva a un momento en el que existía previamente.">Overpass</a>`
    : "";
  const shareLink = `<a href="${share}" target="_blank">Otro</a>`;
  return `<div>${idLink}${josmLink}${overpassLink}${shareLink}</div>`;
};

const buildPopupContent = (
  layer,
  feature,
  renderBody,
  includeOverpass = false,
) => {
  const { lat, lng } = layer.getLatLng();
  const buffer = layer.getLatLng().toBounds(1000);
  const { id, type, "ref:ine": ine } = feature.properties;
  const links = getUrlMarkup({
    editorId: getUrlId({ lat, lng }),
    editorJosm: getUrlJOSM({ buffer, type, id }),
    overpass: includeOverpass ? getOverpass({ ine }) : "",
    share: getUrlShare({ lat, lng }),
  });
  return `${renderBody(feature.properties)}${links}`;
};

const bindLazyPopup = (layer, feature, renderBody, includeOverpass = false) => {
  layer.on("click", () => {
    if (!layer.getPopup()) {
      layer
        .bindPopup(
          buildPopupContent(layer, feature, renderBody, includeOverpass),
        )
        .openPopup();
    }
  });
};

const createClusterLayer = (geojson, renderBody, includeOverpass = false) => {
  const group = L.markerClusterGroup();
  group.addLayer(
    L.geoJson(geojson, {
      onEachFeature: (feature, layer) => {
        bindLazyPopup(layer, feature, renderBody, includeOverpass);
      },
    }),
  );
  return group;
};

const fetchJson = (path) =>
  fetch(path, { cache: "no-cache" }).then((response) => response.json());

Promise.all([
  fetchJson("./ES.geojson"),
  fetchJson("./ES.leftover.geojson"),
  fetchJson("./ES.duplicates.geojson"),
]).then(([missingData, leftoverData, duplicatesData]) => {
  const missing = createClusterLayer(
    missingData,
    ({ name, ...props }) => {
      const { "ref:ine": _ine, ...rest } = props;
      const rows = Object.entries(rest)
        .sort()
        .map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`)
        .join("");
      return `<table><caption>${name}</caption>${rows}</table>`;
    },
    true,
  );

  const leftover = createClusterLayer(
    leftoverData,
    ({ "ref:ine": ine }) =>
      `<p>La referencia <code>${ine}</code> está mal escrita, o bien ha dejado de existir al asimilarse en otra entidad, o pertenece a un diseminado cuando ya existe una referencia para su núcleo.<br><br>Puedes comprobarlo <a href="https://www.ine.es/nomen2/index.do" target="_blank" rel="noopener">aquí</a>. Usa los siguientes enlaces para eliminarla:</p>`,
  );

  const duplicates = createClusterLayer(
    duplicatesData,
    ({ name, "ref:ine": ine }) =>
      `<p>La referencia <code>${ine}</code> (${name}) está duplicada y debería representar exclusivamente a un único elemento.<br><br>Bórrala de uno de ellos usando los siguientes enlaces:</p>`,
  );

  layerControl.addOverlay(missing, "Faltantes");
  layerControl.addOverlay(leftover, "Sobrantes");
  layerControl.addOverlay(duplicates, "Duplicados");

  map.addLayer(missing);

  const bounds = missing.getBounds();
  if (bounds.isValid()) {
    map.fitBounds(bounds);
  }

  const remaining = L.control({ position: "bottomleft" });
  remaining.onAdd = () => {
    const div = L.DomUtil.create("div", "leaflet-remaining-items");
    const [a, b, c] = [
      missing.getLayers().length,
      leftover.getLayers().length,
      duplicates.getLayers().length,
    ];
    div.innerHTML =
      a + b + c > 0
        ? `<span>Total faltantes: <em>${a}</em></span>&nbsp;<span>Total sobrantes: <em>${b}</em></span>&nbsp;<span>Total duplicados: <em>${c}</em></span>`
        : "<span>✅ Todas las referencias están en correspondencia con el INE para el año actual</span>";
    return div;
  };
  remaining.addTo(map);
});
