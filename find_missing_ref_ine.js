/**
 * node find_missing_ref_ine.js [--filter=] <csv from IGN> <csv from OSM>
 */

const fs = require("fs");
const fsp = require("fs/promises");
const csv = require("csv-parser");
const GeoJSON = require("geojson");

const [, , ...args] = process.argv;

const argv = (key) => {
  // Return true if the key exists and a value is defined
  if (process.argv.includes(`--${key}`)) return true;

  const value = process.argv.find((element) => element.startsWith(`--${key}=`));

  // Return null if the key does not exist and a value is not defined
  if (!value) return null;

  return value.replace(`--${key}=`, "");
};

const groupBy = (data, key) => {
  return data.reduce((acc, x) => {
    const cat = key instanceof Function ? key(x) : x[key];
    (acc[cat] = acc[cat] || []).push(x);
    return acc;
  }, Object.create(null));
};

const filterFn = argv("filter") || false;
const popDate = process.env.DATE;

// puesto que los argumentos son falsables, en función de cuántos NO sean nulos
// podemos determinar cuántos args necesitamos quitar
const [INE, OSM] = args.slice([!!filterFn].filter(Boolean).length);

const KEEP_HEADERS = new Set([
  "ref:ine",
  "name",
  "population",
  "lon",
  "lat",
  "flag1",
  "flag2",
]);
const NUMERIC_HEADERS = new Set(["lon", "lat", "population"]);
const FLAG_HEADERS = new Set(["flag1", "flag2"]);

// comprueba que, aparte de la entidad singular (acabada en 00), solo existe otro elemento en su grupo
const isUniqueElement = (entityGroup) =>
  Boolean(entityGroup && entityGroup.length === 2);

// comprueba que el código:
// - acabe en 0000 (municipio)
// - acabad, o bien, no acabe en 00 (entidad singular) ni en 99 (diseminado)
const isValidType = ({ "ref:ine": ine, population }, entityGroup) =>
  (ine.endsWith("000000") || (!ine.endsWith("00") && !ine.endsWith("99"))) &&
  (population !== 0 || isUniqueElement(entityGroup));

// comprueba que el diseminado:
// - sea el único elemento del grupo
// - tiene algo de población
// - no existe, como relación, la entidad singular a la que pertenece (acabada en 00, en vez de 99)
const isValidSparse = (
  { "ref:ine": ine, population },
  entityGroup,
  osmRelationSingularRefs,
) =>
  ine.endsWith("99") &&
  isUniqueElement(entityGroup) &&
  population !== 0 &&
  !osmRelationSingularRefs.has(`${ine.slice(0, 9)}00`);

// una entidad se considera faltante si su código INE no existe en OSM, y:
// - O bien, su tipo es: "municipio", "capital" u "otra entidad", tiene población mayor que cero o es el único elemento de su grupo
// - O bien es: "diseminados", y es el único elemento de su grupo
const isMissingItem = (item, group, osmRefs, osmRelationSingularRefs) =>
  !osmRefs.has(item["ref:ine"]) &&
  (isValidType(item, group) ||
    isValidSparse(item, group, osmRelationSingularRefs));

// una entidad se considera sobrante si:
// - su código INE no existe en el fichero del IGN, bien por que haya sido asimilada por otra entidad, haya desaparecido, o simplemente esté mal
// - su tipo es diseminado, y no es el único elemento de su grupo
const isLeftoverItem = (item, ineRefs, entities) => {
  const ine = item["ref:ine"];
  return (
    !ineRefs.has(ine) ||
    (ine.endsWith("99") && !isUniqueElement(entities[ine.slice(0, 9)]))
  );
};

