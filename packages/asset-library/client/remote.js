import {beltRuleVersion} from "../belts/index.js";
import {pipeRuleVersion} from "../pipes/index.js";
import {vehicleRuleVersion} from "../vehicles/index.js";
import {format, isDeepStrictEqual} from "node:util";
import {profileGap} from "../rails/index.js";
import {plantAnswer, validPlantQuery} from "./plants.js";
import {digest, iconLimit} from "../reader/internal.js";
import {iconQuery, signalQuery} from "../reader/selection.js";
import {uniqueIcons} from "../images/core.js";
import {maxIconSide} from "../images/layers.js";
import {failure, invalid} from "../errors.js";
import {follow} from "./events.js";
import {segment, sha, transport} from "./transport.js";

// The most that the service answers in one request.
const batchSize = 256;

// The service contradicts the pinned selection or the request. This counts as the conflict it can report itself.
/** @type {(message: string, code?: import("../index.js").AssetErrorCode, details?: object) => Error} */
const conflict = (message, code = "INVALID_RESPONSE", details) => failure(code, message, {status: 409, ...details});

// Say why a selection has nothing to read yet.
function unavailable({phase, missing, error}) {
  const wanted = missing?.map(source => source.name ?? "Factorio " + source.game).join(", ");
  const reason = phase === "failed" ? error ?? "The pack couldn't be prepared."
    : phase === "unselected" ? "Nothing is selected under this name."
      : wanted ? "Waiting for " + wanted + "." : "The pack is still being prepared.";
  return conflict("Asset selection unavailable", "SELECTION_UNAVAILABLE", {phase, reason, missing});
}

function isAnswer(row, revision, {kind, type, name, path, state, region, sha256, size = region, sourcePixels}) {
  if (row?.revision !== revision || row.kind !== kind || !Array.isArray(row.gaps)
    || !Array.isArray(row.layers)) return false;
  if (state?.columns1 && (!isDeepStrictEqual(row.state, state) || row.layers.length &&
    (!Number.isInteger(row.bodyDirection) || row.bodyDirection % 2 || row.bodyDirection < 0 || row.bodyDirection > 14))) {
    return false;
  }
  if (kind === "original") return !row.image || row.image.original === path;
  if (kind === "region") {
    if (row.image || row.gaps.length) return !row.image && !row.layers.length;
    const [layer] = row.layers;
    return row.layers.length === 1 && layer?.source?.path === path && layer.source.sha256 === sha256
      && layer.sourcePixels === sourcePixels
      && isDeepStrictEqual(layer.region, region) && layer.image?.width === size.width && layer.image.height === size.height
      && (!layer.image.original || layer.image.original === path && layer.image.sha256 === sha256);
  }
  // A missing prototype has no name to compare. It cannot have artwork either.
  if (row.name === undefined) return !row.image && !row.layers.length && row.gaps.length > 0;
  return row.name === name && (type === undefined || row.type === type);
}

// Several queries can ask for different cells of the same deposit type in one batch.
function naturalAnswer(row, {state}) {
  if (!row.state || typeof row.state !== "object" || Array.isArray(row.state) ||
      row.state.amount !== state?.amount || row.state.graphicsVariation !== state?.graphicsVariation ||
      !Array.isArray(row.gaps) || !Array.isArray(row.layers) || row.layers.length > 1 ||
      row.complete !== (row.gaps.length === 0)) return false;
  if (!row.layers.length) return !row.complete;
  const layer = row.layers[0];
  if (layer?.role !== "body" || !["stages.sheet", "stages.layers[0]"].includes(layer.path) || layer.renderLayer !== "resource" ||
      typeof layer.randomizeVisualPosition !== "boolean" || !row.gaps.every(gap => gap?.part === "effect")) return false;
  return Number.isInteger(row.state.amount) && row.state.amount > 0 && row.state.amount <= 0xffffffff &&
    Number.isInteger(row.state.graphicsVariation) && row.state.graphicsVariation > 0 &&
    validCell(layer);
}

