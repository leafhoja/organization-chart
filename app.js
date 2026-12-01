"use strict";
const GRID_SIZE = 24;
const BRANCH_SNAP = 10;
const BRANCH_CLEARANCE = 8;
const BOX_WIDTH = 144;
const BOX_HEIGHT = 53;
const LABEL_LINE_HEIGHT = 18;
const MIN_BLOCK_WIDTH = 48;
const MIN_BLOCK_HEIGHT = 34;
const MAX_BLOCK_SIZE = 4096;
const BLOCK_RESIZE_STEP = GRID_SIZE / 2;
const BLOCK_RESIZE_SNAP_DISTANCE = 4;
const blockResizeGrips = {nw:"左上", n:"上", ne:"右上", e:"右", se:"右下", s:"下", sw:"左下", w:"左"};
const COLUMN_GAP = 48;
const LEVEL_GAP = 63;
const PADDING = GRID_SIZE;
const PLACEMENT_SNAP_DISTANCE = 7;
const FRAME_VERTICAL_SNAP_DISTANCE = 5;
const SNAP_FULL_SPEED = 0.15;
const SNAP_RELEASE_SPEED = 0.75;
const MIN_FRAME_SIZE = 12;
const FRAME_BLOCK_MARGIN = 16;
const FRAME_LABEL_LIMIT = 60;
const DEFAULT_FRAME_LABEL_SIZE = 13;
const MIN_FRAME_LABEL_SIZE = 8;
const MAX_FRAME_LABEL_SIZE = 72;
const FRAME_LABEL_INSET = 14;
const DEFAULT_BLOCK_COLOR = "#ffffff";
const STORE_KEY = "soshikizu-editor.v1";
const ports = {top:"上", right:"右", bottom:"下", left:"左"};
const segments = {stem:"親側の線", bar:"中央の線", tail:"子側の線"};
const defaultConnection = {childPort:"top", parentPort:"bottom"};
const hints = {
  select:"箱の中をドラッグで移動。箱を選ぶとサイズ変更の四角が出ます。新しい線は「接続」（C）。",
  connect:"下位の箱の青い丸から上位の箱の青い丸へドラッグ。丸を順にクリックしてもつなげられます。",
  branch:"線をクリックして、分岐ブロックを追加できます。",
  frame:"囲みたい範囲の一隅から、反対側の隅までドラッグします。"
};

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  "header", "editor", "viewport", "world", "diagram", "frames", "frame-grips", "wires", "boxes", "empty", "cut-wire", "wire-grips",
  "tree", "count", "properties", "inspector-title", "inspector-type", "hint",
  "project-title", "save-status", "file-menu", "publish", "viewer", "view-title", "view-help",
  "view-chart", "role-detail", "role-detail-title", "role-detail-body",
  "zoom-value", "toast", "help", "confirm", "confirm-title", "confirm-body", "import", "node-menu"
].map(id => [id, byId(id)]));
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
}[c]));
const icon = name => '<svg class="ico" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const snap = value => Math.round(value / GRID_SIZE) * GRID_SIZE;

function starterGraph() {
  return {
    title:"無題の組織図",
    nodes:[
      {id:"representative", label:"代表", detail:"", parent:null, branch:null},
      {id:"department-a", label:"部門A", detail:"", parent:"representative", branch:null},
      {id:"department-b", label:"部門B", detail:"", parent:"representative", branch:null}
    ],
    frames:[]
  };
}

function sample() {
  return {
    title:"サンプル組織図",
    nodes:[
      {id:"shareholders", label:"株主総会", detail:"株主が集まり、取締役の選任などを決議します。", parent:null, branch:null},
      {id:"president", label:"社長", detail:"会社の経営方針を示し、各部門の業務を統括します。", parent:"shareholders", branch:null},
      {id:"board", label:"取締役会", detail:"経営上の重要事項を決定し、業務執行を監督します。", parent:null, branch:{edge:"president", side:"right", port:"left", segment:"stem", at:0.92}},
      {id:"sales", label:"営業部", detail:"国内外の顧客への提案と販売を担当します。", parent:"president", branch:null},
      {id:"development", label:"開発部", detail:"製品の開発と技術企画を担当します。", parent:"president", branch:null},
      {id:"domestic", label:"国内営業課", detail:"", parent:"sales", branch:null},
      {id:"overseas", label:"海外営業課", detail:"", parent:"sales", branch:null},
      {id:"products", label:"製品開発課", detail:"", parent:"development", branch:null},
      {id:"technology", label:"技術企画課", detail:"", parent:"development", branch:null}
    ],
    frames:[]
  };
}

function indexNodes(graph) {
  return new Map(graph.nodes.map(node => [node.id, node]));
}

function dependsOn(nodes, startingAt, sought) {
  for (let id = startingAt; id;) {
    if (id === sought) return true;
    const node = nodes.get(id);
    id = node?.parent || node?.branch?.edge;
  }
  return false;
}

function cleanFrameLabel(value) {
  return typeof value === "string" ? value.replace(/[\r\n]+/g, " ").trim().slice(0, FRAME_LABEL_LIMIT) : "";
}

function cleanFrameLabelSize(value) {
  return Number.isFinite(value) ? clamp(Math.round(value), MIN_FRAME_LABEL_SIZE, MAX_FRAME_LABEL_SIZE) : DEFAULT_FRAME_LABEL_SIZE;
}

function cleanBlockColor(value) {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) return undefined;
  const color = value.toLowerCase();
  return color === DEFAULT_BLOCK_COLOR ? undefined : color;
}

function cleanBlockPosition(position, snapToGrid = false) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.y)
    ? point(snapToGrid ? snap(position.x) : Math.round(position.x), snapToGrid ? snap(position.y) : Math.round(position.y)) : null;
}

function cleanBlockSize(size) {
  if (!Number.isFinite(size?.width) || !Number.isFinite(size?.height)) return undefined;
  return {
    width:clamp(Math.round(size.width), MIN_BLOCK_WIDTH, MAX_BLOCK_SIZE),
    height:clamp(Math.round(size.height), MIN_BLOCK_HEIGHT, MAX_BLOCK_SIZE)
  };
}

function normalize(raw) {
  if (!raw || typeof raw.title !== "string" || !Array.isArray(raw.nodes)) throw new Error("Invalid chart");
  const nodes = raw.nodes.map(node => {
    if (!node || typeof node.id !== "string" || !/^[\w-]+$/.test(node.id) || typeof node.label !== "string") throw new Error("Invalid block");
    const parent = typeof node.parent === "string" ? node.parent : null;
    const branch = node.branch;
    const rootPosition = !parent && !branch && cleanBlockPosition(node.rootPosition, true);
    const connection = node.connection ? {
      childPort:Object.hasOwn(ports, node.connection.childPort) ? node.connection.childPort : defaultConnection.childPort,
      parentPort:Object.hasOwn(ports, node.connection.parentPort) ? node.connection.parentPort : defaultConnection.parentPort
    } : null;
    const backgroundColor = cleanBlockColor(node.backgroundColor);
    const size = cleanBlockSize(node.size);
    return {
      id:node.id, label:node.label.trim().slice(0, 100) || "ブロック",
      ...(typeof node.bold === "boolean" ? {bold:node.bold} : {}),
      ...(node.verticalLabel === true ? {verticalLabel:true} : {}),
      ...(backgroundColor ? {backgroundColor} : {}),
      ...(size ? {size} : {}),
      detail:typeof node.detail === "string" ? node.detail : "",
      parent,
      position:cleanBlockPosition(node.position),
      ...(rootPosition ? {rootPosition} : {}),
      connection,
      branch:branch ? {
        edge:branch.edge,
        side:branch.side === "left" ? "left" : "right",
        port:Object.hasOwn(ports, branch.port) ? branch.port : "left",
        segment:Object.hasOwn(segments, branch.segment) ? branch.segment : "stem",
        at:Number.isFinite(branch.at) ? clamp(branch.at, 0, 1) : 0.85
      } : null
    };
  });
  const index = indexNodes({nodes});
  if (index.size !== nodes.length) throw new Error("Duplicate block ID");
  for (const {id, parent, branch} of nodes) {
    if (parent && (!index.has(parent) || branch)) throw new Error("Invalid parent");
    if (branch && !index.get(branch.edge)?.parent) throw new Error("Invalid branch");
    const visited = new Set([id]);
    for (let upstream = parent || branch?.edge; upstream;) {
      if (visited.has(upstream)) throw new Error("Circular connection");
      visited.add(upstream);
      const node = index.get(upstream);
      upstream = node?.parent || node?.branch?.edge;
    }
  }
  const frames = raw.frames === undefined ? [] : raw.frames;
  if (!Array.isArray(frames)) throw new Error("Invalid frames");
  const frameIds = new Set();
  const normalizedFrames = frames.map(frame => {
    if (!frame || typeof frame.id !== "string" || !/^[\w-]+$/.test(frame.id) || frameIds.has(frame.id)) {
      throw new Error("Invalid frame ID");
    }
    const {id, x, y, width, height} = frame;
    if (![x, y, width, height, x + width, y + height].every(Number.isFinite) ||
        width < MIN_FRAME_SIZE || height < MIN_FRAME_SIZE) throw new Error("Invalid frame bounds");
    frameIds.add(id);
    const label = cleanFrameLabel(frame.label);
    const labelSize = cleanFrameLabelSize(frame.labelSize);
    return {id, x, y, width, height, ...(label ? {label} : {}),
      ...(labelSize !== DEFAULT_FRAME_LABEL_SIZE ? {labelSize} : {})};
  });
  return {title:raw.title.trim().slice(0, 100) || "組織図", nodes, frames:normalizedFrames};
}

function loadGraph() {
  try {
    const stored = localStorage.getItem(STORE_KEY);
    if (stored) return normalize(JSON.parse(stored));
  } catch {
    // The editor remains usable if local storage is unavailable.
  }
  return starterGraph();
}

const measure = document.createElement("canvas").getContext("2d");
const chartFontFamily = '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans JP", Meiryo, sans-serif';
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ja", {granularity:"grapheme"}) : null;
const eastAsianLabelCharacter = /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Hangul}]/u;

function labelWeight(node) {
  return node.bold ? 700 : 400;
}

