import { universeFocus } from "./star-universe-layout.mjs";
import { LIBRARIES } from "./vocabulary.mjs";

function createGlowTexture(THREE) {
  const size = 64;
  const offscreen = document.createElement("canvas");
  offscreen.width = size;
  offscreen.height = size;
  const ctx = offscreen.getContext("2d");
  if (!ctx) return null;
  const half = size / 2;
  const gradient = ctx.createRadialGradient(half, half, 1, half, half, half);
  gradient.addColorStop(0, "rgba(255, 255, 255, 0.95)");
  gradient.addColorStop(0.28, "rgba(255, 255, 255, 0.42)");
  gradient.addColorStop(0.62, "rgba(255, 255, 255, 0.10)");
  gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(offscreen);
  texture.needsUpdate = true;
  return texture;
}

function createAmbientStarfield(THREE, count = 320) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const palette = [
    new THREE.Color("#a8d6e6"),
    new THREE.Color("#cbe8dd"),
    new THREE.Color("#e8dfc8"),
    new THREE.Color("#8ab4c9")
  ];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) / count;
    const y = 1 - 2 * t;
    const radial = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const radius = 155 + ((i * 53) % 165);
    positions[i * 3] = Math.cos(theta) * radial * radius;
    positions[i * 3 + 1] = y * radius;
    positions[i * 3 + 2] = Math.sin(theta) * radial * radius;
    const c = palette[i % palette.length];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({
    size: 1.35,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.42,
    depthWrite: false
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return { points, geometry, material };
}

async function createStarUniverse({ canvas, labels, stage, onSelect, onToggle, onMember, onPair, onFailure, onAutoRotate }) {
  const [THREE, { OrbitControls }] = await Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")]);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#091d26");
  scene.fog = new THREE.FogExp2("#091d26", 0.0022);
  const ambientField = createAmbientStarfield(THREE, 320);
  scene.add(ambientField.points);

  const camera = new THREE.PerspectiveCamera(45, 1, .08, 1400);
  camera.position.set(0, 10, 56);
  const controls = new OrbitControls(camera, canvas);
  controls.minDistance = 2; controls.maxDistance = 350; controls.autoRotateSpeed = .45; controls.enablePan = true;
  controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;

  const nodeGeometry = new THREE.SphereGeometry(.23, 18, 12), memberGeometry = new THREE.SphereGeometry(.12, 12, 8);
  const meshes = new Map(), members = new Map();
  const baseMaterial = new THREE.MeshBasicMaterial({ color: "#95b2be" });
  const selectedMaterial = new THREE.MeshBasicMaterial({ color: "#b6f7da" });
  const neighborMaterial = new THREE.MeshBasicMaterial({ color: "#8bd0bc" });
  const memberMaterial = new THREE.MeshBasicMaterial({ color: "#bdd7e5" });
  const memberLineMaterial = new THREE.LineBasicMaterial({ color: "#8ba8b3", transparent: true, opacity: .28, depthWrite: false });

  const glowTexture = createGlowTexture(THREE);
  const haloMaterials = glowTexture ? {
    base: new THREE.SpriteMaterial({ map: glowTexture, color: "#7aa6b8", transparent: true, opacity: .38, depthWrite: false, blending: THREE.AdditiveBlending }),
    neighbor: new THREE.SpriteMaterial({ map: glowTexture, color: "#84d2be", transparent: true, opacity: .62, depthWrite: false, blending: THREE.AdditiveBlending }),
    selected: new THREE.SpriteMaterial({ map: glowTexture, color: "#a5f2ce", transparent: true, opacity: .88, depthWrite: false, blending: THREE.AdditiveBlending })
  } : null;

  const edgeMaterialPool = new Map();
  function edgeMaterialFor(color, highlighted) {
    const key = `${color}|${highlighted ? 1 : 0}`;
    let material = edgeMaterialPool.get(key);
    if (!material) {
      material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: highlighted ? .92 : .24, depthWrite: false });
      edgeMaterialPool.set(key, material);
    }
    return material;
  }

  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(), projection = new THREE.Vector3();
  const tmpRight = new THREE.Vector3(), tmpUp = new THREE.Vector3(), tmpDir = new THREE.Vector3(), tmpDelta = new THREE.Vector3(), tmpMid = new THREE.Vector3(), tmpStart = new THREE.Vector3(), tmpEnd = new THREE.Vector3();
  raycaster.params.Line.threshold = .2;

  let graphId = null, graph = null, entryById = new Map(), focus = null, selected = new Set(), expanded = new Set(), edges = [], activePair = null;
  let active = false, disposed = false, lost = false, frameId = 0, modelTween = null, cameraTween = null, beforeFocus = null, focusKey = "", selectionKey = "";
  let previousTime = 0, changingCamera = false, automatic = false, hasPose = false;
  let stageWidth = 1, stageHeight = 1;
  const pointers = new Map(); let dragged = false, pinch = false;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const vec = value => new THREE.Vector3().fromArray(value);
  const duration = () => reducedMotion.matches ? 0 : 800;
  const smooth = value => value * value * (3 - 2 * value);
  const queue = () => { if (active && !disposed && !lost && !document.hidden && !frameId) frameId = requestAnimationFrame(tick); };
  const pairId = (a, b) => JSON.stringify([a, b].sort());
  const textButton = (name, className, action) => {
    const button = document.createElement("button"); button.type = "button"; button.className = className; button.textContent = name;
    button.addEventListener("click", event => { event.stopPropagation(); action(); }); return button;
  };
  function ensureMeasuredWidths() {
    for (const node of meshes.values()) {
      if (node.measuredWidth == null && !node.label.hidden) {
        const w = node.label.offsetWidth;
        if (w > 0) node.measuredWidth = w;
      }
    }
    for (const node of members.values()) {
      if (node.measuredWidth == null && !node.label.hidden) {
        const w = node.label.offsetWidth;
        if (w > 0) node.measuredWidth = w;
      }
    }
  }
  function clearEdges() {
    for (const edge of edges) { scene.remove(edge.line); edge.line.geometry.dispose(); edge.label?.remove(); }
    edges = [];
  }
  function endpoint(entryId) {
    const entry = entryById.get(entryId);
    return expanded.has(entry.groupId) ? members.get(entryId).mesh.position : meshes.get(entry.groupId).mesh.position;
  }
  function addEdge(fromId, toId, linkIds, typeId, color) {
    const a = entryById.get(fromId), b = entryById.get(toId), pair = pairId(a.groupId, b.groupId);
    const highlighted = linkIds.some(id => focus.highlighted.includes(id)) || activePair === pair;
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(geometry, edgeMaterialFor(color, highlighted)); line.userData = { pair, linkIds };
    line.frustumCulled = false; scene.add(line);
    let label = null;
    if (linkIds.length > 1) {
      label = textButton(String(linkIds.length), "universe-edge-count", () => onPair(pair));
      label.setAttribute("aria-label", `${linkIds.length} 条群间具体关系，点击查看`); labels.append(label);
    }
    edges.push({ line, fromId, toId, linkIds, pair, label, highlighted });
  }
  function setData(state) {
    if (disposed || lost) return;
    const newGraph = graphId !== state.graphId, oldHasSelection = selected.size > 0;
    graphId = state.graphId; graph = state.graph; entryById = new Map(graph.entries.map(entry => [entry.id, entry]));
    selected = new Set(state.selected); expanded = new Set(state.expanded); activePair = state.activePair;
    focus = universeFocus(graph, state.visibleLinks, state.selected, state.basePositions);
    if (newGraph) { beforeFocus = null; hasPose = false; modelTween = null; cameraTween = null; focusKey = ""; selectionKey = ""; }
    const ids = new Set(graph.groups.map(group => group.id));
    for (const [id, node] of meshes) if (!ids.has(id)) { scene.remove(node.mesh); node.label.remove(); meshes.delete(id); }
    const neighborSet = new Set(focus.neighbors);
    for (const group of graph.groups) {
      if (!meshes.has(group.id)) {
        const mesh = new THREE.Mesh(nodeGeometry, baseMaterial); mesh.position.fromArray(focus.base[group.id]); mesh.userData = { groupId: group.id };
        let halo = null;
        if (haloMaterials) {
          halo = new THREE.Sprite(haloMaterials.base);
          halo.scale.setScalar(1.35);
          mesh.add(halo);
        }
        scene.add(mesh);
        const label = document.createElement("div"); label.className = "universe-group-label"; label.dataset.universeGroup = group.id;
        const name = textButton(group.word, "universe-word", () => onSelect(group.id)); name.title = group.word;
        const toggle = textButton("＋", "universe-toggle", () => onToggle(group.id));
        label.append(name, toggle); labels.append(label);
        meshes.set(group.id, { mesh, halo, label, name, toggle, measuredWidth: null });
      }
      const node = meshes.get(group.id), picked = selected.has(group.id), related = neighborSet.has(group.id);
      node.mesh.material = picked ? selectedMaterial : related ? neighborMaterial : baseMaterial;
      node.mesh.scale.setScalar(picked ? 1.6 : related ? 1.15 : 1);
      if (node.halo && haloMaterials) {
        node.halo.material = picked ? haloMaterials.selected : related ? haloMaterials.neighbor : haloMaterials.base;
        node.halo.scale.setScalar(picked ? 1.85 : related ? 1.5 : 1.25);
      }
      node.label.classList.toggle("is-selected", picked);
      if (node.name.textContent !== group.word) { node.name.textContent = group.word; node.measuredWidth = null; }
      node.name.setAttribute("aria-pressed", String(picked));
      node.toggle.textContent = expanded.has(group.id) ? "−" : "＋"; node.toggle.setAttribute("aria-label", `${expanded.has(group.id) ? "收起" : "展开"}${group.word}的成员`); node.toggle.setAttribute("aria-expanded", String(expanded.has(group.id)));
    }
    for (const member of members.values()) { scene.remove(member.mesh, member.stem); member.stem.geometry.dispose(); member.label.remove(); } members.clear();
    for (const group of graph.groups.filter(item => expanded.has(item.id))) {
      const entries = graph.entries.filter(entry => entry.groupId === group.id).sort((a, b) => a.source.localeCompare(b.source));
      entries.forEach((entry, index) => {
        const mesh = new THREE.Mesh(memberGeometry, memberMaterial); mesh.userData = { entryId: entry.id }; scene.add(mesh);
        const label = textButton(LIBRARIES[entry.source].label, "universe-member-label", () => onMember(entry.id));
        label.setAttribute("aria-label", `${LIBRARIES[entry.source].label} ${entry.snapshot.word} 的具体词条详情`);
        label.dataset.universeEntry = entry.id; label.title = `${entry.snapshot.word} · ${LIBRARIES[entry.source].label}：` + entry.snapshot.translations.map(item => `${item.type} ${item.translation}`.trim()).join("；"); labels.append(label);
        const stemGeometry = new THREE.BufferGeometry(); stemGeometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(6), 3));
        const stem = new THREE.Line(stemGeometry, memberLineMaterial); stem.frustumCulled = false; scene.add(stem);
        members.set(entry.id, { mesh, label, stem, groupId: group.id, index, count: entries.length, measuredWidth: null });
      });
    }
    clearEdges();
    const grouped = new Map();
    for (const link of state.visibleLinks) {
      const a = entryById.get(link.fromId).groupId, b = entryById.get(link.toId).groupId, key = pairId(a, b);
      if (!expanded.has(a) && !expanded.has(b)) {
        if (!grouped.has(key)) grouped.set(key, []); grouped.get(key).push(link);
      } else addEdge(link.fromId, link.toId, [link.id], link.typeId, state.colorFor(link.typeId));
    }
    for (const links of grouped.values()) addEdge(links[0].fromId, links[0].toId, links.map(link => link.id), links[0].typeId, state.colorFor(links[0].typeId));
    const nextFocusKey = JSON.stringify([graphId, focus.selected, focus.neighbors, [...meshes.keys()].map(id => [id, focus.base[id]])]), nextSelection = JSON.stringify(focus.selected);
    if (nextFocusKey !== focusKey) {
      const starts = Object.fromEntries([...meshes].map(([id, node]) => [id, node.mesh.position.toArray()]));
      modelTween = { starts, ends: focus.positions, start: performance.now(), duration: hasPose ? duration() : 0 };
      if (selected.size) {
        if (!oldHasSelection || !beforeFocus) beforeFocus = { position: camera.position.clone(), target: controls.target.clone() };
        focusCamera(nextSelection !== selectionKey);
      } else if (beforeFocus) { moveCamera(beforeFocus.position, beforeFocus.target); beforeFocus = null; }
      focusKey = nextFocusKey; selectionKey = nextSelection;
    }
    if (!hasPose && graph.groups.length) { hasPose = true; if (!selected.size) fitAll(false); }
    canvas.dataset.groups = String(meshes.size); canvas.dataset.members = String(members.size); canvas.dataset.edges = String(edges.length);
    canvas.dataset.pending = "true";
    canvas.dataset.animating = String(!!modelTween || !!cameraTween);
    canvas.dataset.edgeEndpoints = JSON.stringify(edges.map(edge => ({ from: edge.fromId, to: edge.toId, fromExpanded: expanded.has(entryById.get(edge.fromId).groupId), toExpanded: expanded.has(entryById.get(edge.toId).groupId) })));
    canvas.dataset.selected = JSON.stringify(focus.selected); canvas.dataset.neighbors = JSON.stringify(focus.neighbors); canvas.dataset.highlighted = JSON.stringify(focus.highlighted);
    queue();
  }
  function moveCamera(position, target, animate = true) {
    canvas.dataset.animating = "true"; canvas.dataset.cameraOwner = "animation";
    cameraTween = { position: camera.position.clone(), target: controls.target.clone(), endPosition: position.clone(), endTarget: target.clone(), start: performance.now(), duration: animate ? duration() : 0 };
    queue();
  }
  function bounds(ids, targetPositions = false) {
    const points = ids.map(id => targetPositions ? vec(focus.positions[id]) : meshes.get(id)?.mesh.position).filter(Boolean);
    if (!points.length) return { center: new THREE.Vector3(), radius: 5 };
    const box = new THREE.Box3().setFromPoints(points), center = box.getCenter(new THREE.Vector3());
    return { center, radius: Math.max(2, ...points.map(point => point.distanceTo(center))) + (expanded.size ? 2.6 : .8) };
  }
  function viewingDistance(radius) {
    const half = THREE.MathUtils.degToRad(camera.fov / 2), limit = Math.min(half, Math.atan(Math.tan(half) * camera.aspect));
    return Math.max(7, radius / Math.sin(Math.max(.06, limit)) * 1.13);
  }
  function focusCamera(rotate) {
    const { center, radius } = bounds([...focus.selected, ...focus.neighbors], true), direction = camera.position.clone().sub(controls.target).normalize();
    if (rotate) direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), .24);
    moveCamera(center.clone().addScaledVector(direction, viewingDistance(radius)), center);
  }
  function fitAll(animate = true, resetDirection = false) {
    if (!graph) return;
    const { center, radius } = bounds(graph.groups.map(group => group.id), true);
    const direction = resetDirection ? new THREE.Vector3(0, .18, 1).normalize() : camera.position.clone().sub(controls.target).normalize();
    moveCamera(center.clone().addScaledVector(direction, viewingDistance(radius)), center, animate);
  }
  function updateWorld(now) {
    if (modelTween) {
      const progress = modelTween.duration ? Math.min(1, (now - modelTween.start) / modelTween.duration) : 1, alpha = smooth(progress);
      for (const [id, node] of meshes) {
        tmpStart.fromArray(modelTween.starts[id] || focus.base[id]);
        tmpEnd.fromArray(modelTween.ends[id]);
        node.mesh.position.copy(tmpStart).lerp(tmpEnd, alpha);
      }
      if (progress === 1) modelTween = null;
    }
    tmpRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    tmpUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    camera.getWorldDirection(tmpDir);
    const pixelHeight = stageHeight, pixelWidth = stageWidth;
    const occupied = [];
    for (const parent of meshes.values()) {
      projection.copy(parent.mesh.position).project(camera);
      if (projection.z < -1 || projection.z > 1) continue;
      const x = (projection.x + 1) * pixelWidth / 2, y = (1 - projection.y) * pixelHeight / 2;
      occupied.push({ x: x + 8, y: y - 18, w: Math.max(70, parent.measuredWidth || 100) + 10, h: 36 });
    }
    // Sources are compact, but must never cover another selected word or its + button.
    const intersects = (a, b) => a.x < b.x + b.w + 5 && a.x + a.w + 5 > b.x && a.y < b.y + b.h + 5 && a.y + a.h + 5 > b.y;
    const byGroup = new Map();
    for (const member of members.values()) { if (!byGroup.has(member.groupId)) byGroup.set(member.groupId, []); byGroup.get(member.groupId).push(member); }
    for (const [groupId, rows] of byGroup) {
      const parent = meshes.get(groupId);
      projection.copy(parent.mesh.position).project(camera);
      const sx = (projection.x + 1) * pixelWidth / 2, sy = (1 - projection.y) * pixelHeight / 2;
      const depth = Math.max(.1, tmpDelta.copy(parent.mesh.position).sub(camera.position).dot(tmpDir));
      const pixelToWorld = 2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / pixelHeight;
      const labelWidth = Math.max(70, parent.measuredWidth || 100);
      const sourceWidth = Math.max(54, ...rows.map(row => row.measuredWidth || 60));
      const step = 34, totalHeight = rows.length * step;
      const candidates = [
        { x: sx + 12 + labelWidth + 14, y: sy - totalHeight / 2 },
        { x: sx - sourceWidth - 22, y: sy - totalHeight / 2 },
        { x: sx + 12, y: sy + 25 },
        { x: sx + 12, y: sy - totalHeight - 25 }
      ];
      const overflow = rect => Math.max(0, -rect.x) + Math.max(0, rect.x + rect.w - pixelWidth) + Math.max(0, -rect.y) + Math.max(0, rect.y + rect.h - pixelHeight);
      const score = rect => overflow(rect) * 20 + occupied.reduce((sum, other) => sum + (intersects(rect, other) ? 10000 : 0), 0) + Math.hypot(rect.x - sx, rect.y + rect.h / 2 - sy);
      const boxes = candidates.map(point => ({ ...point, w: sourceWidth + 12, h: totalHeight }));
      boxes.sort((a, b) => score(a) - score(b));
      const edgePad = pixelWidth < 640 ? 58 : 12;
      const box = boxes[0]; box.x = Math.max(edgePad, Math.min(pixelWidth - box.w - edgePad, box.x)); box.y = Math.max(24, Math.min(pixelHeight - box.h - 24, box.y)); occupied.push(box);
      rows.forEach((node, index) => {
        const shiftX = box.x - sx - 7, shiftY = box.y - sy + index * step + step / 2;
        node.mesh.position.copy(parent.mesh.position).addScaledVector(tmpRight, shiftX * pixelToWorld).addScaledVector(tmpUp, -shiftY * pixelToWorld);
        node.mesh.scale.setScalar(Math.max(.25, Math.min(4, 3.2 * pixelToWorld / .12)));
        const attribute = node.stem.geometry.getAttribute("position");
        attribute.setXYZ(0, parent.mesh.position.x, parent.mesh.position.y, parent.mesh.position.z);
        attribute.setXYZ(1, node.mesh.position.x, node.mesh.position.y, node.mesh.position.z); attribute.needsUpdate = true;
        node.label.dataset.offsetX = String(shiftX); node.label.dataset.offsetY = String(shiftY);
      });
    }
    for (const edge of edges) {
      const a = endpoint(edge.fromId), b = endpoint(edge.toId), attribute = edge.line.geometry.getAttribute("position");
      attribute.setXYZ(0, a.x, a.y, a.z); attribute.setXYZ(1, b.x, b.y, b.z); attribute.needsUpdate = true;
    }
  }
  function positionLabel(label, point, width, height) {
    projection.copy(point).project(camera);
    const visible = projection.z >= -1 && projection.z <= 1 && Math.abs(projection.x) <= 1.05 && Math.abs(projection.y) <= 1.05;
    label.hidden = !visible;
    const x = (projection.x + 1) * width / 2, y = (1 - projection.y) * height / 2;
    label.style.left = `${x}px`; label.style.top = `${y}px`;
    label.dataset.screenX = String(x); label.dataset.screenY = String(y);
    label.style.zIndex = String(Math.max(1, Math.round((1 - projection.z) * 100000)));
    return { x, y, visible, depth: projection.z };
  }
  function renderLabels() {
    const width = stageWidth, height = stageHeight, candidates = [];
    const neighborSet = new Set(focus.neighbors);
    for (const [id, node] of meshes) {
      const screen = positionLabel(node.label, node.mesh.position, width, height);
      node.label.dataset.worldPosition = JSON.stringify(node.mesh.position.toArray());
      node.label.dataset.basePosition = JSON.stringify(focus.base[id]);
      node.label.dataset.targetPosition = JSON.stringify(focus.positions[id]);
      node.label.dataset.focusRole = selected.has(id) ? "selected" : neighborSet.has(id) ? "neighbor" : "background";
      if (screen.visible) candidates.push({ ...screen, node, id, priority: selected.has(id) ? 2 : neighborSet.has(id) ? 1 : 0 });
    }
    // Labels yield using cached widths (no layout thrashing inside rAF); selected & neighbors take priority.
    const rectangles = [];
    candidates.sort((a, b) => b.priority - a.priority || a.depth - b.depth).forEach(item => {
      const rect = { x: item.x + 12, y: item.y - 16, w: Math.min(200, item.node.measuredWidth || 120), h: 32 };
      const overlaps = rectangles.some(other => rect.x < other.x + other.w + 7 && rect.x + rect.w + 7 > other.x && rect.y < other.y + other.h + 5 && rect.y + rect.h + 5 > other.y);
      if (overlaps && !selected.has(item.id)) item.node.label.hidden = true;
      else rectangles.push(rect);
    });
    for (const node of members.values()) positionLabel(node.label, node.mesh.position, width, height);
    for (const edge of edges) if (edge.label) {
      tmpMid.copy(endpoint(edge.fromId)).add(endpoint(edge.toId)).multiplyScalar(.5);
      positionLabel(edge.label, tmpMid, width, height);
    }
  }
  function tick(now) {
    frameId = 0; if (!active || disposed || lost || document.hidden) return;
    if (cameraTween) {
      const progress = cameraTween.duration ? Math.min(1, (now - cameraTween.start) / cameraTween.duration) : 1, alpha = smooth(progress);
      camera.position.copy(cameraTween.position).lerp(cameraTween.endPosition, alpha);
      controls.target.copy(cameraTween.target).lerp(cameraTween.endTarget, alpha);
      if (progress === 1) cameraTween = null;
    }
    changingCamera = true; controls.update(Math.min(.1, previousTime ? (now - previousTime) / 1000 : .016)); changingCamera = false; previousTime = now;
    if (graph) {
      ensureMeasuredWidths();
      updateWorld(now);
    }
    renderer.render(scene, camera);
    if (graph) renderLabels();
    canvas.dataset.pose = JSON.stringify({ position: camera.position.toArray(), target: controls.target.toArray() });
    canvas.dataset.pending = "false"; canvas.dataset.animating = String(!!modelTween || !!cameraTween); canvas.dataset.frames = String(Number(canvas.dataset.frames || 0) + 1);
    canvas.dataset.distance = String(camera.position.distanceTo(controls.target));
    if (modelTween || cameraTween || automatic) queue();
  }
  function resize() {
    stageWidth = Math.max(1, stage.clientWidth); stageHeight = Math.max(1, stage.clientHeight);
    for (const node of meshes.values()) node.measuredWidth = null;
    for (const node of members.values()) node.measuredWidth = null;
    camera.aspect = stageWidth / stageHeight; camera.updateProjectionMatrix(); renderer.setSize(stageWidth, stageHeight, false); queue();
  }
  function pick(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects([...meshes.values(), ...members.values()].map(node => node.mesh), false)[0];
    if (hit) return hit.object.userData;
    const line = raycaster.intersectObjects(edges.map(edge => edge.line), false)[0];
    return line?.object.userData || null;
  }
  function stopAutomatic() { automatic = false; controls.autoRotate = false; onAutoRotate(false); }
  function handleStart() { cameraTween = null; stopAutomatic(); canvas.dataset.cameraOwner = "user"; queue(); }
  function handleChange() { if (!changingCamera) queue(); }
  controls.addEventListener("start", handleStart); controls.addEventListener("change", handleChange);
  const pointerDown = event => {
    if (!pointers.size) { dragged = false; pinch = false; }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size > 1) { pinch = true; }
  };
  const pointerMove = event => {
    const first = pointers.get(event.pointerId);
    if (first && Math.hypot(event.clientX - first.x, event.clientY - first.y) > 7) dragged = true;
  };
  const pointerUp = event => {
    const down = pointers.get(event.pointerId); if (!down) return; pointers.delete(event.pointerId);
    if (dragged || pinch || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 7 || event.button > 0) { return; }
    const hit = graph ? pick(event) : null;
    if (hit?.entryId) { onMember(hit.entryId); }
    else if (hit?.groupId) { onSelect(hit.groupId); }
    else if (hit?.pair) { onPair(hit.pair); }
  };
  const pointerCancel = event => { pointers.delete(event.pointerId); dragged = true; };
  const keyDown = event => {
    if (event.target !== canvas) return;
    if (event.key === "+" || event.key === "=") zoom(1.2);
    else if (event.key === "-") zoom(1 / 1.2);
    else return;
    event.preventDefault();
  };
  // Capture before OrbitControls stops pointer propagation, including second-finger gestures.
  canvas.addEventListener("pointerdown", pointerDown, true); canvas.addEventListener("pointermove", pointerMove, true);
  canvas.addEventListener("pointerup", pointerUp, true); canvas.addEventListener("pointercancel", pointerCancel, true);
  canvas.addEventListener("keydown", keyDown);
  function zoom(factor) {
    cameraTween = null; stopAutomatic();
    const delta = camera.position.clone().sub(controls.target), next = Math.min(controls.maxDistance, Math.max(controls.minDistance, delta.length() / factor));
    camera.position.copy(controls.target).add(delta.setLength(next)); controls.update(); queue();
  }
  function setAutoRotate(value) {
    cameraTween = null; automatic = !!value; controls.autoRotate = automatic; previousTime = 0; onAutoRotate(automatic); queue();
  }
  function setActive(value) {
    active = value && !lost && !disposed; controls.enabled = active; stage.hidden = !active;
    if (!active) { if (frameId) cancelAnimationFrame(frameId); frameId = 0; stopAutomatic(); }
    else { previousTime = 0; resize(); queue(); }
  }
  function contextLost(event) { event.preventDefault(); lost = true; setActive(false); canvas.dataset.state = "unavailable"; onFailure("三维显示已中断，可以继续在二维星网操作。"); }
  canvas.addEventListener("webglcontextlost", contextLost);
  const observer = new ResizeObserver(resize); observer.observe(stage);
  function visibility() { if (document.hidden) { if (frameId) cancelAnimationFrame(frameId); frameId = 0; } else queue(); }
  document.addEventListener("visibilitychange", visibility);
  const mediaChanged = () => { if (reducedMotion.matches) { if (modelTween) modelTween.duration = 0; if (cameraTween) cameraTween.duration = 0; stopAutomatic(); queue(); } };
  reducedMotion.addEventListener("change", mediaChanged);
  canvas.dataset.state = "ready";
  function dispose() {
    setActive(false); disposed = true; observer.disconnect(); controls.dispose(); clearEdges();
    for (const material of edgeMaterialPool.values()) material.dispose();
    edgeMaterialPool.clear();
    scene.remove(ambientField.points); ambientField.geometry.dispose(); ambientField.material.dispose();
    for (const node of meshes.values()) scene.remove(node.mesh);
    for (const node of members.values()) { scene.remove(node.mesh, node.stem); node.stem.geometry.dispose(); }
    if (haloMaterials) { haloMaterials.base.dispose(); haloMaterials.neighbor.dispose(); haloMaterials.selected.dispose(); }
    glowTexture?.dispose();
    nodeGeometry.dispose(); memberGeometry.dispose(); baseMaterial.dispose(); selectedMaterial.dispose(); neighborMaterial.dispose(); memberMaterial.dispose(); memberLineMaterial.dispose(); renderer.dispose(); labels.replaceChildren();
    canvas.removeEventListener("pointerdown", pointerDown, true); canvas.removeEventListener("pointermove", pointerMove, true);
    canvas.removeEventListener("pointerup", pointerUp, true); canvas.removeEventListener("pointercancel", pointerCancel, true);
    canvas.removeEventListener("keydown", keyDown); canvas.removeEventListener("webglcontextlost", contextLost);
    document.removeEventListener("visibilitychange", visibility); reducedMotion.removeEventListener("change", mediaChanged);
  }
  return { setData, setActive, fitAll, reset: () => { beforeFocus = null; fitAll(true, true); }, zoom, setAutoRotate, dispose };
}
export { createStarUniverse };