function validCell(layer) {
  const {source, region} = layer ?? {};
  return typeof layer.filename === "string" && layer.filename && layer.filename === source?.path && region &&
    [region.left, region.top, region.width, region.height].every(Number.isSafeInteger) &&
    region.left >= 0 && region.top >= 0 && region.width > 0 && region.height > 0 &&
    region.left + region.width <= source.width && region.top + region.height <= source.height;
}

const treeFields = ["graphicsVariation", "treeStageIndex", "treeColorIndex", "treeGrayStageIndex"];
function treeAnswer(row, {state}) {
  const {layers, gaps, excluded, complete} = row;
  const text = value => typeof value === "string" && value.length > 0;
  if (row.type !== "tree" || !row.state || typeof row.state !== "object" || Array.isArray(row.state) ||
      !Object.keys(row.state).every(key => treeFields.includes(key)) ||
      treeFields.some(key => row.state[key] !== state?.[key]) ||
      !Array.isArray(gaps) || !Array.isArray(excluded) || !Array.isArray(layers) ||
      !gaps.every(g => ["tree", "picture", "trunk", "leaves", "effect"].includes(g?.part) && text(g.field) && text(g.reason)) ||
      !excluded.every(e => text(e?.path) && ["shadow", "normal-map", "reflection", "leafless"].includes(e.reason)) ||
      complete !== (gaps.length === 0)) return false;
  if (!layers.length) return !complete;
  const {graphicsVariation, treeStageIndex: stage, treeColorIndex: color, treeGrayStageIndex: gray} = row.state;
  if (!Number.isSafeInteger(graphicsVariation) || graphicsVariation < 1 || layers.length > 2) return false;
  const index = graphicsVariation - 1;
  if (layers[0]?.part === "picture") {
    if (layers.length !== 1 || layers[0].path !== "pictures[" + index + "]" || excluded.length) return false;
    if (complete && (stage != null && stage !== 1 || color != null && color !== 1 || gray != null && gray !== 0)) return false;
  } else {
    // Missing originals may leave either part available. A complete leafy tree needs both.
    const leafy = [1, 2, 3].includes(stage);
    if (layers.length === 2 && (layers[0]?.part !== "trunk" || layers[1]?.part !== "leaves")) return false;
    if (layers.some(l => (l?.part !== "trunk" && !(leafy && l?.part === "leaves")) ||
      l.path !== "variations[" + index + "]." + l.part)) return false;
    if (complete && (leafy ? layers.length !== 2 : stage !== 4)) return false;
    if (layers.some(l => l.part === "leaves" && l.tint !== null) &&
        (!Number.isSafeInteger(color) || color < 1 || !Number.isSafeInteger(gray) || gray < 0 || gray > 15)) return false;
    const leafless = excluded.some(e => e.reason === "leafless");
    if (leafless && stage !== 4 || complete && stage === 4 && !leafless) return false;
  }
  return layers.every(l => l.role === "body" && l.blend === "normal" && validCell(l) &&
    Number.isFinite(l.scale) && l.scale > 0 && Array.isArray(l.shift) && l.shift.length === 2 && l.shift.every(Number.isFinite) &&
    (l.tint === null ? l.part === "leaves" && gaps.some(g => g.part === "leaves") :
      Array.isArray(l.tint) && l.tint.length === 4 && l.tint.every(c => Number.isFinite(c) && c >= 0 && c <= 1)));
}

// An older service lacks what newer callers ask for. It would ignore a size limit and return the full image.
function requireSupport(supported, feature) {
  if (!supported) throw failure("INCOMPATIBLE_SERVICE", "Upgrade the Asset Library service. It does not support " + feature);
}

const requireIconLimits = supported => requireSupport(supported, "icon size limits");

const menuName = value => typeof value === "string" && value.length > 0 && value.length <= 512;