function blockTextColor(backgroundColor) {
  const [red, green, blue] = [1, 3, 5].map(offset => {
    const value = parseInt(backgroundColor.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  const contrastWithBlack = (luminance + 0.05) / 0.05;
  const contrastWithWhite = 1.05 / (luminance + 0.05);
  return contrastWithBlack >= contrastWithWhite ? "#000000" : "#ffffff";
}

function wrapLabel(node, inlineSize) {
  measure.font = labelWeight(node) + " 14px " + chartFontFamily;
  const lines = [];
  for (const paragraph of node.label.split(/\r?\n/)) {
    let line = "";
    let advance = 0;
    const characters = graphemes ? Array.from(graphemes.segment(paragraph), item => item.segment) : Array.from(paragraph);
    for (const character of characters) {
      // Upright Latin glyphs use the font's vertical metrics, even when their horizontal widths are narrow.
      const characterAdvance = node.verticalLabel
        ? Math.max(eastAsianLabelCharacter.test(character) ? 14 : LABEL_LINE_HEIGHT, measure.measureText(character).width)
        : 0;
      const lineAdvance = node.verticalLabel ? advance + characterAdvance : measure.measureText(line + character).width;
      if (line && lineAdvance > inlineSize - 22) {
        lines.push(line);
        line = "";
        advance = 0;
      }
      line += character;
      advance += characterAdvance;
    }
    lines.push(line);
  }
  return lines;
}

function labelCrossSize(lines) {
  return lines.length * LABEL_LINE_HEIGHT + 16;
}

function blockLabelLayout(node, size) {
  if (node.verticalLabel) {
    const height = size?.height ?? BOX_WIDTH;
    const lines = wrapLabel(node, height);
    return {width:Math.max(size?.width ?? BOX_HEIGHT, labelCrossSize(lines)), height, lines};
  }
  const width = size?.width ?? BOX_WIDTH;
  const lines = wrapLabel(node, width);
  return {width, height:Math.max(size?.height ?? BOX_HEIGHT, labelCrossSize(lines)), lines};
}

function verticalLabelSVG(node, columns, centerX, centerY, fill) {
  const text = columns.map((column, i) =>
    '<tspan x="' + (centerX + ((columns.length - 1) / 2 - i) * LABEL_LINE_HEIGHT) + '" y="' + centerY + '">' +
    escapeHTML(column) + '</tspan>'
  ).join("");
  return '<text fill="' + fill + '" text-anchor="middle" dominant-baseline="central" font-weight="' +
    labelWeight(node) + '" style="writing-mode:vertical-rl;text-orientation:upright;white-space:pre">' + text + '</text>';
}

function editorBlockLabel(node, box, lines) {
  if (!node.verticalLabel) return escapeHTML(lines.join("\n"));
  return '<svg class="node-vertical-label" aria-hidden="true">' +
    verticalLabelSVG(node, lines, box.width / 2, box.height / 2, "currentColor") + '</svg>';
}

function point(x, y) { return {x, y}; }

function portAt(box, side) {
  const {x, y, width, height} = box;
  if (side === "top") return point(x + width / 2, y);
  if (side === "bottom") return point(x + width / 2, y + height);
  if (side === "left") return point(x, y + height / 2);
  return point(x + width, y + height / 2);
}

function autoEdge(parent, child, busY) {
  const start = portAt(parent, "bottom");
  const end = portAt(child, "top");
  return makeEdge(child.id, [start, point(start.x, busY), point(end.x, busY), end]);
}

function makeEdge(id, points) {
  return {id, points, zones:{
    stem:points.slice(0, 2), bar:points.slice(1, -1), tail:points.slice(-2)
  }};
}

function distance(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function pathLength(points) {
  return points.slice(1).reduce((length, p, i) => length + distance(points[i], p), 0);
}

function branchZone(edge, segment) {
  return pathLength(edge.zones[segment]) ? edge.zones[segment] : edge.zones.stem;
}

function branchPoint(edge, segment, ratio) {
  const points = branchZone(edge, segment);
  let remaining = pathLength(points) * ratio;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = distance(a, b);
    if (length && remaining <= length) {
      return point(a.x + (b.x - a.x) * remaining / length, a.y + (b.y - a.y) * remaining / length);
    }
    remaining -= length;
  }
  return points.at(-1);
}

function rectsOverlap(a, b, margin) {
  return a.x < b.x + b.width + margin && a.x + a.width + margin > b.x &&
    a.y < b.y + b.height + margin && a.y + a.height + margin > b.y;
}

function clearBoxPosition(box, obstacles) {
  if (!obstacles.some(other => rectsOverlap(box, other, 6))) return;
  const candidates = obstacles.flatMap(other => [
    point(snap(other.x - box.width - GRID_SIZE), box.y),
    point(snap(other.x + other.width + GRID_SIZE), box.y),
    point(box.x, Math.floor((other.y - box.height - GRID_SIZE) / GRID_SIZE) * GRID_SIZE),
    point(box.x, Math.ceil((other.y + other.height + GRID_SIZE) / GRID_SIZE) * GRID_SIZE)
  ]).sort((a, b) => distance(box, a) - distance(box, b));
  const position = candidates.find(site => obstacles.every(other => !rectsOverlap({...box, ...site}, other, 6)));
  if (position) Object.assign(box, position);
}

function segmentClear(a, b, obstacles) {
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  return obstacles.every(obstacle =>
    maxX <= obstacle.x - 1 || minX >= obstacle.x + obstacle.width + 1 ||
    maxY <= obstacle.y - 1 || minY >= obstacle.y + obstacle.height + 1
  );
}

const outward = {top:point(0, -1), right:point(1, 0), bottom:point(0, 1), left:point(-1, 0)};

function portLead(end, side, obstacles) {
  const vector = outward[side];
  for (const gap of [14, 6, 2, 1]) {
    const lead = point(end.x + vector.x * gap, end.y + vector.y * gap);
    if (segmentClear(end, lead, obstacles)) return lead;
  }
  return point(end.x + vector.x, end.y + vector.y);
}

function compactPath(points) {
  const path = [];
  for (const p of points) {
    const b = path.at(-1), a = path.at(-2);
    if (b && !distance(b, p)) continue;
    if (a && (a.x === b.x && b.x === p.x || a.y === b.y && b.y === p.y) &&
        distance(a, b) + distance(b, p) === distance(a, p)) path.pop();
    path.push(p);
  }
  return path;
}

function clearPath(points, obstacles) {
  return points.slice(1).every((p, i) => segmentClear(points[i], p, obstacles));
}

function doublesBack(a, b, c) {
  return a && c && (a.x === b.x && b.x === c.x && (b.y - a.y) * (c.y - b.y) < 0 ||
    a.y === b.y && b.y === c.y && (b.x - a.x) * (c.x - b.x) < 0);
}

function searchRoute(start, end, xs, ys, obstacles, before, after) {
  const startX = xs.indexOf(start.x), startY = ys.indexOf(start.y);
  const targetX = xs.indexOf(end.x), targetY = ys.indexOf(end.y);
  const queue = [{x:startX, y:startY, previous:null}];
  const seen = new Set([startX + ":" + startY]);
  for (let i = 0; i < queue.length; i++) {
    const step = queue[i];
    if (step.x === targetX && step.y === targetY) {
      const path = [];
      for (let item = step; item; item = item.previous) path.push(point(xs[item.x], ys[item.y]));
      return path.reverse();
    }
    for (const delta of Object.values(outward)) {
      const x = step.x + delta.x, y = step.y + delta.y;
      const key = x + ":" + y;
      if (xs[x] === undefined || ys[y] === undefined || seen.has(key)) continue;
      const from = point(xs[step.x], ys[step.y]);
      const to = point(xs[x], ys[y]);
      if (!step.previous && doublesBack(before, from, to)) continue;
      if (x === targetX && y === targetY && doublesBack(from, to, after)) continue;
      if (!segmentClear(from, to, obstacles)) continue;
      seen.add(key);
      queue.push({x, y, previous:step});
    }
  }
  return null;
}

function routeBetween(start, end, obstacles, {prefix = [], suffix = [], horizontal = false} = {}) {
  const xs = [...new Set([start.x, end.x, (start.x + end.x) / 2,
    ...obstacles.flatMap(box => [box.x - 12, box.x + box.width + 12])])].sort((a, b) => a - b);
  const ys = [...new Set([start.y, end.y, (start.y + end.y) / 2,
    ...obstacles.flatMap(box => [box.y - 12, box.y + box.height + 12])])].sort((a, b) => a - b);
  const candidates = [
    ...xs.map(x => compactPath([start, point(x, start.y), point(x, end.y), end])),
    ...ys.map(y => compactPath([start, point(start.x, y), point(end.x, y), end]))
  ];
  let best, bestScore = Infinity;
  for (const candidate of candidates) {
    const full = [...prefix, ...candidate, ...suffix];
    // A port lead must never make the wire double back on itself.
    const simplified = compactPath(full);
    if (simplified.some((p, i) => i >= 2 && doublesBack(simplified[i - 2], simplified[i - 1], p))) continue;
    const verticalStart = horizontal && candidate.length > 1 && candidate[1].x === start.x;
    const score = pathLength(full) + simplified.length * 12 + (verticalStart ? 90 : 0);
    if (score >= bestScore || !clearPath(candidate, obstacles)) continue;
    best = full;
    bestScore = score;
  }
  if (best) return best;
  const fineX = [...new Set([...xs, ...obstacles.flatMap(box => [box.x - 1, box.x + box.width + 1])])].sort((a, b) => a - b);
  const fineY = [...new Set([...ys, ...obstacles.flatMap(box => [box.y - 1, box.y + box.height + 1])])].sort((a, b) => a - b);
  const detour = searchRoute(start, end, fineX, fineY, obstacles, prefix.at(-1), suffix[0]);
  return detour ? [...prefix, ...compactPath(detour), ...suffix] : [...prefix, start, point(end.x, start.y), end, ...suffix];
}

function routeBranch(start, box, config, obstacles) {
  const end = portAt(box, config.port);
  const lead = portLead(end, config.port, obstacles.filter(other => other !== box));
  return compactPath(routeBetween(start, lead, obstacles, {suffix:[end], horizontal:true}));
}

function branchBarriers(siblings, clearance) {
  const pad = clearance - 1;
  return siblings.flatMap(({points}) => points.slice(1).map((end, i) => {
    const start = points[i];
    return {
      x:Math.min(start.x, end.x) - pad, y:Math.min(start.y, end.y) - pad,
      width:Math.abs(end.x - start.x) + 2 * pad, height:Math.abs(end.y - start.y) + 2 * pad
    };
  }));
}

function branchGeometry(edge, box, config, obstacles, siblings) {
  const requested = branchPoint(edge, config.segment, config.at);
  const end = portAt(box, config.port);
  const direction = outward[config.port];
  const otherBoxes = obstacles.filter(other => other !== box);
  const visibleEdge = compactPath(edge.points);
  const verticalRun = visibleEdge.slice(1).findIndex((b, i) => {
    const a = visibleEdge[i];
    return a.x === requested.x && b.x === requested.x &&
      requested.y >= Math.min(a.y, b.y) && requested.y <= Math.max(a.y, b.y);
  });
  const canShiftTo = y => y === requested.y || verticalRun !== -1 &&
    y >= Math.min(visibleEdge[verticalRun].y, visibleEdge[verticalRun + 1].y) &&
    y <= Math.max(visibleEdge[verticalRun].y, visibleEdge[verticalRun + 1].y);
  const nearbyBars = direction.y && verticalRun !== -1 ? [
    [visibleEdge[verticalRun], visibleEdge[verticalRun - 1]],
    [visibleEdge[verticalRun + 1], visibleEdge[verticalRun + 2]]
  ].filter(([bend, next]) => next?.y === bend.y &&
    Math.abs(bend.y - requested.y) <= BRANCH_SNAP &&
    (next.x - bend.x) * (end.x - bend.x) > 0
  ).sort(([a], [b]) => Math.abs(a.y - requested.y) - Math.abs(b.y - requested.y)) : [];

  function directPath(start, barriers) {
    const corner = point(end.x, start.y);
    const facesPort = direction.y ? direction.y * (start.y - end.y) >= 1 :
      start.y === end.y && direction.x * (start.x - end.x) > 0;
    if (!facesPort) return null;
    if (direction.x) return segmentClear(start, end, [...otherBoxes, ...barriers]) ? [start, end] : null;
    if (!segmentClear(start, corner, [...obstacles, ...barriers]) ||
        !segmentClear(corner, end, [...otherBoxes, ...barriers])) return null;
    return compactPath([start, corner, end]);
  }

  if (direction.y) {
    for (const sibling of siblings) {
      const start = sibling.points[0];
      const siblingEnd = sibling.points.at(-1);
      if (!sibling.bus || sibling.port !== config.port || start.x !== requested.x ||
          Math.abs(start.y - requested.y) > BRANCH_SNAP || !canShiftTo(start.y) ||
          Math.abs(siblingEnd.y - end.y) > GRID_SIZE ||
          (siblingEnd.x - start.x) * (end.x - start.x) <= 0) continue;
      const barriers = branchBarriers(siblings.filter(other => other.bus !== sibling.bus), BRANCH_CLEARANCE);
      const points = directPath(start, barriers);
      if (points) return {points, bus:sibling.bus};
    }
  }

  const preferredY = end.y + direction.y * 4;
  const aligned = Math.abs(preferredY - requested.y) <= BRANCH_SNAP && canShiftTo(preferredY) ? preferredY : requested.y;
  const clearances = siblings.length ? [BRANCH_CLEARANCE, 2, 0] : [0];
  for (const clearance of clearances) {
    const barriers = clearance ? branchBarriers(siblings, clearance) : [];
    // Reuse an adjoining horizontal run when the branch heads back along it.
    for (const [bend] of nearbyBars) {
      const points = directPath(bend, barriers);
      if (points) return {points, bus:box.id};
    }
    const blocked = [...obstacles, ...barriers];
    const otherObstacles = [...otherBoxes, ...barriers];
    const boundaryYs = barriers.filter(barrier =>
      requested.x > barrier.x - 1 && requested.x < barrier.x + barrier.width + 1
    ).flatMap(barrier => [barrier.y - 1, barrier.y + barrier.height + 1]);
    const levels = [...new Set([requested.y, aligned, ...boundaryYs])].filter(y =>
      Math.abs(y - requested.y) <= GRID_SIZE && canShiftTo(y)
    );
    let best;
    let bestScore = Infinity;
    for (const y of levels) {
      const start = point(requested.x, y);
      if (!segmentClear(start, start, blocked)) continue;
      const direct = directPath(start, barriers);
      const points = direct || routeBranch(start, box, config, blocked);
      if (points.length < 2 || !clearPath(points.slice(0, -1), blocked) ||
          !segmentClear(points.at(-2), end, otherObstacles)) continue;
      const score = pathLength(points) + points.length * 12 + Math.abs(y - requested.y) * 2;
      if (score < bestScore) {
        bestScore = score;
        best = {points, bus:direct && direction.y && points.length === 3 ? box.id : null};
      }
    }
    if (best) return best;
  }
  return {points:routeBranch(requested, box, config, obstacles), bus:null};
}

function routedBranches(nodes, edges, boxes) {
  const obstacles = Array.from(boxes.values());
  const byEdge = new Map();
  for (const node of nodes) {
    if (!node.branch) continue;
    const siblings = byEdge.get(node.branch.edge) || [];
    siblings.push(node);
    byEdge.set(node.branch.edge, siblings);
  }
  const lines = new Map();
  for (const [edgeId, siblings] of byEdge) {
    const edge = edges.get(edgeId);
    // Route approaches to the top or bottom first, then fit side approaches around them.
    siblings.sort((a, b) => Math.abs(outward[b.branch.port].y) - Math.abs(outward[a.branch.port].y));
    const routed = [];
    for (const {id, branch} of siblings) {
      const geometry = branchGeometry(edge, boxes.get(id), branch, obstacles, routed);
      const line = {id, port:branch.port, start:geometry.points[0], ...geometry};
      routed.push(line);
      lines.set(id, line);
    }
  }
  return nodes.filter(node => node.branch).map(node => lines.get(node.id));
}

function routedEdge(parent, child, busY, connection, obstacles) {
  const {parentPort, childPort} = connection || defaultConnection;
  const otherBoxes = obstacles.filter(box => box !== parent && box !== child);
  const standard = autoEdge(parent, child, busY);
  if (parentPort === "bottom" && childPort === "top" &&
      busY > standard.points[0].y && busY < standard.points.at(-1).y &&
      clearPath(standard.points, otherBoxes)) return standard;
  const start = portAt(parent, parentPort), end = portAt(child, childPort);
  const exit = portLead(start, parentPort, obstacles.filter(box => box !== parent));
  const entry = portLead(end, childPort, obstacles.filter(box => box !== child));
  return makeEdge(child.id, routeBetween(exit, entry, obstacles, {prefix:[start], suffix:[end]}));
}

function sharedBusY(parent, children) {
  const bottom = parent.y + parent.height;
  const below = children.map(child => child.y).filter(y => y > bottom);
  return (bottom + Math.min(...below, Infinity)) / 2;
}

function placeBlocks(graph) {
  const children = new Map(graph.nodes.map(node => [node.id, []]));
  const roots = graph.nodes.filter(node => !node.parent && !node.branch);
  for (const node of graph.nodes) if (node.parent) children.get(node.parent).push(node);
  const blocks = new Map(graph.nodes.map(node => [node.id, blockLabelLayout(node, node.size)]));
  const labels = new Map(Array.from(blocks, ([id, block]) => [id, block.lines]));
  const step = Math.ceil((Math.max(BOX_HEIGHT, ...Array.from(blocks.values(), block => block.height)) + LEVEL_GAP) / GRID_SIZE) * GRID_SIZE;
  const widths = new Map();
  const boxes = new Map();
  const edges = new Map();

  function getWidth(node) {
    if (!widths.has(node.id)) {
      const kids = children.get(node.id);
      const sum = kids.reduce((width, child) => width + getWidth(child), Math.max(0, kids.length - 1) * COLUMN_GAP);
      widths.set(node.id, Math.max(blocks.get(node.id).width, sum));
    }
    return widths.get(node.id);
  }

  function place(node, left, top, depth, result) {
    const kids = children.get(node.id);
    const childBoxes = [];
    let offset = left;
    for (const child of kids) {
      childBoxes.push(place(child, offset, top + step, depth + 1, result));
      offset += getWidth(child) + COLUMN_GAP;
    }
    const center = childBoxes.length
      ? (portAt(childBoxes[0], "top").x + portAt(childBoxes.at(-1), "top").x) / 2
      : left + getWidth(node) / 2;
    const {width, height} = blocks.get(node.id);
    const box = {id:node.id, x:snap(center - width / 2), y:top, width, height, depth};
    result.set(node.id, box);
    return box;
  }

  function addEdges(result) {
    for (const [id, box] of result) {
      const kids = children.get(id);
      if (!kids.length) continue;
      const busY = (box.y + box.height + result.get(kids[0].id).y) / 2;
      for (const {id:child} of kids) edges.set(child, autoEdge(box, result.get(child), busY));
    }
  }

  let offset = 0;
  for (const root of roots) {
    if (root.rootPosition) {
      const group = new Map();
      const box = place(root, 0, root.rootPosition.y, 0, group);
      const dx = root.rootPosition.x - box.x;
      for (const member of group.values()) {
        member.x += dx;
        boxes.set(member.id, member);
      }
      continue;
    }
    place(root, offset, 0, 0, boxes);
    offset += getWidth(root) + COLUMN_GAP * 2;
  }
  addEdges(boxes);

  let waiting = graph.nodes.filter(node => node.branch);
  while (waiting.length) {
    const ready = waiting.filter(node => edges.has(node.branch.edge));
    if (!ready.length) break;
    for (const node of ready) {
      const config = node.branch;
      const anchor = edges.get(config.edge);
      const start = branchPoint(anchor, config.segment, config.at);
      const target = boxes.get(config.edge);
      const local = new Map();
      const root = place(node, 0, 0, target.depth, local);
      const direction = config.side === "left" ? -1 : 1;
      const obstacles = Array.from(boxes.values());
      let dx = snap(start.x + direction * 216 - portAt(root, "top").x);
      const nominalY = snap(start.y - root.height / 2);
      let dy = nominalY;
      const fits = () => Array.from(local.values()).every(box =>
        obstacles.every(other => !rectsOverlap({...box, x:box.x + dx, y:box.y + dy}, other, 20))
      );
      for (let stagger = 1; !fits() && stagger <= 4; stagger++) {
        dy = nominalY + Math.ceil(stagger / 2) * snap(root.height + GRID_SIZE) * (stagger % 2 ? 1 : -1);
      }
      if (!fits()) {
        const extent = direction === 1 ? Math.max(...obstacles.map(box => box.x + box.width)) :
          Math.min(...obstacles.map(box => box.x));
        dx = snap(direction === 1 ? extent + 2 * GRID_SIZE : extent - 2 * GRID_SIZE - getWidth(node));
        dy = nominalY;
      }
      for (const box of local.values()) {
        box.x += dx;
        box.y += dy;
        boxes.set(box.id, box);
      }
      addEdges(local);
    }
    const completed = new Set(ready.map(node => node.id));
    waiting = waiting.filter(node => !completed.has(node.id));
  }

  const pinned = graph.nodes.filter(node => node.position || node.rootPosition);
  const occupied = [];
  for (const node of pinned) {
    const box = Object.assign(boxes.get(node.id), node.position);
    clearBoxPosition(box, occupied);
    occupied.push(box);
  }
  const fixed = new Set(pinned.map(node => node.id));
  if (fixed.size) {
    const automatic = Array.from(boxes.values()).filter(box => !fixed.has(box.id));
    for (const box of automatic) {
      if (!occupied.some(other => rectsOverlap(box, other, 6))) continue;
      clearBoxPosition(box, [...occupied, ...automatic.filter(other => other !== box)]);
    }
  }
  return {boxes, children, roots, labels};
}

function layout(graph, frame = null) {
  const {boxes, children, roots, labels} = placeBlocks(graph);
  const obstacles = Array.from(boxes.values());
  const edges = new Map();
  for (const [id, kids] of children) {
    if (!kids.length) continue;
    const parent = boxes.get(id);
    const busY = sharedBusY(parent, kids.map(child => boxes.get(child.id)));
    for (const child of kids) {
      edges.set(child.id, routedEdge(parent, boxes.get(child.id), busY, child.connection, obstacles));
    }
  }
  const branches = routedBranches(graph.nodes, edges, boxes);
  const points = [
    ...Array.from(boxes.values(), box => [point(box.x, box.y), point(box.x + box.width, box.y + box.height)]).flat(),
    ...Array.from(edges.values()).flatMap(edge => edge.points),
    ...branches.flatMap(branch => branch.points),
    ...(graph.frames ?? []).flatMap(frame => {
      const {x, y, width, height} = frame;
      const corners = [point(x, y), point(x + width, y + height)];
      const label = frameLabelPosition(frame, boxes);
      if (label) corners.push(point(label.x, label.y - label.size), point(label.x + label.width, label.y));
      return corners;
    })
  ];
  const x = frame?.x ?? PADDING - Math.floor(Math.min(0, ...points.map(p => p.x)) / GRID_SIZE) * GRID_SIZE;
  const y = frame?.y ?? PADDING - Math.floor(Math.min(0, ...points.map(p => p.y)) / GRID_SIZE) * GRID_SIZE;
  for (const box of boxes.values()) { box.x += x; box.y += y; }
  const translate = points => points.map(p => point(p.x + x, p.y + y));
  for (const [id, edge] of edges) edges.set(id, makeEdge(id, translate(edge.points)));
  for (const line of branches) {
    line.points = translate(line.points);
    line.start = line.points[0];
  }
  return {
    boxes, edges, branches, children, roots, labels, origin:point(x, y),
    width:Math.ceil(Math.max(BOX_WIDTH, ...points.map(p => p.x)) + x + PADDING),
    height:Math.ceil(Math.max(BOX_HEIGHT, ...points.map(p => p.y)) + y + PADDING)
  };
}

function pathD(points) {
  return points.map(({x, y}, i) => (i ? "L" : "M") + x + " " + y).join(" ");
}

function wireStrokes(lines) {
  const horizontal = new Map(), vertical = new Map();
  return lines.map(({points}) => {
    const paths = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!distance(a, b)) continue;
      const across = a.y === b.y;
      const [from, to] = across ? [a.x, b.x] : [a.y, b.y];
      const row = across ? a.y : a.x;
      const index = across ? horizontal : vertical;
      if (!index.has(row)) index.set(row, []);
      const drawn = index.get(row);
      const min = Math.min(from, to), max = Math.max(from, to);
      const spans = [];
      let start = min;
      let first = drawn.findIndex(([, end]) => end >= min);
      if (first === -1) first = drawn.length;
      let last = first;
      // Keep sorted, merged intervals for the portions already painted on this axis.
      while (last < drawn.length && drawn[last][0] <= max) {
        const [coveredStart, coveredEnd] = drawn[last++];
        if (start < coveredStart) spans.push([start, coveredStart]);
        start = Math.max(start, coveredEnd);
      }
      if (start < max) spans.push([start, max]);
      const combinedStart = Math.min(min, drawn[first]?.[0] ?? min);
      drawn.splice(first, last - first, [combinedStart, Math.max(start, max)]);
      if (from > to) spans.reverse();
      for (const [low, high] of spans) {
        const [begin, end] = from < to ? [low, high] : [high, low];
        const p = across ? point(begin, row) : point(row, begin);
        const q = across ? point(end, row) : point(row, end);
        const path = paths.at(-1);
        if (!path || distance(path.at(-1), p)) paths.push([p, q]);
        else path.push(q);
      }
    }
    return paths.map(pathD).join(" ");
  });
}

function branchJunctions(branches) {
  return [...new Map(branches.map(({start}) => [start.x + ":" + start.y, start])).values()];
}
let graph = loadGraph();
let selected = graph.nodes.find(node => node.id === "board")?.id ?? graph.nodes[0]?.id ?? null;
let drawing;
let nodes;
let mode = "select";
let pending = null;
let pendingPort = null;
let chosenWire = null;
let wireEdit = null;
let selectedFrame = null;
let drag = null;
let suppressDragClick = false;
let zoom = 1;
let autoFit = true;
let undo = [];
let redo = [];
let mergeControl = null;
let saveError = false;
let toastTimer;

function notify(message) {
  clearTimeout(toastTimer);
  ui.toast.textContent = message;
  ui.toast.hidden = false;
  toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 2800);
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(graph));
    saveError = false;
  } catch {
    saveError = true;
  }
  ui["save-status"].querySelector("span").textContent = saveError ? "自動保存できません" : "自動保存済み";
  ui["save-status"].title = saveError ? "ファイルメニューから編集用データを保存できます" : "このブラウザに保存しています";
}