const readIneStream = (filePath, filterValue, dateValue) =>
  new Promise((resolve, reject) => {
    const results = [];
    fs.createReadStream(filePath)
      .on("error", reject)
      .pipe(
        csv({
          separator: ";",
          skipLines: 1,
          headers: [
            "ref:ine",
            "name",
            ,
            ,
            ,
            "population",
            ,
            ,
            "lon",
            "lat",
            ,
            ,
            ,
            "flag1",
            "flag2",
          ],
          // parsear los tipos de datos del archivo
          mapValues: ({ header, value }) => {
            // ignorar los headers (columnas) que no interesan
            if (!KEEP_HEADERS.has(header)) return undefined;
            // aplicar parseo numérico para las columnas de tipo número
            if (NUMERIC_HEADERS.has(header))
              return Number(value.replace(/,/, "."));
            // devolver el dato para cualquier columna que no sea un "flag"
            if (!FLAG_HEADERS.has(header)) return value;
            // aplicar parseo booleano para los "flags"
            if (value === "1") return true;
            if (value === "0") return false;
            // ignorar resto cosas
            return undefined;
          },
        }),
      )
      // - eliminar previamente elementos que estén señalados con VERDADERO (1),
      //   (para más información leer el PDF adjunto al fichero de ENTIDADES)
      // - aplicar el argumento filter, si existe
      .on("data", (data) => {
        const ine = data["ref:ine"];
        if (!ine || data["flag1"] || data["flag2"]) return;
        if (filterValue && !ine.startsWith(filterValue)) return;

        if (dateValue) {
          data["population:date"] = dateValue;
        }

        results.push(data);
      })
      .on("end", () => resolve(results))
      .on("error", reject);
  });

const readOsmStream = (filePath, filterValue) =>
  new Promise((resolve, reject) => {
    const results = [];
    fs.createReadStream(filePath)
      .on("error", reject)
      .pipe(
        csv({
          separator: ";",
          skipLines: 1,
          headers: ["ref:ine", "name", "type", "id", "lat", "lon"],
        }),
      )
      .on("data", (data) => {
        const ine = data["ref:ine"];
        if (!ine) return;
        if (!filterValue || ine.startsWith(filterValue)) {
          results.push(data);
        }
      })
      .on("end", () => resolve(results))
      .on("error", reject);
  });

Promise.all([
  readIneStream(INE, filterFn, popDate),
  readOsmStream(OSM, filterFn),
]).then(async ([fromINE, fromOSM]) => {
  // agrupación por entidad singular (las 9 primeras cifras del código)
  const entities = groupBy(fromINE, ({ "ref:ine": ine }) => ine.slice(0, 9));

  // índices en O(1) para evitar búsquedas repetidas sobre arrays completos
  const ineRefs = new Set();
  for (const { "ref:ine": ine } of fromINE) {
    ineRefs.add(ine);
  }

  const osmRefs = new Set();
  const osmRelationSingularRefs = new Set();
  const seenOSM = new Map();
  const leftoverItems = [];
  const duplicates = [];

  // pasada única sobre fromOSM para índices, sobrantes y duplicados
  for (const x of fromOSM) {
    const ine = x["ref:ine"];
    osmRefs.add(ine);

    if (x.type === "relation" && ine.endsWith("00")) {
      osmRelationSingularRefs.add(ine);
    }

    if (isLeftoverItem(x, ineRefs, entities)) {
      leftoverItems.push(x);
    }

    // duplicados
    const firstMatch = seenOSM.get(ine);
    if (!firstMatch) {
      seenOSM.set(ine, x);
    } else {
      if (firstMatch !== true) {
        duplicates.push(firstMatch);
        seenOSM.set(ine, true);
      }
      duplicates.push(x);
    }
  }

  const missingItems = [];
  for (const group of Object.values(entities)) {
    for (const item of group) {
      if (isMissingItem(item, group, osmRefs, osmRelationSingularRefs)) {
        missingItems.push(item);
      }
    }
  }

  const prefix = filterFn || "ES";

  // crea un GeoJson con los elementos faltantes, sobrantes y duplicados
  await Promise.all([
    fsp.writeFile(
      `${prefix}.geojson`,
      JSON.stringify(
        GeoJSON.parse(missingItems, {
          Point: ["lat", "lon"],
          exclude: ["type", "flag1", "flag2"],
        }),
      ),
    ),
    fsp.writeFile(
      `${prefix}.leftover.geojson`,
      JSON.stringify(GeoJSON.parse(leftoverItems, { Point: ["lat", "lon"] })),
    ),
    fsp.writeFile(
      `${prefix}.duplicates.geojson`,
      JSON.stringify(GeoJSON.parse(duplicates, { Point: ["lat", "lon"] })),
    ),
  ]);
});