function validMenu({groups, unplaced}, categories) {
  const tabs = new Set(), rows = new Set(), members = new Set();
  function unique(set, id) {
    if (set.has(id)) return false;
    set.add(id);
    return true;
  }
  const member = row => categories.has(row?.category) && menuName(row.type) && menuName(row.name)
    && unique(members, JSON.stringify([row.category, row.type, row.name]));
  const subgroup = row => menuName(row?.id) && unique(rows, row.id) && Array.isArray(row.members)
    && row.members.every(member);
  const group = tab => menuName(tab?.id) && unique(tabs, tab.id) && typeof tab.localeKey === "string"
    && tab.localeKey.length > 0 && (tab.icon === undefined || tab.icon?.type === "item-group" && tab.icon.name === tab.id)
    && Array.isArray(tab.subgroups) && tab.subgroups.every(subgroup);
  return Array.isArray(groups) && groups.every(group) && Array.isArray(unplaced)
    && unplaced.every(row => member(row) && menuName(row.reason));
}

function pinned(io, info, current, report, options) {
  const {name, revision, generation, packId} = info, capped = options?.capped;
  if (!sha(revision)) throw unavailable(info);
  if (capped) requireIconLimits(info.iconLimits === true);
  const base = "revisions/" + revision, selection = {revision, generation, opened: io.next()};

  async function batch(queries, categories = []) {
    if (!Array.isArray(queries)) throw invalid("Expected an asset batch");
    const output = [];
    for (let i = 0; i < queries.length; i += batchSize) {
      const slice = queries.slice(i, i + batchSize);
      const rows = await io.request(base + "/batch", "POST", slice);
      if (!Array.isArray(rows) || rows.length !== slice.length
        || !rows.every((row, index) => isAnswer(row, revision, slice[index]))) throw conflict("Unexpected asset response");
      for (const [index, row] of rows.entries()) {
        const query = slice[index];
        if (query.native) requireSupport(row.native === true && !row.capped, "native icon layout");
        if (query.capped) {
          // Most types share their category's name. The limit for any other type depends on the caller.
          const category = categories[i + index] ?? query.category ?? query.type;
          const limit = iconLimit(row.type, category) ?? Infinity;
          requireIconLimits(row.capped === true
            && (!row.image || row.image.width === row.image.height && row.image.width <= limit));
        }
        output.push({...row, image: io.image(selection, row.image, row.kind === "original" ? "original" : "enhanced"),
          layers: row.layers.map(layer => ({...layer, image: io.image(selection, layer.image,
            row.kind === "region" && layer.image.original ? "original" : "enhanced")}))});
      }
    }
    return output;
  }

  async function railProfile() {
    const profile = await io.request(base + "/rail-profile", "POST");
    // A revision identifies the retained mod trees. The selection additionally
    // knows the ZIP pins that supplied those trees, which may be repacked.
    const pinned = info.definitionIdentity;
    const mods = pinned?.mods?.map(({name, version}) => ({name, version}));
    if (profileGap(profile) || profile.revision !== revision ||
      !isDeepStrictEqual(profile.definitionIdentity, {...pinned, mods}) ||
      (profile.rows.length && !sha(profile.captureDigest))) throw conflict("Unexpected rail profile");
    return {...profile, definitionIdentity: structuredClone(pinned)};
  }

  // Ask for something that an older service doesn't have.
  const ask = (kind, ...request) => io.request(base + "/" + kind, ...request).catch(error => {
    // An unknown revision is a 404 too, but only an older service doesn't know the address.
    requireSupport(!(error.status === 404 && error.message === "Unknown service request"), kind);
    throw error;
  });
  // The library shares the download when several layers use one sheet.
  const withImages = layers => layers.map(({source: {path, ...source}, ...layer}) => ({...layer, source: {path, ...source},
    image: io.image(selection, {...source, original: path}, "original")}));

  async function table(kind, ruleVersion, attach) {
    const {rows, gaps, ...answer} = await ask(kind);
    if (answer.ruleVersion !== ruleVersion) throw failure("INCOMPATIBLE_SERVICE", "The Asset Library service has other rules for " + kind
      + " than this package. Use the same version of both");
    if (answer.revision !== revision) throw conflict("Unexpected " + kind + " answer");
    return {rows: rows.map(attach), gaps};
  }
  const getBelts = () => table("belts", beltRuleVersion, belt => ({...belt, layers: withImages(belt.layers)}));
  const getPipes = () => table("pipes", pipeRuleVersion, pipe => ({...pipe, pictures: Object.fromEntries(
    Object.entries(pipe.pictures).map(([name, layers]) => [name, withImages(layers)]))}));
  // Each file under its name, as the layers of `vehiclePicture` have it.
  const getVehicles = () => table("vehicles", vehicleRuleVersion, vehicle => ({...vehicle,
    files: Object.fromEntries(withImages(vehicle.files.map(source => ({source}))).map(file => [file.source.path, file]))}));

  async function pictures(kind, queries, matches, search = "", attach = row => ({...row, layers: withImages(row.layers)})) {
    if (!Array.isArray(queries)) throw invalid("Expected a list of " + kind);
    const output = [];
    for (let i = 0; i < queries.length; i += batchSize) {
      const slice = queries.slice(i, i + batchSize), answer = await ask(kind + search, "POST", slice);
      if (answer?.revision !== revision || !Array.isArray(answer.rows) || answer.rows.length !== slice.length ||
          !answer.rows.every((row, i) => row?.type === slice[i].type && row.name === slice[i].name && matches(row, slice[i]))) {
        throw conflict("Unexpected " + kind + " answer");
      }
      output.push(...answer.rows.map(attach));
    }
    return output;
  }
  const getMachines = queries => pictures("machines", queries, () => true);
  async function getPlantPictures(queries) {
    if (!Array.isArray(queries) || !queries.every(validPlantQuery)) throw invalid("Invalid plant query");
    const originals = new Map();
    return pictures("plants", queries, (row, query) => plantAnswer(row, query, originals), "", row => ({...row, revision}));
  }
  async function getTreePictures(queries) {
    if (Array.isArray(queries) && queries.some(q => treeFields.some(key =>
      q?.state?.[key] != null && !Number.isFinite(q.state[key])))) throw invalid("Invalid tree state");
    return pictures("trees", queries, treeAnswer);
  }
  async function getNaturalPictures(queries) {
    // JSON would turn a non-finite observation into a missing observation.
    if (Array.isArray(queries) && queries.some(q => [q?.state?.amount, q?.state?.graphicsVariation]
      .some(value => value != null && !Number.isFinite(value)))) throw invalid("Invalid resource state");
    // Older clients validate the entire batch against the original stages.sheet path.
    return pictures("natural", queries, naturalAnswer, "?wells=true");
  }

  async function getIconMenu(categories) {
    if (!Array.isArray(categories) || categories.length > batchSize || !categories.every(menuName)) {
      throw invalid("Expected a list of icon categories");
    }
    let answer;
    try { answer = await ask("icon-menu" + (capped ? "?capped=true" : ""), "POST", categories); }
    catch (error) {
      // This capability is optional. An earlier service can still serve its ordinary inventory.
      if (error.code === "INCOMPATIBLE_SERVICE") return undefined;
      throw error;
    }
    if (answer?.revision !== revision || !validMenu(answer, new Set(categories))) {
      throw conflict("Unexpected icon menu");
    }
    return {groups: answer.groups, unplaced: answer.unplaced};
  }

  async function getIcons(queries) {
    if (!Array.isArray(queries)) throw invalid("Expected a list of icon queries");
    const rows = await batch(queries.map(query => ({...iconQuery(query), kind: "icon", capped})));
    return rows.map(row => row.image);
  }

  async function getIcon(query) {
    return (await getIcons([query]))[0];
  }

  async function getNativeIcon(query) {
    const {type, category, name} = iconQuery(query);
    const [row] = await batch([{kind: "icon", type, category, name, native: true, digest: true}]);
    const {image, nativeSize, digest} = row;
    if (!image || row.gaps.length) return undefined;
    const first = row.layers[0];
    if (!sha(digest) || !Number.isSafeInteger(nativeSize) || nativeSize < 1 || first?.role !== "icon-0"
      || first.region?.width !== nativeSize || first.region.height !== nativeSize || first.side !== nativeSize
      || image.width !== image.height || image.width !== row.size || image.width < nativeSize || image.width > maxIconSide) {
      throw failure("INVALID_RESPONSE", "Invalid native icon");
    }
    return Object.freeze({...image, digest});
  }

  async function listIcons(category) {
    const rows = await io.request(base + "/icons/" + segment(category) + (capped ? "?capped=true" : ""));
    return rows.map(row => ({...row, source: "enhanced"}));
  }

  // Legacy inventory explicitly asks for visible digests. Ordinary discovery
  // uses listIcons and never triggers preparation of the whole category.
  async function getInventory(categories) {
    const entries = [], incomplete = [];
    for (const category of new Set(categories)) {
      for (const row of uniqueIcons(await listIcons(category))) {
        (row.gaps.length ? incomplete : entries).push(row);
      }
    }
    const results = await batch(entries.map(({type, name}) => ({kind: "icon", type, name, digest: true, capped})),
      entries.map(entry => entry.category));
    const inventory = [], unidentified = [];
    for (const [index, {digest, gaps}] of results.entries()) {
      const {type, name, category, source} = entries[index];
      if (sha(digest)) inventory.push({type, name, category, source, digest});
      else unidentified.push({type, name, category, gaps});
    }
    reportOmitted(incomplete, "with missing layers");
    // Without a digest nobody can approve the icon.
    reportOmitted(unidentified, "without a visual digest");
    return inventory;
  }

  // An omitted icon would otherwise look as if the mod pack had lost the item.
  function reportOmitted(rows, problem) {
    if (!rows.length) return;
    const icons = rows.map(({type, name, category, gaps}) => ({type, name, category, gaps}));
    const names = icons.slice(0, 5).map(icon => icon.type + "/" + icon.name).join(", ");
    report(revision, failure("INCOMPLETE_INVENTORY", "Inventory omits " + icons.length +
      (icons.length === 1 ? " icon " : " icons ") + problem + ": " + names, {icons}));
  }

  async function isCurrent() {
    const pointer = await current();
    return pointer.name === name && pointer.generation === generation && pointer.revision === revision;
  }
  return Object.freeze({
    name, revision, identity: generation, packId, definitionIdentity: info.definitionIdentity,
    batch: queries => batch(queries), railProfile, getBelts, getPipes, getVehicles, getMachines, getNaturalPictures, getTreePictures, getPlantPictures,
    getIcon, getIcons, getNativeIcon, listIcons, getInventory, getIconMenu, isCurrent,
    async assertCurrent() { if (!await isCurrent()) throw failure("STALE", "Stale asset snapshot"); },
    async getSignalIcon(signal) { return getIcon(signalQuery(signal)); },
    async getLayers(query) { return (await batch([{...query, kind: "sprite"}]))[0]; },
    async getOriginal(path) { return (await batch([{kind: "original", path}]))[0].image; },
  });
}