function commit(next, {select = selected, frame = selectedFrame, keepFields = false, merge = null} = {}) {
  if (drag?.resize) stopDrag({pointerId:drag.id}, true);
  if (JSON.stringify(next) !== JSON.stringify(graph)) {
    if (!merge || mergeControl !== merge) {
      undo.push({graph, selected, selectedFrame});
      if (undo.length > 80) undo.shift();
    }
    mergeControl = merge;
    redo = [];
    graph = next;
    save();
  }
  selected = select;
  selectedFrame = frame;
  render({keepFields});
}

function undoRedo(back) {
  if (drag?.frameDrag || drag?.resize) stopDrag({pointerId:drag.id}, true);
  const from = back ? undo : redo;
  const to = back ? redo : undo;
  if (!from.length) return;
  to.push({graph, selected, selectedFrame});
  ({graph, selected, selectedFrame} = from.pop());
  mergeControl = null;
  pending = null;
  pendingPort = null;
  chosenWire = null;
  wireEdit = null;
  save();
  render();
}

function updateNode(id, fields, options) {
  commit({...graph, nodes:graph.nodes.map(node => node.id === id ? {...node, ...fields} : node)}, options);
}

function getNewId(prefix) {
  return prefix + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
}

function getNewNode(label, parent = null, branch = null) {
  return {id:getNewId("b-"), label, detail:"", parent, branch};
}

function clearInactiveEdges(nextNodes) {
  const byId = new Map(nextNodes.map(node => [node.id, node]));
  return nextNodes.map(node => node.branch && !byId.get(node.branch.edge)?.parent ? {...node, branch:null} : node);
}

function addBlock(parent = null, branch = null) {
  const label = branch ? "新しい分岐" : graph.nodes.length ? (parent ? "下位ブロック" : "新しいブロック") : "最上位ブロック";
  const node = getNewNode(label, parent, branch);
  if (!parent && !branch && drawing.boxes.size) {
    const boxes = Array.from(drawing.boxes.values());
    const left = Math.min(...boxes.map(box => box.x));
    const right = Math.max(...boxes.map(box => box.x + box.width));
    const bottom = Math.max(...boxes.map(box => box.y + box.height));
    node.rootPosition = point(
      snap((left + right - BOX_WIDTH) / 2 - drawing.origin.x),
      Math.ceil((bottom + LEVEL_GAP - drawing.origin.y) / GRID_SIZE) * GRID_SIZE
    );
  }
  const next = {...graph, nodes:[...graph.nodes, node]};
  pending = null;
  setMode("select", false);
  commit(node.rootPosition ? keepBlockPositions(next) : next, {select:node.id});
  reveal(node.id);
  focusName();
}

function connectionProblem(source, parent, branch, replace = false) {
  const anchor = parent || branch?.edge;
  if (anchor && dependsOn(nodes, anchor, source)) {
    return source === anchor ? "同じブロックにはつなげられません。" : "この接続では上下関係が循環します。";
  }
  if (branch && !nodes.get(branch.edge)?.parent) return "分岐元には階層をつなぐ線を選んでください。";
  const node = nodes.get(source);
  if (!replace && anchor && node?.parent && node.parent !== parent) {
    return "上位ブロックは1つです。付け替えるには既存の線の端を動かしてください。";
  }
  if (!replace && anchor && node?.branch && node.branch.edge !== branch?.edge) {
    return "すでに分岐でつながっています。付け替えるには既存の線の端を動かしてください。";
  }
  return "";
}

function keepBlockPositions(next, resized) {
  const retained = new Set();
  for (;;) {
    const {boxes} = placeBlocks(next);
    const previousCount = retained.size;
    const nextNodes = next.nodes.map(node => {
      if (retained.has(node.id)) return node;
      const before = drawing.boxes.get(node.id);
      if (!before) return node;
      const after = boxes.get(node.id);
      const position = node.id === resized?.id ? point(resized.x, resized.y) :
        point(before.x - drawing.origin.x, before.y - drawing.origin.y);
      if (position.x === after.x && position.y === after.y) return node;
      retained.add(node.id);
      return {...node, position};
    });
    if (retained.size === previousCount) return next;
    // Keeping one box in place can change how automatic boxes avoid overlaps.
    next = {...next, nodes:nextNodes};
  }
}

function connectBlock(source, parent, branch = null, connection = null, {replace = false} = {}) {
  const problem = connectionProblem(source, parent, branch, replace);
  if (problem) {
    notify(problem);
    return false;
  }
  const existing = nodes.get(source);
  const previous = existing.connection || defaultConnection;
  const nextPorts = connection || defaultConnection;
  const samePorts = parent && parent === existing.parent &&
    previous.childPort === nextPorts.childPort && previous.parentPort === nextPorts.parentPort;
  const sameBranch = branch && existing.branch && Object.keys(branch).every(key => branch[key] === existing.branch[key]);
  const nextNodes = graph.nodes.map(node =>
    node.id === source ? {...node, parent, branch, connection:parent ? connection : null,
      rootPosition:parent || branch ? undefined : node.rootPosition} : node
  );
  const next = replace && (samePorts || sameBranch) ? graph : keepBlockPositions({...graph, nodes:clearInactiveEdges(nextNodes)});
  setMode("select", false);
  commit(next, {select:source});
  reveal(source);
  return true;
}

function removeBlock(id) {
  const nextNodes = graph.nodes.filter(node => node.id !== id).map(node =>
    node.parent === id ? {...node, parent:null} : node
  );
  pending = null;
  commit({...graph, nodes:clearInactiveEdges(nextNodes)}, {select:null});
  notify("ブロックを削除しました。");
}

function cutWire() {
  const id = chosenWire?.id;
  if (!id) return;
  const disconnected = graph.nodes.map(node => node.id === id
    ? {...node, parent:null, branch:null, connection:null} : node);
  const nextNodes = clearInactiveEdges(disconnected).map(node => {
    if (node.position || node.id !== id && !(nodes.get(node.id).branch && !node.branch)) return node;
    const box = drawing.boxes.get(node.id);
    return {...node, position:point(box.x - drawing.origin.x, box.y - drawing.origin.y)};
  });
  chosenWire = null;
  wireEdit = null;
  commit(keepBlockPositions({...graph, nodes:nextNodes}), {select:id});
  notify("線を切断しました。");
}

function setMode(next, redraw = true) {
  if (drag) stopDrag({pointerId:drag.id}, true);
  mode = next;
  pending = null;
  pendingPort = null;
  chosenWire = null;
  wireEdit = null;
  selectedFrame = null;
  if (redraw) render();
}

function updateCanvasTool(rewire = wireEdit) {
  ui.viewport.dataset.mode = rewire ? "rewire" : mode;
  ui.viewport.toggleAttribute("data-wire-junction", rewire?.wireEnd === "junction");
  ui.viewport.toggleAttribute("data-wiring", mode === "connect" && !!pending);
  for (const box of ui.boxes.querySelectorAll("[data-node]")) {
    const showPorts = rewire ? rewire.wireEnd === "parent" ||
      rewire.wireEnd !== "junction" && rewire.source === box.dataset.node : mode === "connect";
    box.classList.toggle("port-targets", showPorts);
    for (const port of box.querySelectorAll("[data-handle]")) port.tabIndex = showPorts ? 0 : -1;
  }
}

function selectBlock(id) {
  chosenWire = null;
  wireEdit = null;
  selectedFrame = null;
  selected = id;
  updateCanvasTool();
  ui.tree.innerHTML = treeContent();
  renderInspector();
  renderFrames();
  renderWires();
  renderWireControls();
  setHint();
  for (const box of ui.boxes.querySelectorAll("[data-node]")) {
    const active = box.dataset.node === id;
    const waiting = box.dataset.node === pending;
    box.classList.toggle("active", active);
    box.classList.toggle("pending", waiting);
    for (const port of box.querySelectorAll("[data-handle]")) {
      port.classList.remove("snap-target");
      port.setAttribute("aria-pressed", waiting && port.dataset.handle === pendingPort);
    }
  }
}

function focusName({allowNarrow = false} = {}) {
  const input = ui.properties.querySelector("#node-label");
  const wide = matchMedia("(min-width: 571px)").matches;
  if (input && (wide || allowNarrow)) {
    input.focus({preventScroll:wide});
    input.select();
  }
}

function reveal(id) {
  const box = drawing.boxes.get(id);
  if (!box) return;
  const v = ui.viewport.getBoundingClientRect();
  const world = ui.world.getBoundingClientRect();
  const x = world.left + (box.x + box.width / 2) * zoom;
  const y = world.top + (box.y + box.height / 2) * zoom;
  if (x < v.left || x > v.right) ui.viewport.scrollLeft += x - v.left - v.width / 2;
  if (y < v.top || y > v.bottom) ui.viewport.scrollTop += y - v.top - v.height / 2;
}

