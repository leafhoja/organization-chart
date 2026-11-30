"use strict";
const GRID_SIZE = 24;
const BRANCH_SNAP = 10;
const BOX_WIDTH = 144;
const BOX_HEIGHT = 53;
const COLUMN_GAP = 48;
const LEVEL_GAP = 63;
const PADDING = GRID_SIZE;
const STORE_KEY = "soshikizu-editor.v1";
const ports = {top:"上", right:"右", bottom:"下", left:"左"};
const segments = {stem:"親側の線", bar:"中央の線", tail:"子側の線"};
const defaultConnection = {childPort:"top", parentPort:"bottom"};
const hints = {
  select:"箱をドラッグして移動。辺の丸から線をつなげます。",
  connect:"辺の丸で接続位置を選べます。上下に向かい合う丸はどちらからでもつなげます。",
  branch:"線をクリックして、分岐ブロックを追加できます。"
};

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  "header", "editor", "viewport", "world", "diagram", "wires", "boxes", "empty", "cut-wire", "wire-grips",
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
    ]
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

function normalize(raw) {
  if (!raw || typeof raw.title !== "string" || !Array.isArray(raw.nodes)) throw new Error("Invalid chart");
  const nodes = raw.nodes.map(node => {
    if (!node || typeof node.id !== "string" || !/^[\w-]+$/.test(node.id) || typeof node.label !== "string") throw new Error("Invalid block");
    const branch = node.branch;
    const position = Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y)
      ? {x:snap(node.position.x), y:snap(node.position.y)} : null;
    const connection = node.connection ? {
      childPort:Object.hasOwn(ports, node.connection.childPort) ? node.connection.childPort : defaultConnection.childPort,
      parentPort:Object.hasOwn(ports, node.connection.parentPort) ? node.connection.parentPort : defaultConnection.parentPort
    } : null;
    return {
      id:node.id, label:node.label.trim().slice(0, 100) || "ブロック",
      detail:typeof node.detail === "string" ? node.detail : "",
      parent:typeof node.parent === "string" ? node.parent : null,
      position,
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
  return {title:raw.title.trim().slice(0, 100) || "組織図", nodes};
}

function loadGraph() {
  try {
    const stored = localStorage.getItem(STORE_KEY);
    if (stored) return normalize(JSON.parse(stored));
  } catch {
    // The editor remains usable if local storage is unavailable.
  }
  return sample();
}

const measure = document.createElement("canvas").getContext("2d");
measure.font = '650 14px -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans JP", Meiryo, sans-serif';
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ja", {granularity:"grapheme"}) : null;

function wrap(label) {
  const lines = [];
  for (const paragraph of label.split(/\r?\n/)) {
    let line = "";
    const characters = graphemes ? Array.from(graphemes.segment(paragraph), item => item.segment) : Array.from(paragraph);
    for (const character of characters) {
      if (line && measure.measureText(line + character).width > BOX_WIDTH - 22) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
    lines.push(line);
  }
  return lines;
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

function branchGeometry(edge, box, config, obstacles) {
  const start = branchPoint(edge, config.segment, config.at);
  const end = portAt(box, config.port);
  const aligned = point(start.x, end.y);
  const outwardX = outward[config.port].x;
  if (outwardX * (start.x - end.x) > 0 && Math.abs(start.y - end.y) <= BRANCH_SNAP) {
    const zone = branchZone(edge, config.segment);
    const onStem = start.y === end.y || zone.slice(1).some((b, i) => {
      const a = zone[i];
      return a.x === aligned.x && b.x === aligned.x && aligned.y > Math.min(a.y, b.y) && aligned.y < Math.max(a.y, b.y);
    });
    if (onStem && segmentClear(aligned, end, obstacles.filter(other => other !== box))) {
      return {start:aligned, points:[aligned, end]};
    }
  }
  return {start, points:routeBranch(start, box, config, obstacles)};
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

function layout(graph, frame = null) {
  const children = new Map(graph.nodes.map(node => [node.id, []]));
  const roots = graph.nodes.filter(node => !node.parent && !node.branch);
  for (const node of graph.nodes) if (node.parent) children.get(node.parent).push(node);
  const labels = new Map(graph.nodes.map(node => [node.id, wrap(node.label)]));
  const heights = new Map(graph.nodes.map(node => [node.id, Math.max(BOX_HEIGHT, labels.get(node.id).length * 18 + 16)]));
  const step = Math.ceil((Math.max(BOX_HEIGHT, ...heights.values()) + LEVEL_GAP) / GRID_SIZE) * GRID_SIZE;
  const widths = new Map();
  const boxes = new Map();
  const edges = new Map();
  const branches = [];

  function getWidth(node) {
    if (!widths.has(node.id)) {
      const kids = children.get(node.id);
      const sum = kids.reduce((width, child) => width + getWidth(child), Math.max(0, kids.length - 1) * COLUMN_GAP);
      widths.set(node.id, Math.max(BOX_WIDTH, sum));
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
    const box = {id:node.id, x:snap(center - BOX_WIDTH / 2), y:top, width:BOX_WIDTH, height:heights.get(node.id), depth};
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

  const pinned = graph.nodes.filter(node => node.position);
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
  const obstacles = Array.from(boxes.values());
  edges.clear();
  for (const [id, kids] of children) {
    if (!kids.length) continue;
    const parent = boxes.get(id);
    const busY = sharedBusY(parent, kids.map(child => boxes.get(child.id)));
    for (const child of kids) {
      edges.set(child.id, routedEdge(parent, boxes.get(child.id), busY, child.connection, obstacles));
    }
  }
  for (const node of graph.nodes.filter(node => node.branch)) {
    const config = node.branch;
    branches.push({id:node.id, ...branchGeometry(edges.get(config.edge), boxes.get(node.id), config, obstacles)});
  }
  const points = [
    ...Array.from(boxes.values(), box => [point(box.x, box.y), point(box.x + box.width, box.y + box.height)]).flat(),
    ...Array.from(edges.values()).flatMap(edge => edge.points),
    ...branches.flatMap(branch => branch.points)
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
let graph = loadGraph();
let selected = graph.nodes.find(node => node.id === "board")?.id ?? graph.nodes[0]?.id ?? null;
let drawing;
let nodes;
let mode = "select";
let pending = null;
let pendingPort = null;
let chosenWire = null;
let wireEdit = null;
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

function commit(next, {select = selected, keepFields = false, merge = null} = {}) {
  if (JSON.stringify(next) !== JSON.stringify(graph)) {
    if (!merge || mergeControl !== merge) {
      undo.push({graph, selected});
      if (undo.length > 80) undo.shift();
    }
    mergeControl = merge;
    redo = [];
    graph = next;
    save();
  }
  selected = select;
  render({keepFields});
}

function undoRedo(back) {
  const from = back ? undo : redo;
  const to = back ? redo : undo;
  if (!from.length) return;
  to.push({graph, selected});
  ({graph, selected} = from.pop());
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

function getNewNode(label, parent = null, branch = null) {
  const id = "b-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
  return {id, label, detail:"", parent, branch};
}

function clearInactiveEdges(nextNodes) {
  const byId = new Map(nextNodes.map(node => [node.id, node]));
  return nextNodes.map(node => node.branch && !byId.get(node.branch.edge)?.parent ? {...node, branch:null} : node);
}

function addBlock(parent = null, branch = null) {
  const label = branch ? "新しい分岐" : graph.nodes.length ? (parent ? "下位ブロック" : "新しいブロック") : "最上位ブロック";
  const node = getNewNode(label, parent, branch);
  pending = null;
  setMode("select", false);
  commit({...graph, nodes:[...graph.nodes, node]}, {select:node.id});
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

function connectBlock(source, parent, branch = null, connection = null, {replace = false} = {}) {
  const problem = connectionProblem(source, parent, branch, replace);
  if (problem) {
    notify(problem);
    return false;
  }
  const nextNodes = graph.nodes.map(node => node.id === source ? {...node, parent, branch, connection:parent ? connection : null} : node);
  pending = null;
  setMode("select", false);
  commit({...graph, nodes:clearInactiveEdges(nextNodes)}, {select:source});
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
  commit({...graph, nodes:nextNodes}, {select:id});
  notify("線を切断しました。");
}

function setMode(next, redraw = true) {
  mode = next;
  pending = null;
  pendingPort = null;
  chosenWire = null;
  wireEdit = null;
  if (redraw) render();
}

function selectBlock(id) {
  chosenWire = null;
  wireEdit = null;
  selected = id;
  ui.viewport.dataset.mode = mode;
  ui.tree.innerHTML = treeContent();
  renderInspector();
  renderWires();
  renderWireControls();
  setHint();
  for (const box of ui.boxes.querySelectorAll("[data-node]")) {
    const active = box.dataset.node === id;
    const waiting = box.dataset.node === pending;
    box.classList.toggle("active", active);
    box.classList.toggle("pending", waiting);
    for (const port of box.querySelectorAll("[data-handle]")) {
      port.classList.remove("wire-choice", "snap-target");
      port.tabIndex = active || mode === "connect" ? 0 : -1;
      port.setAttribute("aria-pressed", waiting && port.dataset.handle === pendingPort);
    }
  }
}

function focusName() {
  const input = ui.properties.querySelector("#node-label");
  if (input && matchMedia("(min-width: 571px)").matches) {
    input.focus({preventScroll:true});
    input.select();
  }
}

function reveal(id) {
  const box = drawing.boxes.get(id);
  if (!box || autoFit) return;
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
  ui["inspector-type"].textContent = !node ? "" : node.branch ? "分岐" : node.parent ? "階層" : "最上位";
  if (!node) {
    ui.properties.innerHTML = '<p class="selected-tip">' + icon("info") + '図または構成一覧でブロックを選ぶと、名前やつながり方を編集できます。</p>';
    return;
  }
  const option = (value, label, current) =>
    '<option value="' + value + '"' + (value === current ? ' selected' : '') + '>' + escapeHTML(label) + '</option>';
  const parentOptions = graph.nodes.filter(item => !dependsOn(nodes, item.id, node.id)).map(item => option(item.id, item.label, node.parent));
  let fields = '<label class="field"><span>名前</span><input id="node-label" type="text" value="' +
    escapeHTML(node.label) + '" maxlength="100" autocomplete="off"></label>';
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

function renderWires(scene = drawing) {
  let visible = "";
  let targets = "";
  for (const edge of scene.edges.values()) {
    const line = pathD(edge.points);
    visible += '<path class="wire' + (chosenWire?.id === edge.id ? ' active-wire' : '') + '" data-line-id="' + edge.id + '" d="' + line + '"/>';
    targets += '<path class="wire-hit" data-edge="' + edge.id + '" d="' + line + '"/>';
  }
  for (const branch of scene.branches) {
    const active = branch.id === selected || chosenWire?.id === branch.id ? " active-wire" : "";
    visible += '<path class="wire branch-wire' + active + '" data-line-id="' + branch.id + '" d="' + pathD(branch.points) + '"/>' +
      '<circle class="junction" cx="' + branch.start.x + '" cy="' + branch.start.y + '" r="2.9"/>';
    targets += '<path class="wire-hit branch-hit" data-edge="' + branch.id + '" d="' + pathD(branch.points) + '"/>';
  }
  ui.wires.setAttribute("viewBox", "0 0 " + scene.width + " " + scene.height);
  ui.wires.setAttribute("width", scene.width);
  ui.wires.setAttribute("height", scene.height);
  ui.wires.innerHTML = visible + targets + '<path class="preview-wire" id="preview-wire" d=""/>';
}

function renderWireControls() {
  const line = chosenWire && (drawing.edges.get(chosenWire.id) || drawing.branches.find(item => item.id === chosenWire.id));
  const button = ui["cut-wire"];
  const grips = ui["wire-grips"];
  button.hidden = !line;
  grips.innerHTML = "";
  if (!line) return;
  button.style.left = chosenWire.point.x + "px";
  button.style.top = Math.max(35, chosenWire.point.y - 9) + "px";
  const ends = line.start
    ? [[line.start, "junction", "分岐点を移動"], [line.points.at(-1), "branch", "分岐先の接続位置を変更"]]
    : [[line.points[0], "parent", "上位ブロック側の接続位置を変更"], [line.points.at(-1), "child", "下位ブロック側の接続位置を変更"]];
  grips.innerHTML = ends.map(([position, side, label]) => '<button type="button" class="wire-grip" data-wire-end="' +
    side + '" style="left:' + position.x + 'px;top:' + position.y + 'px" title="' + label +
    '（クリックまたはドラッグ）" aria-label="' + label + '" aria-pressed="' + (wireEdit?.wireEnd === side) + '"></button>').join("");
}

function renderBoxes() {
  const wireNode = nodes.get(chosenWire?.id);
  ui.boxes.innerHTML = graph.nodes.map(node => {
    const box = drawing.boxes.get(node.id);
    if (!box) return "";
    const className = ["node", selected === node.id && "active", pending === node.id && "pending", !node.parent && !node.branch && "root"].filter(Boolean).join(" ");
    const wirePort = wireNode && (wireNode.id === node.id || wireNode.parent === node.id);
    const canTab = node.id === selected || mode === "connect" || wirePort || wireEdit?.wireEnd === "parent";
    const connectors = Object.entries(ports).map(([key, label]) =>
      '<button type="button" class="port port-' + key + (wirePort ? ' wire-choice' : '') + '" data-handle="' + key +
      '" aria-pressed="' + (pending === node.id && pendingPort === key) + '" aria-label="' +
      escapeHTML(node.label + "の" + label + "の接続点") + '" tabindex="' + (canTab ? "0" : "-1") + '"></button>'
    ).join("");
    return '<div class="' + className + '" data-node="' + node.id + '" style="left:' + box.x + 'px;top:' + box.y + 'px;width:' + box.width + 'px;height:' + box.height + 'px">' +
      '<button type="button" class="node-label" data-box aria-label="' + escapeHTML(node.label) + '" title="' + escapeHTML(node.label) + '">' +
      escapeHTML(drawing.labels.get(node.id).join("\n")) + '</button>' + connectors + '</div>';
  }).join("");
}

function resizeWorld() {
  ui.world.style.width = Math.ceil(drawing.width * zoom) + "px";
  ui.world.style.height = Math.ceil(drawing.height * zoom) + "px";
  ui.diagram.style.width = drawing.width + "px";
  ui.diagram.style.height = drawing.height + "px";
  ui.diagram.style.transform = "scale(" + zoom + ")";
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
  if (!drawing || !ui.viewport.clientWidth) return;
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
    pending ? "つなぎ先の丸や、分岐元の線を選んでください。" : hints[mode];
}

function render({keepFields = false} = {}) {
  closeNodeMenu();
  const active = document.activeElement;
  const treeFocus = active?.dataset.select;
  const nodeFocus = active?.hasAttribute("data-box") ? active.closest("[data-node]").dataset.node : null;
  nodes = indexNodes(graph);
  if (!nodes.has(selected)) selected = null;
  drawing = layout(graph);
  if (document.activeElement !== ui["project-title"]) ui["project-title"].value = graph.title;
  ui.count.textContent = graph.nodes.length + " ブロック";
  ui.tree.innerHTML = treeContent();
  ui.empty.hidden = !!graph.nodes.length;
  ui.world.hidden = !graph.nodes.length;
  ui.viewport.dataset.mode = wireEdit ? "connect" : mode;
  for (const tool of document.querySelectorAll(".tool[data-mode]")) {
    const active = tool.dataset.mode === mode;
    tool.classList.toggle("active", active);
    tool.setAttribute("aria-pressed", active);
  }
  setHint();
  for (const [action, list] of [["undo", undo], ["redo", redo]]) {
    document.querySelector('[data-action="' + action + '"]').disabled = !list.length;
  }
  if (!keepFields) renderInspector();
  renderWires();
  renderBoxes();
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

function clickPort(id, port) {
  if (mode !== "connect") {
    setMode("connect", false);
    pending = id;
    pendingPort = port;
    selected = id;
    render();
  } else pickBox(id, port);
}

function canMove(id, position) {
  const box = drawing.boxes.get(id);
  const moved = {...box, x:position.x + drawing.origin.x, y:position.y + drawing.origin.y};
  return Array.from(drawing.boxes.values()).every(other => other.id === id || !rectsOverlap(moved, other, 6));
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

function startDrag(event) {
  if (event.button !== 0 || drag) return;
  suppressDragClick = false;
  const wireEnd = event.target.closest("[data-wire-end]")?.dataset.wireEnd;
  if (wireEnd && chosenWire) {
    drag = {id:event.pointerId, source:chosenWire.id, wireEnd,
      client:point(event.clientX, event.clientY), capture:ui.viewport, moving:false};
    ui.viewport.setPointerCapture(event.pointerId);
    ui.viewport.dataset.mode = "connect";
    ui.viewport.dataset.rewiring = "true";
    event.preventDefault();
    return;
  }
  if (wireEdit) return;
  const handle = event.target.closest("[data-handle]");
  const body = mode === "select" && event.target.closest("[data-box]");
  const trigger = handle || body;
  if (!trigger) return;
  const source = trigger.closest("[data-node]").dataset.node;
  const box = drawing.boxes.get(source);
  const port = handle?.dataset.handle;
  drag = {
    id:event.pointerId, source, port,
    client:point(event.clientX, event.clientY),
    start:point(box.x - drawing.origin.x, box.y - drawing.origin.y),
    capture:handle ? ui.viewport : body,
    element:body ? body.closest("[data-node]") : null, moving:false
  };
  drag.capture.setPointerCapture(event.pointerId);
  if (handle) {
    ui.viewport.dataset.mode = "connect";
    event.preventDefault();
  }
}

function dragTarget(event) {
  const hover = document.elementFromPoint(event.clientX, event.clientY);
  const node = hover?.closest("[data-node]");
  const edge = hover?.closest("[data-edge]");
  let port = hover?.closest("[data-handle]")?.dataset.handle;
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

function dragPosition(event, gesture) {
  return point(snap(gesture.start.x + (event.clientX - gesture.client.x) / zoom),
    snap(gesture.start.y + (event.clientY - gesture.client.y) / zoom));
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
  ui.hint.textContent = valid ? "マス目に合わせて移動中" : "ほかのブロックと重なる位置には置けません。";
}

function wireEditHint(kind) {
  return kind === "junction" ? "移動先の線を選んでください。" :
    kind === "parent" ? "上位ブロック側の、つなぎたい辺の丸を選んでください。" :
    "同じ箱の、つなぎたい辺の丸を選んでください。";
}

function editWireEnd(kind) {
  if (!chosenWire) return;
  wireEdit = wireEdit?.wireEnd === kind ? null : {source:chosenWire.id, wireEnd:kind};
  render();
  if (wireEdit) ui["wire-grips"].querySelector('[data-wire-end="' + kind + '"]')?.focus({preventScroll:true});
}

function planBlockConnection(source, sourcePort, target, targetPort) {
  if (sourcePort === "bottom" && (!targetPort || targetPort === "top")) {
    const from = drawing.boxes.get(source);
    const to = drawing.boxes.get(target);
    if (to.y >= from.y + from.height) {
      return {source:target, parent:source, connection:defaultConnection};
    }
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
  return !!plan && connectBlock(plan.source, plan.parent, plan.branch, plan.connection, {replace:plan.replace});
}

function plannedWirePath(plan, obstacles) {
  const box = drawing.boxes.get(plan.source);
  if (plan.branch) {
    return branchGeometry(drawing.edges.get(plan.branch.edge), box, plan.branch, obstacles).points;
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
  const target = dragTarget(event);
  const plan = plannedWire(gesture, target, cursor);
  const problem = plan && connectionProblem(plan.source, plan.parent, plan.branch, plan.replace);
  const obstacles = Array.from(drawing.boxes.values());
  const path = problem ? [] : plan ? plannedWirePath(plan, obstacles) : looseWirePath(gesture, cursor, obstacles);
  byId("preview-wire").setAttribute("d", pathD(path));
  for (const element of ui.boxes.querySelectorAll(".snap-target")) element.classList.remove("snap-target");
  if (plan && !problem && target.node) {
    const side = plan.branch?.port || (target.node.dataset.node === plan.parent ? plan.connection.parentPort : plan.connection.childPort);
    target.node.querySelector?.('[data-handle="' + side + '"]')?.classList.add("snap-target");
  }
  if (gesture.wireEnd) {
    ui.wires.querySelector('[data-line-id="' + gesture.source + '"]')?.classList.toggle("wire-being-edited", !problem && !!path.length);
  }
  const horizontalBranch = plan?.branch && path.length === 2 && path[0].y === path[1].y;
  ui.hint.textContent = problem || (horizontalBranch ? "水平にそろいました。" : plan ? (gesture.wireEnd ? "ここで接続位置を変更できます。" :
    plan.branch ? "ここで離すと、線から分岐します。" : "ここで離すと、ブロックがつながります。") :
    gesture.wireEnd ? wireEditHint(gesture.wireEnd) : "つなぎ先のブロックか分岐元の線までドラッグ。");
}

function moveDrag(event) {
  if (!drag) {
    if (wireEdit) previewWire(wireEdit, event);
    else if (mode === "connect" && pending && pendingPort) previewWire({source:pending, port:pendingPort}, event);
    return;
  }
  if (drag.id !== event.pointerId) return;
  if (!drag.moving && Math.hypot(event.clientX - drag.client.x, event.clientY - drag.client.y) < 5) return;
  drag.moving = true;
  if (drag.wireEnd || drag.port) return previewWire(drag, event);
  ui.viewport.dataset.moving = "true";
  chosenWire = null;
  ui["cut-wire"].hidden = true;
  ui["wire-grips"].innerHTML = "";
  drag.element.classList.add("moving");
  previewPosition(dragPosition(event, drag));
}

function stopDrag(event, canceled = false) {
  if (!drag || drag.id !== event.pointerId) return;
  const gesture = drag;
  const {source, port, moving, capture, wireEnd} = gesture;
  const target = !canceled && (port || wireEnd) ? dragTarget(event) : {};
  drag = null;
  suppressDragClick = !canceled && (moving || !!port || !!wireEnd);
  delete ui.viewport.dataset.moving;
  delete ui.viewport.dataset.rewiring;
  if (capture.hasPointerCapture(event.pointerId)) capture.releasePointerCapture(event.pointerId);
  if (canceled) return render();
  if (wireEnd) {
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
    return pinBlock(source, dragPosition(event, gesture));
  }
  ui.viewport.dataset.mode = mode;
  if (!moving) {
    return clickPort(source, port);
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
  const edge = event.target.closest("[data-edge]");
  const node = event.target.closest("[data-node]");
  const grip = event.target.closest("[data-wire-end]");
  if (grip) {
    editWireEnd(grip.dataset.wireEnd);
    return;
  }
  if (wireEdit) {
    const target = event.detail === 0 ? {node, edge, port:event.target.closest("[data-handle]")?.dataset.handle} : dragTarget(event);
    if (node || edge) {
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
    selected = null;
    wireEdit = null;
    chosenWire = {id:edge.dataset.edge, point:eventPoint(event)};
    render();
    return;
  }
  if (node && event.target.closest("[data-box]")) {
    if (mode === "branch" && event.detail === 0 && drawing.edges.has(node.dataset.node)) {
      const anchor = drawing.edges.get(node.dataset.node);
      applyBranch(anchor.id, branchPoint(anchor, "stem", 0.85));
    } else pickBox(node.dataset.node);
    return;
  }
  if (node && event.target.closest("[data-handle]") && event.detail === 0) {
    clickPort(node.dataset.node, event.target.closest("[data-handle]").dataset.handle);
    return;
  }
  if (event.target === ui.viewport || !event.target.closest("button, input") && (selected || pending || chosenWire)) {
    pending = null;
    pendingPort = null;
    selectBlock(null);
  }
});

function renameOnCanvas(label) {
  const container = label.closest("[data-node]");
  const id = container.dataset.node;
  const input = document.createElement("input");
  input.className = "inline-name";
  input.maxLength = 100;
  input.value = nodes.get(id).label;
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

function chartSVG() {
  const lines = [...drawing.edges.values(), ...drawing.branches].map(line =>
    '<path d="' + pathD(line.points) + '"/>'
  ).join("");
  const dots = drawing.branches.map(({start}) =>
    '<circle cx="' + start.x + '" cy="' + start.y + '" r="2.8" fill="#444"/>'
  ).join("");
  const boxes = graph.nodes.map(node => {
    const box = drawing.boxes.get(node.id);
    if (!box) return "";
    const {x, y, width, height} = box;
    const label = drawing.labels.get(node.id);
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    const text = label.map((line, i) =>
      '<tspan x="' + centerX + '" y="' + (centerY + (i - (label.length - 1) / 2) * 18) + '">' + escapeHTML(line) + '</tspan>'
    ).join("");
    return '<a class="role-link" data-role-id="' + node.id + '" href="#detail-' + node.id + '" aria-label="' + escapeHTML(node.label + 'の詳細') +
      '"><rect x="' + x + '" y="' + y + '" width="' + width + '" height="' + height +
      '" rx="7" fill="white" stroke="#777"/><text text-anchor="middle" dominant-baseline="central">' + text + '</text></a>';
  }).join("");
  return '<svg xmlns="http://www.w3.org/2000/svg" role="group" aria-label="' + escapeHTML(graph.title) + '" width="' + drawing.width + '" height="' + drawing.height +
    '" viewBox="0 0 ' + drawing.width + ' ' + drawing.height + '"><title>' + escapeHTML(graph.title) +
    '</title><g fill="none" stroke="#444" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round">' + lines +
    '</g>' + dots + '<g fill="#222" font-size="14" font-weight="600">' + boxes + '</g></svg>';
}

function showPreview(show) {
  ui.header.hidden = show;
  ui.editor.hidden = show;
  ui.viewer.hidden = !show;
  if (show) {
    ui["view-title"].textContent = graph.title;
    ui["view-help"].hidden = !graph.nodes.length;
    ui["view-chart"].style.setProperty("--chart-width", drawing.width + "px");
    ui["view-chart"].style.setProperty("--min-chart-width", Math.round(drawing.width * 0.67) + "px");
    ui["view-chart"].innerHTML = graph.nodes.length ? chartSVG() : "<p>ブロックがありません。</p>";
    ui.viewer.querySelector('[data-action="download"]').disabled = !graph.nodes.length;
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
  const details = graph.nodes.map(node => '<section class="role-detail" id="detail-' + node.id + '">' +
    '<a class="close" href="#chart">閉じる</a><h2>' + escapeHTML(node.label) + '</h2><p>' +
    escapeHTML(node.detail.trim() || "詳細は未入力です。") + '</p></section>').join("");
  const html = '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + '</title><style>' +
    ':root{font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",Meiryo,sans-serif;color:#222;background:#f6f6f6}' +
    'body{margin:0;padding:18px}main{max-width:1200px;margin:auto;padding:24px;background:white;border:1px solid #ddd;border-radius:10px}' +
    'h1{text-align:center;font-size:clamp(21px,3vw,29px);margin:5px 0 18px;overflow-wrap:anywhere}.chart{overflow:auto}' +
    '.view-help{text-align:center;font-size:13px;color:#626262}' +
    'svg{display:block;margin:auto;max-width:100%;min-width:' + Math.round(drawing.width * 0.67) +
    'px;height:auto}.role-link:hover rect,.role-link:focus rect{fill:#eaeaea;stroke:#222;stroke-width:1.6}' +
    '.role-detail{display:none;max-width:700px;margin:16px auto;padding:16px;border:1px solid #ddd;border-radius:8px;overflow-wrap:anywhere}' +
    '.role-detail:target{display:block}.role-detail h2{margin:0 0 8px;font-size:18px}.role-detail p{white-space:pre-wrap;margin:0;line-height:1.65}.close{float:right;color:#444;font-size:14px}' +
    '@media print{body,main{background:white;padding:0}main{border:0}.chart{overflow:visible}svg{min-width:0}.close,.view-help{display:none}}' +
    '</style><main><h1>' + title + '</h1><p class="view-help">ブロックをクリックすると詳細が開きます。</p><div class="chart" id="chart">' +
    chartSVG() + '</div>' + details + '</main></html>';
  download(html, "html", "text/html");
}

function requestReplace(next, title) {
  const replace = () => {
    autoFit = true;
    setMode("select", false);
    commit(next, {select:next.nodes.find(node => node.id === "board")?.id || next.nodes[0]?.id || null});
  };
  if (!graph.nodes.length) return replace();
  const dialog = ui.confirm;
  ui["confirm-title"].textContent = title;
  ui["confirm-body"].textContent = "いまの組織図を置き換えます。「元に戻す」で直前の組織図に戻せます。";
  dialog.returnValue = "";
  dialog.addEventListener("close", () => { if (dialog.returnValue === "ok") replace(); }, {once:true});
  dialog.showModal();
}

const actions = {
  add:() => addBlock(),
  child:() => { if (selected) addBlock(selected); },
  delete:() => { if (selected) removeBlock(selected); },
  disconnect:() => { if (selected) connectBlock(selected, null); },
  "cut-wire":cutWire,
  "auto-position":() => { if (selected) updateNode(selected, {position:null}); },
  undo:() => undoRedo(true),
  redo:() => undoRedo(false),
  "zoom-out":() => zoomBy(-0.15),
  "zoom-in":() => zoomBy(0.15),
  fit,
  help:() => ui.help.showModal(),
  new:() => requestReplace({title:"無題の組織図", nodes:[]}, "新しい組織図を作成"),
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
  } else if (control.id === "node-label" && node) {
    updateNode(node.id, {label:control.value.trim() || "ブロック"}, {keepFields:true, merge:control});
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
  else if (id === "node-label" && node) event.target.value = node.label;
  else if (id === "parent-select" && node) connectBlock(node.id, value || null, null, null, {replace:true});
  else if (node?.branch && ["branch-edge", "branch-side", "branch-segment"].includes(id)) {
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
  if (event.target.matches("input, select, textarea, [contenteditable]")) return;
  if (!ui.viewer.hidden) return;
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
    const keys = {v:"select", c:"connect", b:"branch"};
    const tool = keys[event.key.toLowerCase()];
    if (tool) setMode(tool);
    if (event.key === "Backspace" || event.key === "Delete") {
      if (chosenWire) {
        event.preventDefault();
        cutWire();
      } else if (selected) {
        event.preventDefault();
        removeBlock(selected);
      }
    }
  }
});

render();
save();
if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => { if (autoFit && ui.viewer.hidden) fit(); }).observe(ui.viewport);