// Call a function of the program. Whatever it throws must not end the process or stop the checks.
async function attempt(call, failed) {
  try { await call(); } catch (error) { failed(error); }
}

// Read the status of a selection whenever it could have changed, once for all its listeners. An unchanged revision can
// also lose or regain a required file.
function monitor(status, pollMs, health, report) {
  const listeners = new Set();
  let last, busy = false, again = false, timer;
  // A busy listener gets the latest state when it is done. It never delays the others or the next check.
  async function deliver(item, value) {
    item.next = value;
    if (item.busy) return;
    item.busy = true;
    while (item.next && listeners.has(item)) {
      const next = structuredClone(item.next);
      item.next = undefined;
      await attempt(() => item.listener(next), error => { if (listeners.has(item)) report(error); });
    }
    item.busy = false;
  }
  async function check() {
    // The answer that is on its way can be older than this change.
    again = true;
    if (busy) return;
    busy = true;
    while (again && listeners.size) {
      again = false;
      clearTimeout(timer);
      try {
        const value = await status();
        if (listeners.size) announce(value);
      } catch (error) {
        if (!listeners.size) break;
        health.failed(error);
        // Wait before another attempt. No event says that a failed answer would work now.
        timer = setTimeout(check, pollMs);
        timer.unref();
      }
    }
    busy = false;
  }
  function announce(value) {
    health.answered();
    const key = JSON.stringify([value.generation, value.revision, value.phase, value.requirementsKey,
      value.missing, value.gaps, value.error]);
    const changed = last !== undefined && last !== key;
    last = key;
    if (changed) for (const item of [...listeners]) void deliver(item, value);
  }
  return {listeners, check, close() { clearTimeout(timer); listeners.clear(); }};
}