function treeContent() {
  if (!graph.nodes.length) return '<p class="tree-empty">追加したブロックがここに並びます。</p>';
  const branchByEdge = new Map();
  for (const node of graph.nodes.filter(node => node.branch)) {
    const group = branchByEdge.get(node.branch.edge) || [];
    group.push(node);
    branchByEdge.set(node.branch.edge, group);
  }
  let html = "";
  function visit(node, depth) {
    const active = node.id === selected;
    html += '<button type="button" class="tree-row' + (active ? ' active' : '') + '" style="--depth:' + Math.min(7, depth) +
      '" data-select="' + node.id + '" aria-pressed="' + active + '" title="' + escapeHTML(node.label) + '">' +
      icon(node.branch ? "branch" : "box") + '<span class="row-label">' + escapeHTML(node.label) + '</span></button>';
    for (const branch of branchByEdge.get(node.id) || []) visit(branch, depth);
    for (const child of drawing.children.get(node.id)) visit(child, depth + 1);
  }
  for (const root of drawing.roots) visit(root, 0);
  return html;
}

function renderInspector() {
  const node = nodes.get(selected);
  ui["inspector-title"].textContent = selectedFrame ? "点線枠の設定" : "ブロック設定";
  ui["inspector-type"].textContent = !node ? "" : node.branch ? "分岐" : node.parent ? "階層" : "最上位";
  if (selectedFrame) {
    const frame = graph.frames.find(frame => frame.id === selectedFrame);
    ui.properties.innerHTML = '<label class="field"><span>名前（任意）</span><input id="frame-label" type="text" maxlength="' +
      FRAME_LABEL_LIMIT + '" value="' + escapeHTML(frame?.label ?? "") + '" autocomplete="off"></label>' +
      '<label class="field"><span>文字サイズ（px）</span><input id="frame-label-size" type="number" min="' +
      MIN_FRAME_LABEL_SIZE + '" max="' + MAX_FRAME_LABEL_SIZE + '" step="1" value="' +
      (frame?.labelSize ?? DEFAULT_FRAME_LABEL_SIZE) + '"></label>' +
      '<div class="inspector-actions"><button type="button" class="button delete-button" data-action="delete-frame">' +
      icon("trash") + '点線枠を削除</button></div>';
    return;
  }
  if (!node) {
    ui.properties.innerHTML = '<p class="selected-tip">' + icon("info") + '図または構成一覧でブロックを選ぶと、名前やつながり方を編集できます。</p>';
    return;
  }
  const option = (value, label, current) =>
    '<option value="' + value + '"' + (value === current ? ' selected' : '') + '>' + escapeHTML(label) + '</option>';
  const parentOptions = graph.nodes.filter(item => !dependsOn(nodes, item.id, node.id)).map(item => option(item.id, item.label, node.parent));
  const box = drawing.boxes.get(node.id);
  let fields = '<div class="field"><span><label for="node-label">名前</label></span><div class="name-controls">' +
    '<input id="node-label" type="text" value="' + escapeHTML(node.label) + '" maxlength="100" autocomplete="off">' +
    '<button type="button" class="button" data-action="toggle-bold" aria-pressed="' + (node.bold === true) + '">太字</button>' +
    '<button type="button" class="button" data-action="toggle-vertical" aria-pressed="' + (node.verticalLabel === true) + '">縦書き</button>' +
    '</div></div>' +
    '<div class="field"><span><label for="node-color">背景色</label></span><div class="color-controls">' +
    '<input id="node-color" type="color" value="' + (node.backgroundColor || DEFAULT_BLOCK_COLOR) + '">' +
    '<button type="button" class="button" data-action="reset-node-color"' + (node.backgroundColor ? '' : ' disabled') + '>白に戻す</button>' +
    '</div></div>' +
    '<div class="size-controls">' +
    '<label class="field"><span>幅（px）</span><input id="node-width" type="number" min="' + MIN_BLOCK_WIDTH +
    '" max="' + MAX_BLOCK_SIZE + '" step="1" value="' + box.width + '"></label>' +
    '<label class="field"><span>高さ（px）</span><input id="node-height" type="number" min="' + MIN_BLOCK_HEIGHT +
    '" max="' + MAX_BLOCK_SIZE + '" step="1" value="' + box.height + '"></label>' +
    '<button type="button" class="button" data-action="reset-node-size"' + (node.size ? '' : ' disabled') + '>標準の大きさに戻す</button></div>';
  if (node.branch) {
    const {edge, side, port, segment, at} = node.branch;
    const available = graph.nodes.filter(item => item.parent && !dependsOn(nodes, item.id, node.id));
    const relationships = available.map(item => option(item.id, nodes.get(item.parent).label + " → " + item.label, edge));
    fields += '<label class="field"><span>分岐する線</span><select id="branch-edge">' + relationships.join("") + '</select></label>' +
      '<label class="field"><span>自動配置の方向</span><select id="branch-side">' + option("left", "左側", side) +
      option("right", "右側", side) + '</select></label>';
    const choices = Object.entries(ports).map(([key, label]) =>
      '<button type="button" class="button" data-port-choice="' + key + '" aria-pressed="' + (port === key) + '">' + label + '</button>'
    ).join("");
    fields += '<div class="field"><span id="branch-ports">線が箱につながる辺</span><div class="port-choices" role="group" aria-labelledby="branch-ports">' + choices + '</div></div>';
    const actualEdge = drawing.edges.get(edge);
    const hasBar = actualEdge && pathLength(actualEdge.zones.bar);
    fields += '<div class="details-group"><h3>分岐点</h3>' +
      '<label class="field"><span>分岐元の区間</span><select id="branch-segment">' +
      Object.entries(segments).filter(([key]) => hasBar || key !== "bar").map(([key, label]) => option(key, label, segment === "bar" && !hasBar ? "stem" : segment)).join("") +
      '</select></label><label class="field"><span>区間内の位置</span><input id="branch-ratio" type="range" min="4" max="96" value="' + clamp(Math.round(at * 100), 4, 96) + '"></label></div>';
  } else {
    fields += '<label class="field"><span>上位ブロック</span><select id="parent-select">' +
      option("", "なし", node.parent || "") + parentOptions.join("") + '</select></label>';
  }
  fields += '<div class="details-group"><label class="field"><span>役職・部署の詳細</span><textarea id="node-detail" rows="4" placeholder="担当業務や役割など">' +
    escapeHTML(node.detail) + '</textarea></label></div>' +
    '<div class="inspector-actions details-group">' +
    '<button type="button" class="button" data-action="child">' + icon("plus") + '下位ブロックを追加</button>' +
    (node.position ? '<button type="button" class="button" data-action="auto-position">自動配置に戻す</button>' : '') +
    (node.branch ? '<button type="button" class="button" data-action="disconnect">分岐を解除</button>' : '') +
    '<button type="button" class="button delete-button" data-action="delete">' + icon("trash") + 'ブロックを削除</button></div>';
  ui.properties.innerHTML = fields;
}

function syncBlockSizeFields() {
  const box = drawing.boxes.get(selected);
  if (!box || !byId("node-width")) return;
  byId("node-width").value = box.width;
  byId("node-height").value = box.height;
  ui.properties.querySelector('[data-action="reset-node-size"]').disabled = !nodes.get(selected).size;
}

function frameRectAttributes({x, y, width, height}, origin) {
  return 'x="' + (x + origin.x) + '" y="' + (y + origin.y) + '" width="' + width + '" height="' + height + '"';
}

function frameLabelPosition(frame, boxes, origin = {x:0, y:0}) {
  if (!frame.label) return null;
  const size = frame.labelSize ?? DEFAULT_FRAME_LABEL_SIZE;
  measure.font = "600 " + size + "px " + chartFontFamily;
  const width = Math.ceil(measure.measureText(frame.label).width);
  const borderText = {x:frame.x + origin.x + FRAME_LABEL_INSET - 5,
    y:frame.y + origin.y - size / 2, width:width + 10, height:size};
  const onBorder = width + 2 * FRAME_LABEL_INSET <= frame.width &&
    !Array.from(boxes.values()).some(box => rectsOverlap(borderText, box, 0));
  return {
    x:frame.x + (onBorder ? FRAME_LABEL_INSET : 0),
    y:frame.y - (onBorder ? 0 : size),
    width, size, onBorder
  };
}

function frameArtwork(frame, {boxes, origin}, {hideLabel = false} = {}) {
  const label = frameLabelPosition(frame, boxes, origin);
  const stroke = 'class="frame-outline" fill="none" stroke="#555" stroke-width="1.75" stroke-dasharray="1 5" stroke-linecap="round" aria-hidden="true"';
  let outline = '<rect ' + frameRectAttributes(frame, origin) + ' ' + stroke + '/>';
  if (!label) return {outline, caption:""};
  const textX = label.x + origin.x;
  const textY = label.y + origin.y;
  if (label.onBorder) {
    const x = frame.x + origin.x;
    const farX = x + frame.width;
    const farY = textY + frame.height;
    const d = "M" + (textX + label.width + 5) + " " + textY + "H" + farX + "V" + farY +
      "H" + x + "V" + textY + "H" + (textX - 5);
    outline = '<path d="' + d + '" ' + stroke + '/>';
  }
  const caption = '<text class="frame-label" x="' + textX + '" y="' + textY + '" fill="#222" font-size="' +
    label.size + '" font-weight="600" dominant-baseline="central" xml:space="preserve"' +
    ' paint-order="stroke" stroke="white" stroke-width="3" stroke-linejoin="round"' +
    (hideLabel ? ' aria-hidden="true"' : "") + '>' + escapeHTML(frame.label) + '</text>';
  return {outline, caption};
}

function renderFrames(scene = drawing) {
  const focus = document.activeElement?.dataset.frame;
  const {origin, width, height} = scene;
  const editable = mode === "select" && !wireEdit;
  const handles = [];
  const captions = [];
  for (const layer of [ui.frames, ui["frame-grips"]]) {
    layer.setAttribute("width", width);
    layer.setAttribute("height", height);
  }
  const outlines = graph.frames.map((frame, index) => {
    const {id, x, y, width, height} = frame;
    const active = editable && id === selectedFrame;
    if (active) {
      for (const [corner, dx, dy] of [["nw", 0, 0], ["ne", width, 0], ["sw", 0, height], ["se", width, height]]) {
        const grip = frameRectAttributes({x:x + dx - 4, y:y + dy - 4, width:8, height:8}, origin);
        handles.push('<rect class="frame-grip" ' + grip + '/><rect class="frame-grip-hit" data-frame="' + id +
          '" data-frame-corner="' + corner + '" ' + grip + '/>');
      }
    }
    const rect = frameRectAttributes(frame, origin);
    const name = frame.label ? "点線枠 " + frame.label : "点線枠 " + (index + 1);
    const {outline, caption} = frameArtwork(frame, scene, {hideLabel:editable});
    if (caption) captions.push('<g data-frame-caption="' + id + '">' + caption + '</g>');
    return '<g class="chart-frame' + (active ? ' active-frame' : '') + '">' +
      outline +
      (editable ? '<rect class="frame-hit" data-frame="' + id + '" ' + rect + ' role="button" tabindex="0" aria-label="' +
        escapeHTML(name) + '" aria-pressed="' + active + '"/>' : '') + '</g>';
  }).join("");
  ui.frames.innerHTML = outlines + '<g class="frame-preview" id="frame-preview" aria-hidden="true" hidden></g>';
  ui["frame-grips"].innerHTML = captions.join("") + '<g id="frame-preview-caption" aria-hidden="true"></g>' +
    '<g id="frame-handles" aria-hidden="true">' + handles.join("") + '</g>';
  if (focus && editable) focusFrame(focus);
}

function renderWires(scene = drawing, movingWire = null) {
  const lines = [...scene.edges.values(), ...scene.branches];
  const activeId = chosenWire?.id ?? (nodes.get(selected)?.branch ? selected : null);
  const active = lines.find(line => line.id === activeId);
  const normal = lines.filter(line => line !== active);
  const moving = normal.findIndex(line => line.id === movingWire);
  // During rewiring, leave shared portions visible on the other connections.
  if (moving !== -1) normal.push(...normal.splice(moving, 1));
  const wire = (id, d, highlighted = false) => '<path class="wire' +
    (scene.edges.has(id) ? '' : ' branch-wire') + (highlighted ? ' active-wire' : '') +
    '" data-line-id="' + id + '" d="' + d + '"/>';
  const visible = wireStrokes(normal).map((d, i) => wire(normal[i].id, d)).join("");
  let targets = "";
  for (const {id, points} of lines) {
    targets += '<path class="wire-hit' + (scene.edges.has(id) ? '' : ' branch-hit') +
      '" data-edge="' + id + '" d="' + pathD(points) + '"/>';
  }
  const junctions = branchJunctions(scene.branches).map(({x, y}) =>
    '<circle class="junction" cx="' + x + '" cy="' + y + '" r="2.9"/>'
  ).join("");
  ui.wires.setAttribute("viewBox", "0 0 " + scene.width + " " + scene.height);
  ui.wires.setAttribute("width", scene.width);
  ui.wires.setAttribute("height", scene.height);
  ui.wires.innerHTML = visible + (active ? wire(active.id, pathD(active.points), true) : '') +
    junctions + targets + '<path class="preview-wire" id="preview-wire" d=""/>';
}

function wireEnds(id) {
  const edge = drawing.edges.get(id);
  if (edge) return [
    [edge.points[0], "parent", "上位ブロック側の接続位置を変更"],
    [edge.points.at(-1), "child", "下位ブロック側の接続位置を変更"]
  ];
  const branch = drawing.branches.find(item => item.id === id);
  return branch ? [
    [branch.start, "junction", "分岐点を移動"],
    [branch.points.at(-1), "branch", "分岐先の接続位置を変更"]
  ] : [];
}

function renderWireControls() {
  const ends = chosenWire ? wireEnds(chosenWire.id) : [];
  const button = ui["cut-wire"];
  const grips = ui["wire-grips"];
  button.hidden = !ends.length;
  grips.innerHTML = "";
  if (!ends.length) return;
  button.style.left = chosenWire.point.x + "px";
  button.style.top = Math.max(35, chosenWire.point.y - 9) + "px";
  grips.innerHTML = ends.map(([position, side, label]) => '<button type="button" class="wire-grip" data-wire-end="' +
    side + '" style="left:' + position.x + 'px;top:' + position.y + 'px" title="' + label +
    '（クリックまたはドラッグ）" aria-label="' + label + '" aria-pressed="' + (wireEdit?.wireEnd === side) + '"></button>').join("");
}

function renderBoxes() {
  const resizeGrips = Object.entries(blockResizeGrips).map(([direction, label]) =>
    '<span class="node-resize" data-node-resize="' + direction + '" title="' + label + 'から大きさを変更" aria-hidden="true"></span>'
  ).join("");
  ui.boxes.innerHTML = graph.nodes.map(node => {
    const box = drawing.boxes.get(node.id);
    if (!box) return "";
    const className = ["node", selected === node.id && "active", pending === node.id && "pending", !node.parent && !node.branch && "root"].filter(Boolean).join(" ");
    const connectors = Object.entries(ports).map(([key, label]) => {
      const description = escapeHTML(node.label + "の" + label + "の接続点");
      return '<button type="button" class="port port-' + key + '" data-handle="' + key +
        '" aria-pressed="' + (pending === node.id && pendingPort === key) + '" aria-label="' + description +
        '" title="' + description + '" tabindex="-1"></button>';
    }).join("");
    const colors = node.backgroundColor
      ? ';--block-background:' + node.backgroundColor + ';--block-text:' + blockTextColor(node.backgroundColor)
      : '';
    const label = editorBlockLabel(node, box, drawing.labels.get(node.id));
    return '<div class="' + className + '" data-node="' + node.id + '" style="left:' + box.x + 'px;top:' + box.y + 'px;width:' + box.width + 'px;height:' + box.height + 'px' + colors + '">' +
      '<button type="button" class="node-label" data-box aria-label="' + escapeHTML(node.label) + '" title="' + escapeHTML(node.label) +
      '" style="font-weight:' + labelWeight(node) + '">' + label + '</button>' + resizeGrips + connectors + '</div>';
  }).join("");
}

function resizeWorld() {
  ui.world.style.width = Math.ceil(drawing.width * zoom) + "px";
  ui.world.style.height = Math.ceil(drawing.height * zoom) + "px";
  ui.diagram.style.width = drawing.width + "px";
  ui.diagram.style.height = drawing.height + "px";
  ui.diagram.style.transform = "scale(" + zoom + ")";
  ui.diagram.style.setProperty("--canvas-zoom", zoom);
  ui["zoom-value"].textContent = Math.round(zoom * 100) + "％";
  alignGrid();
}

function alignGrid() {
  const rect = ui.viewport.getBoundingClientRect();
  const canvas = ui.diagram.getBoundingClientRect();
  const step = GRID_SIZE * zoom;
  ui.viewport.style.backgroundSize = step + "px " + step + "px";
  ui.viewport.style.backgroundPosition = (canvas.left - rect.left - step / 2) + "px " +
    (canvas.top - rect.top - step / 2) + "px";
}

function fit() {
  if (!drawing || !ui.viewport.clientWidth || drag?.resize) return;
  autoFit = true;
  const width = ui.viewport.clientWidth;
  const height = ui.viewport.clientHeight;
  zoom = clamp(Math.min((width - 14) / drawing.width, (height - 14) / drawing.height, 1), 0.12, 1);
  resizeWorld();
  ui.viewport.scrollLeft = 0;
  ui.viewport.scrollTop = 0;
  alignGrid();
}

function zoomBy(change) {
  if (drag?.resize) stopDrag({pointerId:drag.id}, true);
  const previous = zoom;
  const viewport = ui.viewport.getBoundingClientRect();
  const world = ui.world.getBoundingClientRect();
  const center = point(viewport.left + viewport.width / 2, viewport.top + viewport.height / 2);
  autoFit = false;
  zoom = clamp(zoom + change, 0.12, 2.5);
  resizeWorld();
  const updated = ui.world.getBoundingClientRect();
  ui.viewport.scrollLeft += (center.x - world.left) * zoom / previous + updated.left - center.x;
  ui.viewport.scrollTop += (center.y - world.top) * zoom / previous + updated.top - center.y;
}

function setHint() {
  const wire = nodes.get(chosenWire?.id);
  ui.hint.textContent = wireEdit ? wireEditHint(wireEdit.wireEnd) :
    wire ? wire.label + "の線を選択中。黒い端点をクリックまたはドラッグ。" :
    selectedFrame && mode === "select" ? "点線をドラッグで移動。四隅をドラッグで大きさを変更できます。" :
    selected && mode === "select" ? "箱の中をドラッグで移動、四角でサイズ変更。新しい線は「接続」（C）。" :
    pending ? "上位の箱の青い丸か、分岐元にする線を選んでください。" : hints[mode];
}

function render({keepFields = false} = {}) {
  closeNodeMenu();
  const active = document.activeElement;
  const treeFocus = active?.dataset.select;
  const nodeFocus = active?.hasAttribute("data-box") ? active.closest("[data-node]").dataset.node : null;
  nodes = indexNodes(graph);
  if (!nodes.has(selected)) selected = null;
  if (selected || mode !== "select" || !graph.frames.some(frame => frame.id === selectedFrame)) selectedFrame = null;
  drawing = layout(graph);
  if (document.activeElement !== ui["project-title"]) ui["project-title"].value = graph.title;
  ui.count.textContent = graph.nodes.length + " ブロック";
  ui.tree.innerHTML = treeContent();
  ui.empty.hidden = !!(graph.nodes.length || graph.frames.length) || mode === "frame";
  ui.world.hidden = !ui.empty.hidden;
  for (const tool of document.querySelectorAll(".tool[data-mode]")) {
    const active = tool.dataset.mode === mode;
    tool.classList.toggle("active", active);
    tool.setAttribute("aria-pressed", active);
  }
  setHint();
  for (const [action, list] of [["undo", undo], ["redo", redo]]) {
    document.querySelector('[data-action="' + action + '"]').disabled = !list.length;
  }
  if (keepFields) syncBlockSizeFields();
  else renderInspector();
  renderFrames();
  renderWires();
  renderBoxes();
  updateCanvasTool();
  renderWireControls();
  if (autoFit) fit();
  else resizeWorld();
  if (treeFocus) ui.tree.querySelector('[data-select="' + treeFocus + '"]')?.focus({preventScroll:true});
  if (nodeFocus) ui.boxes.querySelector('[data-node="' + nodeFocus + '"] [data-box]')?.focus({preventScroll:true});
}
function eventPoint(event) {
  const rect = ui.diagram.getBoundingClientRect();
  return point((event.clientX - rect.left) / zoom, (event.clientY - rect.top) / zoom);
}

function locateSegment(edge, position) {
  let best = {distance:Infinity, segment:"stem", at:0.8};
  for (const [segment, points] of Object.entries(edge.zones)) {
    const total = pathLength(points);
    let passed = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dy = b.y - a.y, length = distance(a, b);
      if (!length) continue;
      const projection = clamp(((position.x - a.x) * dx + (position.y - a.y) * dy) / (length * length), 0, 1);
      const separation = Math.hypot(a.x + dx * projection - position.x, a.y + dy * projection - position.y);
      if (separation < best.distance) {
        best = {distance:separation, segment, at:clamp((passed + projection * length) / total, 0.04, 0.96)};
      }
      passed += length;
    }
  }
  const {segment, at} = best;
  return {edge:edge.id, segment, at};
}

function branchConfig(edgeId, position, source, port) {
  const edge = drawing.edges.get(edgeId);
  if (!edge) return null;
  const junction = locateSegment(edge, position);
  const start = branchPoint(edge, junction.segment, junction.at);
  const box = drawing.boxes.get(source);
  const side = box && box.x + box.width / 2 < start.x ? "left" : "right";
  return {...junction, side, port:port || (side === "right" ? "left" : "right")};
}

function applyBranch(edgeId, position, source = null, port = null) {
  const config = branchConfig(edgeId, position, source, port);
  if (!config) return false;
  if (source) return connectBlock(source, null, config);
  addBlock(null, config);
  return true;
}

function pickBox(id, port = null) {
  if (mode === "connect") {
    if (!pending) {
      pending = id;
      pendingPort = port;
      selectBlock(id);
    } else if (pending === id) {
      if (port && port !== pendingPort) {
        pendingPort = port;
        selectBlock(id);
      } else setMode("select");
    } else {
      applyWirePlan(planBlockConnection(pending, pendingPort, id, port));
    }
  } else {
    selectBlock(id);
  }
}

function blockBounds(id) {
  const {x, y, width, height} = drawing.boxes.get(id);
  return {id, x:x - drawing.origin.x, y:y - drawing.origin.y, width, height};
}

function canPlaceBlock(bounds) {
  const box = {...bounds, x:bounds.x + drawing.origin.x, y:bounds.y + drawing.origin.y};
  return Array.from(drawing.boxes.values()).every(other => other.id === box.id || !rectsOverlap(box, other, 6));
}

function canMove(id, position) {
  return canPlaceBlock({...blockBounds(id), ...position});
}

function trackPlacementPointer(gesture, event) {
  const previous = gesture.pointer;
  const travel = Math.hypot(event.clientX - previous.clientX, event.clientY - previous.clientY);
  // Releasing without moving keeps the placement shown in the preview.
  if (travel) gesture.speed = travel / Math.max(8, event.timeStamp - previous.timeStamp);
  gesture.pointer = event;
}

function placementSnapScale({speed}, altKey) {
  if (altKey) return 0;
  return clamp((SNAP_RELEASE_SPEED - speed) / (SNAP_RELEASE_SPEED - SNAP_FULL_SPEED), 0, 1) / Math.max(1, zoom);
}

function nearbySnapOffset(offset, range) {
  return Math.abs(offset) <= range ? offset : null;
}

function closestSnapOffset(first, second) {
  if (first === null) return second;
  if (second === null) return first;
  return Math.abs(first) <= Math.abs(second) ? first : second;
}

function blockSnapOffset(box, axis, range) {
  const dimension = axis === "x" ? "width" : "height";
  let closest = null;
  for (const other of drawing.boxes.values()) {
    if (other.id === box.id) continue;
    const edgeOffset = other[axis] - drawing.origin[axis] - box[axis];
    const spanDifference = other[dimension] - box[dimension];
    for (const offset of [edgeOffset, edgeOffset + spanDifference / 2, edgeOffset + spanDifference]) {
      closest = closestSnapOffset(closest, nearbySnapOffset(offset, range));
    }
  }
  return Math.round(closest ?? nearbySnapOffset(snap(box[axis]) - box[axis], range) ?? 0);
}

function pinBlock(id, position) {
  const box = drawing.boxes.get(id);
  if (position.x === box.x - drawing.origin.x && position.y === box.y - drawing.origin.y) {
    selectBlock(id);
    return;
  }
  if (!canMove(id, position)) {
    selectBlock(id);
    notify("ほかのブロックと重なる位置には置けません。");
    return;
  }
  autoFit = false;
  chosenWire = null;
  updateNode(id, {position}, {select:id});
  reveal(id);
}

function fittingLabelInlineSize(node, from, to, availableCrossSize) {
  let low = from;
  let high = to;
  if (labelCrossSize(wrapLabel(node, low)) <= availableCrossSize(low)) return low;
  while (low < high) {
    const size = Math.floor((low + high) / 2);
    if (labelCrossSize(wrapLabel(node, size)) <= availableCrossSize(size)) high = size;
    else low = size + 1;
  }
  return low;
}

function snapBlockDimension(value, start, min, max, range) {
  const raw = clamp(Math.round(value), min, max);
  const snapped = start + Math.round((raw - start) / BLOCK_RESIZE_STEP) * BLOCK_RESIZE_STEP;
  return snapped >= min && snapped <= max && nearbySnapOffset(snapped - raw, range) !== null ? snapped : raw;
}

function resizedBlock(box, direction, dx, dy, {proportional = false, snapRange = 0} = {}) {
  const horizontal = direction.includes("w") ? -1 : direction.includes("e") ? 1 : 0;
  const vertical = direction.includes("n") ? -1 : direction.includes("s") ? 1 : 0;
  const node = nodes.get(box.id);
  const startInline = node.verticalLabel ? box.height : box.width;
  const startCross = node.verticalLabel ? box.width : box.height;
  const minInline = node.verticalLabel ? MIN_BLOCK_HEIGHT : MIN_BLOCK_WIDTH;
  const minCross = node.verticalLabel ? MIN_BLOCK_WIDTH : MIN_BLOCK_HEIGHT;
  const inlineDelta = node.verticalLabel ? vertical * dy : horizontal * dx;
  const crossDelta = node.verticalLabel ? horizontal * dx : vertical * dy;
  const crossHandle = node.verticalLabel ? horizontal : vertical;
  let inlineSize = snapBlockDimension(startInline + inlineDelta, startInline, minInline, MAX_BLOCK_SIZE, snapRange);
  let crossSize = startCross;
  if (proportional && horizontal && vertical) {
    const scale = 1 + (inlineDelta * startInline + crossDelta * startCross) / (startInline ** 2 + startCross ** 2);
    const min = Math.max(minInline, Math.ceil(minCross * startInline / startCross));
    const max = Math.min(MAX_BLOCK_SIZE, Math.floor(MAX_BLOCK_SIZE * startInline / startCross));
    const crossAtInline = value => Math.round(value * startCross / startInline);
    inlineSize = snapBlockDimension(startInline * scale, startInline, min, max, snapRange);
    const fittingSize = fittingLabelInlineSize(node, inlineSize, max, crossAtInline);
    inlineSize = snapBlockDimension(inlineSize, startInline, fittingSize, max, snapRange);
    crossSize = crossAtInline(inlineSize);
  } else if (crossHandle) {
    const min = Math.max(minCross, labelCrossSize(wrapLabel(node, inlineSize)));
    crossSize = snapBlockDimension(startCross + crossDelta, startCross, min, MAX_BLOCK_SIZE, snapRange);
  } else if (inlineSize < startInline) {
    const fittingSize = fittingLabelInlineSize(node, inlineSize, startInline, () => startCross);
    inlineSize = snapBlockDimension(inlineSize, startInline, fittingSize, startInline, snapRange);
  }
  const width = node.verticalLabel ? crossSize : inlineSize;
  const height = node.verticalLabel ? inlineSize : crossSize;
  return {...box, width, height,
    x:box.x + (horizontal < 0 ? box.width - width : 0),
    y:box.y + (vertical < 0 ? box.height - height : 0)};
}

function sameBlockSize(a, b) {
  return a.width === b.width && a.height === b.height;
}

function graphWithBlockSize(bounds, size) {
  const next = {...graph, nodes:graph.nodes.map(node => node.id === bounds.id ? {...node, size} : node)};
  return keepBlockPositions(next, bounds);
}

function applyBlockSize(bounds, {reset = false, keepFields = false} = {}) {
  if (!canPlaceBlock(bounds)) {
    notify("ほかのブロックと重なる大きさには変更できません。");
    if (keepFields) syncBlockSizeFields();
    return;
  }
  const size = reset ? undefined : {width:bounds.width, height:bounds.height};
  autoFit = false;
  commit(graphWithBlockSize(bounds, size), {keepFields});
}

function changeBlockSize(control, id) {
  const box = blockBounds(id);
  const value = control.valueAsNumber;
  if (!Number.isFinite(value)) return syncBlockSizeFields();
  const bounds = control.id === "node-width" ? resizedBlock(box, "e", value - box.width, 0) :
    resizedBlock(box, "s", 0, value - box.height);
  if (sameBlockSize(box, bounds)) return syncBlockSizeFields();
  applyBlockSize(bounds, {keepFields:true});
}

function previewBlockSize(gesture, {altKey, shiftKey:proportional} = gesture.pointer) {
  const {clientX, clientY} = gesture.pointer;
  const {box:original, resize, client} = gesture;
  const dx = (clientX - client.x) / zoom;
  const dy = (clientY - client.y) / zoom;
  const snapRange = BLOCK_RESIZE_SNAP_DISTANCE * placementSnapScale(gesture, altKey);
  let next = resizedBlock(original, resize, dx, dy, {proportional, snapRange});
  if (snapRange && !canPlaceBlock(next)) next = resizedBlock(original, resize, dx, dy, {proportional});
  if (!canPlaceBlock(next)) {
    ui.hint.textContent = "ほかのブロックと重なる大きさには変更できません。";
    return;
  }
  ui.hint.textContent = "幅 " + next.width + " px × 高さ " + next.height + " px";
  if (sameBlockSize(gesture.bounds, next)) return;
  gesture.bounds = next;
  const scene = sameBlockSize(next, gesture.box) ? drawing :
    layout(graphWithBlockSize(next, {width:next.width, height:next.height}), drawing.origin);
  const box = scene.boxes.get(next.id);
  const {element} = gesture;
  Object.assign(element.style, {left:box.x + "px", top:box.y + "px", width:box.width + "px", height:box.height + "px"});
  element.querySelector("[data-box]").innerHTML = editorBlockLabel(nodes.get(next.id), box, scene.labels.get(next.id));
  renderWires(scene);
  renderFrames(scene);
}