/** @type {Set<import("../index.js").AssetErrorCode>} */
const outage = new Set(["UNREACHABLE", "TIMEOUT", "SERVICE_UNAVAILABLE"]);

// Every subscribed selection notices the same outage by itself. Announce it once, and once when all answer again.
function failures(report, onRestored) {
  // Nobody checks a selection after its last listener left. What it reported stays open until the next answer.
  const failing = new Map(), left = new Set();
  return name => ({
    failed(error) {
      const kind = outage.has(error.code) ? "outage" : error.code;
      const known = left.delete(kind) || [...failing.values()].includes(kind);
      failing.set(name, kind);
      if (!known) report(error);
    },
    answered() {
      const open = failing.delete(name) || left.size > 0;
      left.clear();
      if (open && !failing.size) onRestored();
    },
    // Says whether another selection has to answer now, because only an answer ends the failure.
    forget() {
      if (failing.has(name)) left.add(failing.get(name));
      failing.delete(name);
      return left.size > 0;
    },
  });
}

// A direct service session has no controller dependencies. A pinned read
// remains valid across selection changes. Freshness is an explicit round trip.
/**
 * @param {import("./remote.js").ServiceOptions} options
 * @returns {import("./remote.js").AssetService}
 */
export function connectService(options) {
  const {pollMs = 5000, onError = () => {}, onRestored = () => {}} = options;
  if (!Number.isSafeInteger(pollMs) || pollMs <= 0) {
    throw failure("INVALID_ARGUMENT", "Invalid poll interval. pollMs needs a whole number above 0.");
  };
  const io = transport(options), events = follow(io, pollMs);
  const report = error => void attempt(() => onError(error),
    failure => process.emitWarning(format("Asset Library: onError failed. %s", failure)));
  const subscriptions = new Map(), healthOf = failures(report, () => void attempt(onRestored, report));
  const selection = name => "selections/" + segment(name);
  const application = name => "applications/" + segment(name);
  const pointer = name => describe(selection(name));
  const reported = new Set();

  async function describe(path) {
    const answer = await io.request(path);
    if (!answer || typeof answer !== "object") throw conflict("Unexpected selection answer");
    return answer;
  }

  // The same icons of a revision stay broken. Say it once, not at every refresh.
  function reportOnce(revision, error) {
    const key = digest(JSON.stringify([revision, error.message, error.icons]));
    if (reported.has(key)) return;
    reported.add(key);
    report(error);
  }

  function forPack(name) {
    io.check();
    const status = () => describe(selection(name) + "/status");
    const snapshot = async options => pinned(io, await pointer(name), () => pointer(name), reportOnce, options);
    const read = method => async query => (await snapshot())[method](query);
    function onChange(listener) {
      io.check();
      const health = healthOf(name);
      const existing = subscriptions.get(name), group = existing ?? monitor(status, pollMs, health, report);
      const item = {listener};
      group.listeners.add(item);
      if (!existing) {
        subscriptions.set(name, group);
        void group.check();
        group.leave = events.add(({parts, selections}) => {
          if (parts.includes("selections") && (selections?.includes(name) ?? true)) void group.check();
        });
      }
      return () => {
        if (!group.listeners.delete(item) || group.listeners.size) return;
        group.leave();
        group.close();
        subscriptions.delete(name);
        if (health.forget()) for (const other of subscriptions.values()) void other.check();
      };
    }
    return Object.freeze({status, snapshot, onChange,
      getIcon: read("getIcon"), getSignalIcon: read("getSignalIcon"), getLayers: read("getLayers"),
      getOriginal: read("getOriginal"), batch: read("batch"), listIcons: read("listIcons"),
      getInventory: read("getInventory")});
  }

  return Object.freeze({
    forPack, principal: () => forPack("default"), pointer,
    onChange(listener) {
      io.check();
      return events.add(change => void attempt(() => listener(structuredClone(change)), report));
    },
    // A revision never changes, so it stays readable after its selection moved on.
    // It has no selection, so there is nothing to compare for freshness or a rail profile.
    openRevision(revision, options) {
      if (!sha(revision)) throw conflict("Asset selection unavailable", "INVALID_ARGUMENT");
      const {batch, getIcon, getIcons, getSignalIcon, listIcons, getInventory, getIconMenu, getLayers, getOriginal} =
        pinned(io, {revision, generation: revision, iconLimits: true}, undefined, reportOnce, options);
      return Object.freeze({revision, batch, getIcon, getIcons, getSignalIcon, listIcons, getInventory, getIconMenu, getLayers, getOriginal});
    },
    list: () => io.request("selections"),
    dashboard: () => io.request("dashboard"),
    downloadClient: ({version, edition, username, token}) =>
      io.request("clients", "POST", {version, edition, username, token}),
    checkAccount: ({version, edition, username, token}) =>
      io.request("account", "POST", {version, edition, username, token}),
    listSources: () => io.request("sources"),
    async listArtwork(id, {search = "", offset = 0, limit = 100} = {}) {
      if (!sha(id)) throw failure("INVALID_ARGUMENT", "Invalid source identity");
      const query = new URLSearchParams({search, offset: String(offset), limit: String(limit)});
      const page = await io.request("sources/" + id + "/artwork?" + query);
      if (page.id !== id || page.offset !== offset || !Array.isArray(page.files) || page.files.length > limit) {
        throw failure("INVALID_RESPONSE", "Unexpected artwork page");
      }
      return page;
    },
    getSourceOriginal: io.getSourceOriginal,
    declare: (name, value) => value === null ? io.request(application(name), "DELETE") :
      io.request(application(name), "PUT", value),
    inspect: spec => io.request("inspect", "POST", spec),
    select: (name, spec, options) =>
      io.request(selection(name), "POST", {spec, packId: options?.packId, expected: options?.expected}),
    retry: (name, generation) => io.request(selection(name) + "/retry", "POST", {generation}),
    remove: (name, expected) => io.request(selection(name) +
      (expected === undefined ? "" : "?" + new URLSearchParams({expected})), "DELETE"),
    upload: ({name, version, sha1}, stream) => io.request("archives/" + segment(sha1) + "?" +
      new URLSearchParams({name, version}), "PUT", stream, true),
    stats: () => ({...io.stats}),
    async close() {
      events.close();
      for (const group of subscriptions.values()) group.close();
      subscriptions.clear();
      io.close();
    },
  });
}