function framePosition(event) {
  const cursor = eventPoint(event);
  return point(Math.round(cursor.x - drawing.origin.x), Math.round(cursor.y - drawing.origin.y));
}

function rawFrameDragBounds(gesture, event) {
  const cursor = framePosition(event);
  const {frame, corner, start} = gesture;
  if (!frame) {
    return {
      x:Math.min(start.x, cursor.x), y:Math.min(start.y, cursor.y),
      width:Math.abs(cursor.x - start.x), height:Math.abs(cursor.y - start.y)
    };
  }
  const dx = cursor.x - start.x;
  const dy = cursor.y - start.y;
  const {x, y, width, height} = frame;
  if (!corner) return {x:x + dx, y:y + dy, width, height};
  const left = corner.includes("w") ? Math.min(x + dx, x + width - MIN_FRAME_SIZE) : x;
  const top = corner.includes("n") ? Math.min(y + dy, y + height - MIN_FRAME_SIZE) : y;
  const right = corner.includes("e") ? Math.max(x + width + dx, x + MIN_FRAME_SIZE) : x + width;
  const bottom = corner.includes("s") ? Math.max(y + height + dy, y + MIN_FRAME_SIZE) : y + height;
  return {x:left, y:top, width:right - left, height:bottom - top};
}

function frameCrossesBlock(frame, box) {
  return rectsOverlap(frame, box, 0) && (box.x < frame.x || box.y < frame.y ||
    box.x + box.width > frame.x + frame.width || box.y + box.height > frame.y + frame.height);
}

function frameDragBounds(gesture, altKey = gesture.pointer.altKey) {
  const bounds = rawFrameDragBounds(gesture, gesture.pointer);
  const {x, y, width, height} = bounds;
  const scale = placementSnapScale(gesture, altKey);
  if (!scale || width < MIN_FRAME_SIZE || height < MIN_FRAME_SIZE) return bounds;
  const blocks = Array.from(drawing.boxes.values(), box =>
    ({x:box.x - drawing.origin.x, y:box.y - drawing.origin.y, width:box.width, height:box.height})
  );
  const right = x + width;
  const bottom = y + height;
  const enclosed = blocks.filter(box => {
    const centerX = box.x + box.width / 2;
    const centerY = box.y + box.height / 2;
    return centerX >= x && centerX <= right && centerY >= y && centerY <= bottom;
  });
  if (!enclosed.length) return bounds;

  const {corner, frame} = gesture;
  const nearby = (current, target, side) => {
    if (corner && !corner.includes(side)) return null;
    const distance = side === "n" || side === "s" ? FRAME_VERTICAL_SNAP_DISTANCE : PLACEMENT_SNAP_DISTANCE;
    return nearbySnapOffset(target - current, distance * scale);
  };
  const west = nearby(x, Math.min(...enclosed.map(box => box.x)) - FRAME_BLOCK_MARGIN, "w");
  const north = nearby(y, Math.min(...enclosed.map(box => box.y)) - FRAME_BLOCK_MARGIN, "n");
  const east = nearby(right, Math.max(...enclosed.map(box => box.x + box.width)) + FRAME_BLOCK_MARGIN, "e");
  const south = nearby(bottom, Math.max(...enclosed.map(box => box.y + box.height)) + FRAME_BLOCK_MARGIN, "s");

  let adjusted = {
    x:x + (west ?? 0), y:y + (north ?? 0),
    width:width + (east ?? 0) - (west ?? 0), height:height + (south ?? 0) - (north ?? 0)
  };
  if (frame && !corner) {
    adjusted = {x:x + (closestSnapOffset(west, east) ?? 0), y:y + (closestSnapOffset(north, south) ?? 0), width, height};
  }
  if (adjusted.width < MIN_FRAME_SIZE || adjusted.height < MIN_FRAME_SIZE ||
      blocks.some(box => frameCrossesBlock(adjusted, box) && !frameCrossesBlock(bounds, box))) return bounds;
  return adjusted;
}

function focusFrame(id) {
  ui.frames.querySelector('.frame-hit[data-frame="' + id + '"]')?.focus({preventScroll:true});
}

function selectFrame(id) {
  chosenWire = null;
  wireEdit = null;
  selected = null;
  selectedFrame = id;
  render();
  focusFrame(id);
}

function removeFrame() {
  if (!selectedFrame) return;
  const frames = graph.frames.filter(frame => frame.id !== selectedFrame);
  commit({...graph, frames}, {frame:null});
  notify("点線枠を削除しました。");
}

function finishFrameDrag(gesture) {
  const frame = gesture.frame;
  if (!gesture.moving && frame) return selectFrame(frame.id);
  const bounds = frameDragBounds(gesture);
  if (bounds.width < MIN_FRAME_SIZE || bounds.height < MIN_FRAME_SIZE) return render();
  const id = frame?.id ?? getNewId("f-");
  const next = {...frame, id, ...bounds};
  const frames = frame ? graph.frames.map(item => item.id === id ? next : item) : [...graph.frames, next];
  chosenWire = null;
  wireEdit = null;
  if (!frame) setMode("select", false);
  commit({...graph, frames}, {select:null, frame:id});
  focusFrame(id);
}

function startDrag(event) {
  if (event.button !== 0 || drag) return;
  suppressDragClick = false;
  const client = point(event.clientX, event.clientY);
  const frameTarget = event.target.closest("[data-frame]");
  if (mode === "frame" || mode === "select" && frameTarget) {
    const frame = frameTarget && graph.frames.find(item => item.id === frameTarget.dataset.frame);
    drag = {id:event.pointerId, frameDrag:true, frame, corner:frameTarget?.dataset.frameCorner,
      start:framePosition(event), client, capture:ui.viewport, moving:false, pointer:event, speed:0};
    ui.viewport.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }
  const grip = event.target.closest("[data-wire-end]");
  const line = !wireEdit && mode === "select" && event.target.closest("[data-edge]");
  if ((grip && chosenWire) || line) {
    const source = line ? line.dataset.edge : chosenWire.id;
    const lineStart = line ? eventPoint(event) : null;
    const [endpoint, wireEnd] = line ? nearestWireEnd(source, lineStart) : [null, grip.dataset.wireEnd];
    const shared = line && chosenWire?.id !== source && document.elementsFromPoint(event.clientX, event.clientY).some(element => {
      const id = element.dataset?.edge;
      if (!id || id === source) return false;
      const [other, kind] = nearestWireEnd(id, lineStart);
      return kind === wireEnd && distance(other, endpoint) === 0;
    });
    drag = {id:event.pointerId, source, wireEnd, lineStart, shared,
      client, capture:ui.viewport, moving:false};
    ui.viewport.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }
  if (wireEdit) return;
  const resize = mode === "select" && event.target.closest("[data-node-resize]")?.dataset.nodeResize;
  if (resize) {
    const element = event.target.closest("[data-node]");
    const box = blockBounds(element.dataset.node);
    drag = {id:event.pointerId, resize, element, box, bounds:box, capture:ui.viewport,
      client, moving:false, pointer:event, speed:0};
    ui.viewport.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }
  const handle = mode === "connect" ? event.target.closest("[data-handle]") : null;
  const body = mode === "select" && event.target.closest("[data-box]");
  const trigger = handle || body;
  if (!trigger) return;
  const source = trigger.closest("[data-node]").dataset.node;
  const box = drawing.boxes.get(source);
  const port = handle?.dataset.handle;
  drag = {
    id:event.pointerId, source, port,
    client,
    start:point(box.x - drawing.origin.x, box.y - drawing.origin.y),
    capture:handle ? ui.viewport : body,
    element:body ? body.closest("[data-node]") : null, moving:false,
    ...(!port ? {pointer:event, speed:0} : {})
  };
  drag.capture.setPointerCapture(event.pointerId);
  if (handle) {
    ui.viewport.setAttribute("data-wiring", "");
    event.preventDefault();
  }
}

function nearestWireEnd(id, cursor) {
  const [start, end] = wireEnds(id);
  return distance(cursor, start[0]) <= distance(cursor, end[0]) ? start : end;
}

function nearbyBoxPort(cursor, boxes) {
  let best = null;
  let closest = 14 / zoom;
  for (const box of boxes) {
    const x = clamp(cursor.x, box.x, box.x + box.width);
    const y = clamp(cursor.y, box.y, box.y + box.height);
    const sides = {
      top:point(x, box.y), right:point(box.x + box.width, y),
      bottom:point(x, box.y + box.height), left:point(box.x, y)
    };
    for (const [port, border] of Object.entries(sides)) {
      const separation = Math.hypot(border.x - cursor.x, border.y - cursor.y);
      if (separation >= closest) continue;
      closest = separation;
      best = {id:box.id, port};
    }
  }
  return best;
}

function dragTarget(event, {source, wireEnd} = {}) {
  const hover = document.elementFromPoint(event.clientX, event.clientY);
  const node = hover?.closest("[data-node]");
  const edge = hover?.closest("[data-edge]");
  let port = hover?.closest("[data-handle]")?.dataset.handle;
  if (wireEnd && wireEnd !== "junction" && !port) {
    const box = drawing.boxes.get(node?.dataset.node || (wireEnd !== "parent" && source));
    const nearby = nearbyBoxPort(eventPoint(event), box ? [box] : drawing.boxes.values());
    const target = nearby && (node || ui.boxes.querySelector('[data-node="' + nearby.id + '"]'));
    return {node:target, edge, port:nearby?.port};
  }
  if (node && !port) {
    const cursor = eventPoint(event);
    const box = drawing.boxes.get(node.dataset.node);
    let closest = 18 / zoom;
    for (const side of Object.keys(ports)) {
      const anchor = portAt(box, side);
      const separation = Math.hypot(anchor.x - cursor.x, anchor.y - cursor.y);
      if (separation < closest) { port = side; closest = separation; }
    }
  }
  return {node, edge, port};
}

function dragPosition(gesture, altKey = gesture.pointer.altKey) {
  const {pointer, start, client, source} = gesture;
  const raw = point(Math.round(start.x + (pointer.clientX - client.x) / zoom),
    Math.round(start.y + (pointer.clientY - client.y) / zoom));
  const range = PLACEMENT_SNAP_DISTANCE * placementSnapScale(gesture, altKey);
  if (!range) return raw;
  const box = {...blockBounds(source), ...raw};
  const adjusted = point(raw.x + (raw.x === start.x ? 0 : blockSnapOffset(box, "x", range)),
    raw.y + (raw.y === start.y ? 0 : blockSnapOffset(box, "y", range)));
  return canMove(source, adjusted) ? adjusted : raw;
}

function previewPosition(position) {
  if (drag.position?.x === position.x && drag.position?.y === position.y) return;
  drag.position = position;
  const valid = canMove(drag.source, position);
  const scene = valid ? layout({...graph, nodes:graph.nodes.map(node =>
    node.id === drag.source ? {...node, position} : node
  )}, drawing.origin) : drawing;
  const box = scene.boxes.get(drag.source);
  drag.element.style.left = box.x + "px";
  drag.element.style.top = box.y + "px";
  renderWires(scene);
  ui.hint.textContent = valid ? "Option（Alt）で吸着を解除できます。" : "ほかのブロックと重なる位置には置けません。";
}

function wireEditHint(kind) {
  return kind === "junction" ? "移動先の線を選んでください。" :
    kind === "parent" ? "上位にする箱の青い丸を選んでください。" :
    "同じ箱の青い丸を選んでください。";
}

function selectWire(id, position) {
  selected = null;
  selectedFrame = null;
  wireEdit = null;
  chosenWire = {id, point:position};
  render();
}

function editWireEnd(kind) {
  if (!chosenWire) return;
  wireEdit = wireEdit?.wireEnd === kind ? null : {source:chosenWire.id, wireEnd:kind};
  render();
  if (wireEdit) ui["wire-grips"].querySelector('[data-wire-end="' + kind + '"]')?.focus({preventScroll:true});
}

function planBlockConnection(source, sourcePort, target, targetPort) {
  const destination = nodes.get(target);
  if (!destination.parent && !destination.branch &&
      connectionProblem(source, target, null) && !connectionProblem(target, source, null)) {
    return {source:target, parent:source, confirmDirection:true,
      connection:{childPort:targetPort || "top", parentPort:sourcePort || "bottom"}};
  }
  return {source, parent:target, connection:{childPort:sourcePort || "top", parentPort:targetPort || "bottom"}};
}

function plannedWire(gesture, target, cursor) {
  const {source, port, wireEnd} = gesture;
  const targetId = target.node?.dataset.node;
  const edge = drawing.edges.get(target.edge?.dataset.edge);
  const existing = nodes.get(source);
  const previous = existing.connection || defaultConnection;
  const plan = {source, replace:!!wireEnd, parent:null, branch:null, connection:null};
  if (!wireEnd) {
    if (targetId) return planBlockConnection(source, port, targetId, target.port);
    if (edge) return {...plan, branch:branchConfig(edge.id, cursor, source, port)};
  } else if (wireEnd === "junction" && edge) {
    return {...plan, branch:{...existing.branch, ...locateSegment(edge, cursor)}};
  } else if (target.port) {
    if (wireEnd === "branch" && targetId === source) return {...plan, branch:{...existing.branch, port:target.port}};
    if (wireEnd === "child" && targetId === source) {
      return {...plan, parent:existing.parent, connection:{...previous, childPort:target.port}};
    }
    if (wireEnd === "parent" && targetId) {
      return {...plan, parent:targetId, connection:{...previous, parentPort:target.port}};
    }
  }
  return null;
}

function applyWirePlan(plan) {
  if (!plan) return false;
  const connect = () => connectBlock(plan.source, plan.parent, plan.branch, plan.connection, {replace:plan.replace});
  if (!plan.confirmDirection) return connect();
  const parent = nodes.get(plan.parent).label;
  const child = nodes.get(plan.source).label;
  setMode("select");
  confirmAction("親子の向きを確認", "「" + parent + "」はすでに上位につながっています。その下位に「" + child + "」を接続しますか？",
    connect, "下位ブロックとして接続");
  return true;
}

function plannedWirePath(plan, obstacles) {
  const box = drawing.boxes.get(plan.source);
  if (plan.branch) {
    const siblings = graph.nodes.flatMap(node => {
      if (node.id === plan.source) return [{...node, branch:plan.branch}];
      return node.branch?.edge === plan.branch.edge ? [node] : [];
    });
    return routedBranches(siblings, drawing.edges, drawing.boxes).find(line => line.id === plan.source).points;
  }
  const parent = drawing.boxes.get(plan.parent);
  const children = drawing.children.get(plan.parent).filter(child => child.id !== plan.source);
  const busY = sharedBusY(parent, [...children.map(child => drawing.boxes.get(child.id)), box]);
  return routedEdge(parent, box, busY, plan.connection, obstacles).points;
}

function fixedWireEnd({source, port, wireEnd}) {
  const node = nodes.get(source);
  const box = drawing.boxes.get(source);
  const connection = node.connection || defaultConnection;
  if (wireEnd === "branch") {
    return {position:drawing.branches.find(item => item.id === source).start, side:null, box:null};
  }
  if (wireEnd === "child") {
    const parent = drawing.boxes.get(node.parent);
    return {position:portAt(parent, connection.parentPort), side:connection.parentPort, box:parent};
  }
  const side = wireEnd === "parent" ? connection.childPort : wireEnd === "junction" ? node.branch.port : port;
  return {position:portAt(box, side), side, box};
}

function outsideBox(position, obstacles) {
  const blocked = obstacles.find(box => !segmentClear(position, position, [box]));
  if (!blocked) return position;
  const options = [
    point(blocked.x - 1, position.y), point(blocked.x + blocked.width + 1, position.y),
    point(position.x, blocked.y - 1), point(position.x, blocked.y + blocked.height + 1)
  ].sort((a, b) => distance(position, a) - distance(position, b));
  return options.find(candidate => segmentClear(candidate, candidate, obstacles));
}

function looseWirePath(gesture, cursor, obstacles) {
  const target = outsideBox(cursor, obstacles);
  if (!target) return [];
  const {position, side, box} = fixedWireEnd(gesture);
  if (!side) return compactPath(routeBetween(position, target, obstacles, {horizontal:true}));
  const lead = portLead(position, side, obstacles.filter(other => other !== box));
  return compactPath(routeBetween(lead, target, obstacles, {prefix:[position]}));
}

function previewWire(gesture, event) {
  const cursor = eventPoint(event);
  const target = dragTarget(event, gesture);
  const plan = plannedWire(gesture, target, cursor);
  const problem = plan && connectionProblem(plan.source, plan.parent, plan.branch, plan.replace);
  const obstacles = Array.from(drawing.boxes.values());
  const path = problem ? [] : plan ? plannedWirePath(plan, obstacles) : looseWirePath(gesture, cursor, obstacles);
  if (gesture.lineStart && !gesture.wireRenderPrepared) {
    renderWires(drawing, gesture.source);
    gesture.wireRenderPrepared = true;
  }
  byId("preview-wire").setAttribute("d", pathD(path));
  for (const element of ui.boxes.querySelectorAll(".snap-target")) element.classList.remove("snap-target");
  if (plan && !problem && target.node) {
    const {branch, connection, parent} = plan;
    const side = branch?.port || (target.node.dataset.node === parent ? connection.parentPort : connection.childPort);
    target.node.querySelector?.('[data-handle="' + side + '"]')?.classList.add("snap-target");
  }
  if (gesture.wireEnd) {
    ui.wires.querySelector('[data-line-id="' + gesture.source + '"]')?.classList.toggle("wire-being-edited", !problem && !!path.length);
  }
  const horizontalBranch = plan?.branch && path.length === 2 && path[0].y === path[1].y;
  ui.hint.textContent = problem || (horizontalBranch ? "水平にそろいました。" : plan ? (gesture.wireEnd ? "ここで接続位置を変更できます。" :
    plan.branch ? "ここで離すと、線から分岐します。" : plan.confirmDirection ? "ここで離すと、親子の向きを確認できます。" :
    "ここで離すと、「" + nodes.get(plan.parent).label + "」の下位につながります。") :
    gesture.wireEnd ? wireEditHint(gesture.wireEnd) : "つなぎ先のブロックか分岐元の線までドラッグ。");
}

function previewDraggedFrame(gesture, altKey = gesture.pointer.altKey) {
  const {outline, caption} = frameArtwork({...gesture.frame, ...frameDragBounds(gesture, altKey)}, drawing);
  const preview = byId("frame-preview");
  preview.innerHTML = outline;
  byId("frame-preview-caption").innerHTML = caption;
  preview.removeAttribute("hidden");
}

function previewPlacementModifiers(event) {
  if (!drag?.moving || !drag.pointer || event.key !== "Alt" && (event.key !== "Shift" || !drag.resize)) return;
  if (drag.frameDrag) previewDraggedFrame(drag, event.altKey);
  else if (drag.resize) previewBlockSize(drag, event);
  else previewPosition(dragPosition(drag, event.altKey));
}

function moveDrag(event) {
  if (!drag) {
    if (wireEdit) previewWire(wireEdit, event);
    else if (mode === "connect" && pending && pendingPort) previewWire({source:pending, port:pendingPort}, event);
    return;
  }
  if (drag.id !== event.pointerId) return;
  if (drag.pointer) trackPlacementPointer(drag, event);
  if (!drag.resize && !drag.moving && Math.hypot(event.clientX - drag.client.x, event.clientY - drag.client.y) < 5) {
    const port = drag.port && document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-handle]");
    if (!port || port.closest("[data-node]").dataset.node === drag.source) return;
  }
  if (drag.frameDrag) {
    if (!drag.moving && drag.frame) {
      ui.frames.querySelector('.frame-hit[data-frame="' + drag.frame.id + '"]')?.closest(".chart-frame")?.classList.add("frame-moving");
      ui["frame-grips"].querySelector('[data-frame-caption="' + drag.frame.id + '"]')?.classList.add("frame-moving");
      byId("frame-handles").setAttribute("hidden", "");
    }
    drag.moving = true;
    return previewDraggedFrame(drag);
  }
  drag.moving = true;
  if (drag.resize) {
    ui.viewport.dataset.resizing = drag.resize;
    previewBlockSize(drag);
    return;
  }
  if (drag.shared) {
    ui.hint.textContent = "線が重なっています。付け替えたい下位ブロックの近くで線を選んでください。";
    return;
  }
  if (drag.wireEnd && !ui.viewport.dataset.rewiring) {
    ui.viewport.dataset.rewiring = "true";
    updateCanvasTool(drag);
  }
  if (drag.wireEnd || drag.port) return previewWire(drag, event);
  ui.viewport.dataset.moving = "true";
  chosenWire = null;
  ui["cut-wire"].hidden = true;
  ui["wire-grips"].innerHTML = "";
  drag.element.classList.add("moving");
  previewPosition(dragPosition(drag));
}

function stopDrag(event, canceled = false) {
  if (!drag || drag.id !== event.pointerId) return;
  const gesture = drag;
  const {source, port, moving, capture, wireEnd, lineStart, shared} = gesture;
  if (!canceled && gesture.pointer) trackPlacementPointer(gesture, event);
  if (!canceled && gesture.resize && moving) previewBlockSize(gesture);
  const target = !canceled && moving && !shared && (port || wireEnd) ? dragTarget(event, gesture) : {};
  drag = null;
  suppressDragClick = !canceled && (moving || !!port || !!wireEnd || gesture.frameDrag || !!gesture.resize);
  delete ui.viewport.dataset.moving;
  delete ui.viewport.dataset.resizing;
  delete ui.viewport.dataset.rewiring;
  if (capture.hasPointerCapture(event.pointerId)) capture.releasePointerCapture(event.pointerId);
  if (canceled) return render();
  if (gesture.frameDrag) return finishFrameDrag(gesture);
  if (gesture.resize) {
    if (!sameBlockSize(gesture.box, gesture.bounds)) return applyBlockSize(gesture.bounds);
    setHint();
    return;
  }
  if (wireEnd) {
    if (!moving && lineStart) return selectWire(source, lineStart);
    if (!moving) return editWireEnd(wireEnd);
    if (moveWireEnd(source, wireEnd, target, eventPoint(event))) return;
    return render();
  }
  if (!port) {
    if (!moving) return;
    const box = drawing.boxes.get(source);
    gesture.element.style.left = box.x + "px";
    gesture.element.style.top = box.y + "px";
    gesture.element.classList.remove("moving");
    return pinBlock(source, dragPosition(gesture));
  }
  updateCanvasTool();
  if (!moving) {
    return pickBox(source, port);
  }
  if (applyWirePlan(plannedWire(gesture, target, eventPoint(event)))) return;
  render();
}

function moveWireEnd(id, kind, target, cursor) {
  return applyWirePlan(plannedWire({source:id, wireEnd:kind}, target, cursor));
}

ui.viewport.addEventListener("pointerdown", startDrag);
ui.viewport.addEventListener("pointermove", moveDrag);
ui.viewport.addEventListener("pointerup", stopDrag);
ui.viewport.addEventListener("pointercancel", event => stopDrag(event, true));
ui.viewport.addEventListener("lostpointercapture", event => stopDrag(event, true));
ui.viewport.addEventListener("scroll", alignGrid, {passive:true});
ui.viewport.addEventListener("mouseover", event => {
  const edge = event.target.closest("[data-edge]");
  if (edge) edge.style.stroke = "#0002";
});
ui.viewport.addEventListener("mouseout", event => {
  const edge = event.target.closest("[data-edge]");
  if (edge) edge.style.stroke = "";
});

ui.viewport.addEventListener("click", event => {
  if (event.detail > 0 && suppressDragClick) {
    suppressDragClick = false;
    return;
  }
  if (mode === "frame") return;
  const frame = event.target.closest(".frame-hit");
  if (frame) return selectFrame(frame.dataset.frame);
  const edge = event.target.closest("[data-edge]");
  const node = event.target.closest("[data-node]");
  const grip = event.target.closest("[data-wire-end]");
  if (grip) {
    editWireEnd(grip.dataset.wireEnd);
    return;
  }
  if (wireEdit) {
    const target = event.detail === 0 ? {node, edge, port:event.target.closest("[data-handle]")?.dataset.handle} : dragTarget(event, wireEdit);
    if (node || edge || target.node) {
      const plan = plannedWire(wireEdit, target, eventPoint(event));
      if (plan) applyWirePlan(plan);
      else notify(wireEditHint(wireEdit.wireEnd));
      return;
    }
  }
  if (edge && (mode === "branch" || mode === "connect" && pending)) {
    applyBranch(edge.dataset.edge, eventPoint(event), pending, pendingPort);
    return;
  }
  if (edge && mode === "select") {
    selectWire(edge.dataset.edge, eventPoint(event));
    return;
  }
  if (node && event.target.closest("[data-box]")) {
    if (mode === "branch" && event.detail === 0 && drawing.edges.has(node.dataset.node)) {
      const anchor = drawing.edges.get(node.dataset.node);
      applyBranch(anchor.id, branchPoint(anchor, "stem", 0.85));
    } else {
      const editName = mode === "select" && event.detail > 0 && event.pointerType !== "touch" && event.pointerType !== "pen";
      pickBox(node.dataset.node);
      if (editName) focusName({allowNarrow:true});
    }
    return;
  }
  const port = mode === "connect" && event.target.closest("[data-handle]");
  if (node && port && event.detail === 0) {
    return pickBox(node.dataset.node, port.dataset.handle);
  }
  if (event.target === ui.viewport || !event.target.closest("button, input") && (selected || pending || chosenWire || selectedFrame)) {
    pending = null;
    pendingPort = null;
    selectBlock(null);
  }
});

function renameOnCanvas(label) {
  const container = label.closest("[data-node]");
  const id = container.dataset.node;
  const node = nodes.get(id);
  const input = document.createElement("input");
  input.className = node.verticalLabel ? "inline-name vertical" : "inline-name";
  input.maxLength = 100;
  input.value = node.label;
  input.style.fontWeight = labelWeight(node);
  input.setAttribute("aria-label", "ブロックの名前");
  let finished = false;
  function finish(saveName) {
    if (finished) return;
    finished = true;
    const name = input.value.trim();
    input.remove();
    label.hidden = false;
    if (saveName && name && name !== nodes.get(id)?.label) updateNode(id, {label:name}, {select:id});
  }
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("keydown", event => {
    if (event.isComposing || !["Enter", "Escape"].includes(event.key)) return;
    event.preventDefault();
    finish(event.key === "Enter");
    ui.boxes.querySelector('[data-node="' + id + '"] [data-box]')?.focus({preventScroll:true});
  });
  container.append(input);
  label.hidden = true;
  input.focus();
  input.select();
}

function closeNodeMenu(restoreFocus = false) {
  const menu = ui["node-menu"];
  if (menu.hidden) return;
  const id = menu.dataset.node;
  menu.hidden = true;
  delete menu.dataset.node;
  if (restoreFocus && id) ui.boxes.querySelector('[data-node="' + id + '"] [data-box]')?.focus({preventScroll:true});
}

function openNodeMenu(box, x, y) {
  const id = box.dataset.node;
  if (mode !== "select") setMode("select");
  selectBlock(id);
  const menu = ui["node-menu"];
  menu.dataset.node = id;
  menu.hidden = false;
  menu.style.left = clamp(x, 8, window.innerWidth - menu.offsetWidth - 8) + "px";
  menu.style.top = clamp(y, 8, window.innerHeight - menu.offsetHeight - 8) + "px";
  menu.querySelector("button").focus({preventScroll:true});
}

ui.viewport.addEventListener("contextmenu", event => {
  if (mode === "frame") return;
  const box = event.target.closest("[data-node]");
  if (!box || event.target.matches("input")) return;
  event.preventDefault();
  const bounds = box.getBoundingClientRect();
  openNodeMenu(box, event.clientX || bounds.left + 10, event.clientY || bounds.bottom + 5);
});

document.addEventListener("pointerdown", event => {
  if (!event.target.closest("#node-menu")) closeNodeMenu();
});
ui.viewport.addEventListener("scroll", () => closeNodeMenu(), {passive:true});
ui["node-menu"].addEventListener("click", event => {
  const item = event.target.closest("[data-node-action]");
  const id = ui["node-menu"].dataset.node;
  if (!item || !id) return;
  closeNodeMenu();
  if (item.dataset.nodeAction === "delete") return removeBlock(id);
  if (item.dataset.nodeAction === "detail") return byId("node-detail")?.focus();
  const label = ui.boxes.querySelector('[data-node="' + id + '"] [data-box]');
  if (label) renameOnCanvas(label);
});
ui["node-menu"].addEventListener("keydown", event => {
  if (event.key === "Tab") return closeNodeMenu();
  const buttons = Array.from(ui["node-menu"].querySelectorAll("[role=menuitem]"));
  const offset = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!offset) return;
  event.preventDefault();
  const index = buttons.indexOf(document.activeElement);
  buttons[(index + offset + buttons.length) % buttons.length].focus();
});

ui.viewport.addEventListener("dblclick", event => {
  const label = event.target.closest("[data-box]");
  if (label && mode === "select") renameOnCanvas(label);
});

function chartSVG({exported = false} = {}) {
  const frames = graph.frames.map(frame => frameArtwork(frame, drawing));
  const lines = wireStrokes([...drawing.edges.values(), ...drawing.branches]).map(d => '<path d="' + d + '"/>').join("");
  const dots = branchJunctions(drawing.branches).map(({x, y}) =>
    '<circle cx="' + x + '" cy="' + y + '" r="2.8" fill="#444"/>'
  ).join("");
  const boxes = graph.nodes.map(node => {
    const box = drawing.boxes.get(node.id);
    if (!box) return "";
    const {x, y, width, height} = box;
    const label = drawing.labels.get(node.id);
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    const fill = node.backgroundColor || DEFAULT_BLOCK_COLOR;
    const textColor = node.backgroundColor ? blockTextColor(node.backgroundColor) : "#222";
    // Offset each alphabetic baseline to match the editor's centered line box.
    const text = node.verticalLabel ? verticalLabelSVG(node, label, centerX, centerY, textColor) :
      '<text fill="' + textColor + '" text-anchor="middle" font-weight="' + labelWeight(node) + '">' +
      label.map((line, i) =>
        '<tspan x="' + centerX + '" y="' + (centerY + (i - (label.length - 1) / 2) * LABEL_LINE_HEIGHT) + '" dy=".4em">' + escapeHTML(line) + '</tspan>'
      ).join("") + '</text>';
    const detailId = 'detail-' + node.id;
    const linkId = exported ? ' id="role-' + detailId + '"' : '';
    const rect = ' x="' + x + '" y="' + y + '" width="' + width + '" height="' + height + '" rx="7"';
    const selectionLine = exported && node.backgroundColor
      ? '<rect class="role-selection-line"' + rect + ' fill="none" stroke="#fff" pointer-events="none" aria-hidden="true"/>' : '';
    return '<a class="role-link"' + linkId + ' data-role-id="' + node.id + '" href="#' + detailId + '" aria-label="' + escapeHTML(node.label + 'の詳細') +
      '"><rect class="role-box"' + rect + ' fill="' + fill + '" stroke="#777"/>' + selectionLine + text + '</a>';
  }).join("");
  return '<svg xmlns="http://www.w3.org/2000/svg" role="group" aria-label="' + escapeHTML(graph.title) + '" width="' + drawing.width + '" height="' + drawing.height +
    '" viewBox="0 0 ' + drawing.width + ' ' + drawing.height + '"><title>' + escapeHTML(graph.title) +
    '</title>' + frames.map(frame => frame.outline).join("") +
    '<g fill="none" stroke="#444" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round">' + lines +
    '</g>' + dots + '<g fill="#222" font-size="14">' + boxes + '</g>' + frames.map(frame => frame.caption).join("") + '</svg>';
}

function showPreview(show) {
  if (drag?.resize) stopDrag({pointerId:drag.id}, true);
  ui.header.hidden = show;
  ui.editor.hidden = show;
  ui.viewer.hidden = !show;
  if (show) {
    const hasContent = graph.nodes.length || graph.frames.length;
    ui["view-title"].textContent = graph.title;
    ui["view-help"].hidden = !graph.nodes.length;
    ui["view-chart"].style.setProperty("--chart-width", drawing.width + "px");
    ui["view-chart"].style.setProperty("--min-chart-width", Math.round(drawing.width * 0.67) + "px");
    ui["view-chart"].innerHTML = hasContent ? chartSVG() : "<p>ブロックがありません。</p>";
    ui.viewer.querySelector('[data-action="download"]').disabled = !hasContent;
    ui.viewer.querySelector('[data-action="close-preview"]').focus();
  } else {
    if (autoFit) fit();
    ui.publish.focus();
  }
}

function download(text, extension, type) {
  const blob = new Blob([text], {type:type + ";charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = (graph.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 70) || "組織図") + "." + extension;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function exportView() {
  const title = escapeHTML(graph.title);
  const details = graph.nodes.map(node => `<section class="role-detail" id="detail-${node.id}">
  <header class="role-detail-header">
    <h2>${escapeHTML(node.label)}</h2>
    <a class="close" href="#chart" aria-label="閉じる">×</a>
  </header>
  <p>${escapeHTML(node.detail.trim() || "詳細は未入力です。")}</p>
</section>`).join("\n");
  const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root{font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",Meiryo,sans-serif;color:#222;background:#f6f6f6}
body{margin:0;padding:18px}
main{max-width:1200px;margin:auto;padding:24px;background:white;border:1px solid #ddd;border-radius:10px}
h1{text-align:center;font-size:clamp(21px,3vw,29px);margin:5px 0 18px;overflow-wrap:anywhere}
.chart{overflow:auto}
.view-help{text-align:center;font-size:13px;color:#626262}
.chart svg{display:block;margin:auto;max-width:100%;min-width:${Math.round(drawing.width * 0.67)}px;height:auto}
.role-selection-line{display:none;stroke-width:1.2}
@media screen{
  .role-link:is(:hover,:focus-visible) .role-box{stroke:#222;stroke-width:1.6}
  .role-link:hover .role-box[fill="${DEFAULT_BLOCK_COLOR}"]{fill:#eaeaea}
  .role-link[aria-current="true"] .role-box{stroke:#222;stroke-width:3.5}
  .role-link[aria-current="true"] .role-box[fill="${DEFAULT_BLOCK_COLOR}"]{fill:#e0e0e0}
  .role-link[aria-current="true"] .role-selection-line{display:inline}
}
.role-detail{display:none;max-width:700px;margin:16px auto;padding:16px;border:1px solid #ddd;border-radius:8px;overflow-wrap:anywhere}
.role-detail:target{display:block}
.role-detail-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:8px}
.role-detail h2{min-width:0;margin:5px 0 0;font-size:18px}
.role-detail p{white-space:pre-wrap;margin:0;line-height:1.65}
.close{display:grid;flex:none;place-items:center;box-sizing:border-box;width:36px;height:36px;border:1px solid #d5d5d5;border-radius:7px;background:#f8f8f8;color:#333;font-size:22px;line-height:1;text-decoration:none}
.close:hover{border-color:#aaa;background:#eee}
.close:focus-visible{outline:2px solid #444;outline-offset:2px}
@media print{body,main{background:white;padding:0}main{border:0}.chart{overflow:visible}.chart svg{min-width:0}.close,.view-help{display:none}}
</style>
</head>
<body>
<main>
  <h1>${title}</h1>
  <p class="view-help">ブロックをクリックすると詳細が開きます。</p>
  <div class="chart" id="chart">${chartSVG({exported:true})}</div>
  ${details}
</main>
<script>
let selectedRole = null;
function syncRoleSelection() {
  const detail = document.querySelector(".role-detail:target");
  const role = detail && document.getElementById("role-" + detail.id);
  if (role === selectedRole) return;
  selectedRole?.removeAttribute("aria-current");
  role?.setAttribute("aria-current", "true");
  selectedRole = role;
}
window.addEventListener("load", syncRoleSelection);
window.addEventListener("hashchange", syncRoleSelection);
</script>
</body>
</html>`;
  download(html, "html", "text/html");
}

function confirmAction(title, message, action, buttonLabel = "続ける") {
  const dialog = ui.confirm;
  ui["confirm-title"].textContent = title;
  ui["confirm-body"].textContent = message;
  dialog.querySelector('[value="ok"]').textContent = buttonLabel;
  dialog.returnValue = "";
  dialog.addEventListener("close", () => { if (dialog.returnValue === "ok") action(); }, {once:true});
  dialog.showModal();
}

function requestReplace(next, title) {
  const replace = () => {
    autoFit = true;
    setMode("select", false);
    commit(next, {select:next.nodes.find(node => node.id === "board")?.id || next.nodes[0]?.id || null});
  };
  if (!graph.nodes.length && !graph.frames.length) return replace();
  confirmAction(title, "いまの組織図を置き換えます。「元に戻す」で直前の組織図に戻せます。", replace);
}

const actions = {
  add:() => addBlock(),
  child:() => { if (selected) addBlock(selected); },
  delete:() => { if (selected) removeBlock(selected); },
  "delete-frame":removeFrame,
  disconnect:() => { if (selected) connectBlock(selected, null); },
  "cut-wire":cutWire,
  "auto-position":() => { if (selected) updateNode(selected, {position:null}); },
  "toggle-bold":() => {
    const node = nodes.get(selected);
    if (!node) return;
    updateNode(node.id, {bold:!node.bold});
    ui.properties.querySelector('[data-action="toggle-bold"]')?.focus({preventScroll:true});
  },
  "toggle-vertical":() => {
    const node = nodes.get(selected);
    if (!node) return;
    updateNode(node.id, {verticalLabel:node.verticalLabel ? undefined : true});
    ui.properties.querySelector('[data-action="toggle-vertical"]')?.focus({preventScroll:true});
  },
  "reset-node-color":() => {
    const node = nodes.get(selected);
    if (!node?.backgroundColor) return;
    updateNode(node.id, {backgroundColor:undefined});
    byId("node-color")?.focus({preventScroll:true});
  },
  "reset-node-size":() => {
    const node = nodes.get(selected);
    if (!node?.size) return;
    const {width, height} = blockLabelLayout(node);
    applyBlockSize({...blockBounds(node.id), width, height}, {reset:true, keepFields:true});
    byId("node-width").focus({preventScroll:true});
  },
  undo:() => undoRedo(true),
  redo:() => undoRedo(false),
  "zoom-out":() => zoomBy(-0.15),
  "zoom-in":() => zoomBy(0.15),
  fit,
  help:() => ui.help.showModal(),
  new:() => requestReplace({title:"無題の組織図", nodes:[], frames:[]}, "新しい組織図を作成"),
  sample:() => requestReplace(sample(), "サンプルを開く"),
  "save-json":() => download(JSON.stringify(graph, null, 2), "json", "application/json"),
  "open-json":() => ui.import.click(),
  "close-preview":() => showPreview(false),
  print:() => window.print(),
  download:exportView
};

document.addEventListener("click", event => {
  const action = event.target.closest("[data-action]");
  const tool = event.target.closest(".tool[data-mode]");
  const treeRow = event.target.closest("[data-select]");
  const port = event.target.closest("[data-port-choice]");
  const node = nodes.get(selected);
  if (action) {
    ui["file-menu"].open = false;
    actions[action.dataset.action]?.();
  } else if (tool) {
    setMode(tool.dataset.mode);
  } else if (treeRow) {
    const id = treeRow.dataset.select;
    selectBlock(id);
    reveal(id);
  } else if (port && node?.branch) {
    const choice = port.dataset.portChoice;
    updateNode(node.id, {branch:{...node.branch, port:choice}});
    ui.properties.querySelector('[data-port-choice="' + choice + '"]')?.focus();
  } else if (!event.target.closest("#file-menu")) {
    ui["file-menu"].open = false;
  }
});

ui.publish.addEventListener("click", () => showPreview(true));
ui["view-chart"].addEventListener("click", event => {
  const role = event.target.closest("[data-role-id]");
  if (!role) return;
  const node = nodes.get(role.dataset.roleId);
  if (!node) return;
  event.preventDefault();
  ui["role-detail-title"].textContent = node.label;
  ui["role-detail-body"].textContent = node.detail.trim() || "詳細は未入力です。";
  ui["role-detail"].showModal();
});
ui.import.addEventListener("change", async () => {
  const file = ui.import.files[0];
  ui.import.value = "";
  if (!file) return;
  try {
    requestReplace(normalize(JSON.parse(await file.text())), "編集用データを開く");
  } catch {
    notify("読み込めませんでした。組織図エディターで保存したJSONを選んでください。");
  }
});

document.addEventListener("focusin", event => {
  if (event.target !== mergeControl) mergeControl = null;
});

document.addEventListener("input", event => {
  const control = event.target;
  const node = nodes.get(selected);
  if (control.id === "project-title") {
    commit({...graph, title:control.value.trim() || "組織図"}, {keepFields:true, merge:control});
  } else if (control.id === "frame-label" && selectedFrame) {
    const label = cleanFrameLabel(control.value);
    const frames = graph.frames.map(frame => {
      if (frame.id !== selectedFrame) return frame;
      const next = {...frame, label};
      if (!label) delete next.label;
      return next;
    });
    commit({...graph, frames}, {keepFields:true, merge:control});
  } else if (control.id === "node-label" && node) {
    updateNode(node.id, {label:control.value.trim() || "ブロック"}, {keepFields:true, merge:control});
  } else if (control.id === "node-color" && node) {
    const backgroundColor = cleanBlockColor(control.value);
    updateNode(node.id, {backgroundColor}, {keepFields:true, merge:control});
    ui.properties.querySelector('[data-action="reset-node-color"]').disabled = !backgroundColor;
  } else if (control.id === "node-detail" && node) {
    updateNode(node.id, {detail:control.value}, {keepFields:true, merge:control});
  } else if (control.id === "branch-ratio" && node?.branch) {
    updateNode(node.id, {branch:{...node.branch, at:Number(control.value) / 100}}, {keepFields:true, merge:control});
  }
});

document.addEventListener("change", event => {
  const {id, value} = event.target;
  const node = nodes.get(selected);
  if (id === "project-title") event.target.value = graph.title;
  else if (id === "frame-label") event.target.value = cleanFrameLabel(value);
  else if (id === "frame-label-size" && selectedFrame) {
    const control = event.target;
    const labelSize = cleanFrameLabelSize(control.valueAsNumber);
    const frames = graph.frames.map(frame => {
      if (frame.id !== selectedFrame) return frame;
      const next = {...frame, labelSize};
      if (labelSize === DEFAULT_FRAME_LABEL_SIZE) delete next.labelSize;
      return next;
    });
    control.value = labelSize;
    commit({...graph, frames}, {keepFields:true});
  } else if (id === "node-label" && node) event.target.value = node.label;
  else if (node && (id === "node-width" || id === "node-height")) changeBlockSize(event.target, node.id);
  else if (id === "parent-select" && node) connectBlock(node.id, value || null, null, null, {replace:true});
  else if (id === "branch-edge" && node?.branch) {
    connectBlock(node.id, null, {...node.branch, edge:value}, null, {replace:true});
    byId(id)?.focus();
  } else if (node?.branch && ["branch-side", "branch-segment"].includes(id)) {
    const key = id.slice(7);
    updateNode(node.id, {branch:{...node.branch, [key]:value}});
    byId(id)?.focus();
  }
});

document.addEventListener("keydown", event => {
  if (event.isComposing || event.defaultPrevented || document.querySelector("dialog[open]")) return;
  if (event.key === "Escape") {
    if (!ui.viewer.hidden) showPreview(false);
    else if (!ui["node-menu"].hidden) closeNodeMenu(true);
    else if (drag) stopDrag({pointerId:drag.id}, true);
    else if (pending || mode !== "select") setMode("select");
    else selectBlock(null);
    return;
  }
  previewPlacementModifiers(event);
  if (event.target.matches("input, select, textarea, [contenteditable]")) return;
  if (!ui.viewer.hidden) return;
  const frameTarget = event.target.closest(".frame-hit");
  if (frameTarget && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    selectFrame(frameTarget.dataset.frame);
    return;
  }
  const box = event.target.closest("[data-box]")?.closest("[data-node]");
  if (box && mode === "select" && !event.metaKey && !event.ctrlKey && !event.altKey) {
    const id = box.dataset.node;
    if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
      event.preventDefault();
      const bounds = box.getBoundingClientRect();
      openNodeMenu(box, bounds.left + 10, bounds.bottom + 5);
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      renameOnCanvas(event.target);
      return;
    }
    const direction = {ArrowUp:"top", ArrowRight:"right", ArrowDown:"bottom", ArrowLeft:"left"}[event.key];
    if (direction) {
      event.preventDefault();
      const position = drawing.boxes.get(id);
      const delta = outward[direction];
      pinBlock(id, point(position.x - drawing.origin.x + delta.x * GRID_SIZE, position.y - drawing.origin.y + delta.y * GRID_SIZE));
      return;
    }
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    undoRedo(!event.shiftKey);
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") {
    event.preventDefault();
    undoRedo(false);
  } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
    const keys = {v:"select", c:"connect", b:"branch", f:"frame"};
    const tool = keys[event.key.toLowerCase()];
    if (tool) setMode(tool);
    if (event.key === "Backspace" || event.key === "Delete") {
      if (selectedFrame) {
        event.preventDefault();
        removeFrame();
      } else if (chosenWire) {
        event.preventDefault();
        cutWire();
      } else if (selected) {
        event.preventDefault();
        removeBlock(selected);
      }
    }
  }
});

document.addEventListener("keyup", previewPlacementModifiers);

render();
save();
if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => { if (autoFit && ui.viewer.hidden) fit(); }).observe(ui.viewport);
