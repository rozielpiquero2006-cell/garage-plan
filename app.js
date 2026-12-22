const SNAP = 0.5;
const MAX_Z = 12;
const DEG = Math.PI / 180;
const SAMPLE_OBJECT_COUNT = 38;
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

const world = { width: 36, depth: 24 };

const $ = id => document.getElementById(id);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const snap = value => Math.round(value / SNAP) * SNAP;
const cssColor = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const TYPES = {
  wall:       { name: 'Wall',         kind: 'wall',   sx: 6,   sy: 0.5, height: 3,   bend: 0,   color: '#8d96a0' },
  curvedWall: { name: 'Curved wall',  kind: 'wall',   sx: 8,   sy: 0.5, height: 3,   bend: 90,  color: '#a5533a' },
  pillar:     { name: 'Round pillar', kind: 'pillar', sx: 0.9, sy: 0.9, height: 3.4, bend: 0,   color: '#a7aeb5' },
  bay:        { name: 'Parking bay',  kind: 'bay',    sx: 2.6, sy: 5,   height: 0,   bend: 0,   color: '#f2b705' },
  ramp:       { name: 'Ramp',         kind: 'ramp',   sx: 10,  sy: 4.5, height: 2.6, bend: 0,   color: '#6f7b86' },
  spiralRamp: { name: 'Spiral ramp',  kind: 'ramp',   sx: 16,  sy: 4.5, height: 2.6, bend: 150, color: '#6f7b86' },
  car:        { name: 'Car',          kind: 'car',    sx: 2,   sy: 4.4, height: 1.5, bend: 0,   color: '#d8452e' },
  arrow:      { name: 'Lane arrow',   kind: 'arrow',  sx: 1.2, sy: 2.6, height: 0,   bend: 0,   color: '#ffffff' },
};
const isRamp = o => TYPES[o.type].kind === 'ramp';

const SIZE_LABELS = {
  wall: ['Length', 'Thickness', 'Height'],
  ramp: ['Length', 'Width', 'Rise'],
  other: ['Width', 'Depth', 'Height'],
};

const SWATCHES = ['#8d96a0', '#5c6770', '#a5533a', '#c9b79c', '#f2b705', '#ffffff', '#d8452e', '#2f6fb5', '#3f8f5f'];

let objects = [];
let selected = null;
let nextId = 1;
let deletedSampleKeys = new Set();
const undoHistory = [];
const MAX_UNDO_STEPS = 50;


const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 400);

scene.add(new THREE.HemisphereLight(0xffffff, 0x667078, 0.8));
const sun = new THREE.DirectionalLight(0xffffff, 0.9);
sun.position.set(2, 32, 34);
scene.add(sun);

const floor = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.95 }));
const grid = new THREE.LineSegments(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.08 })
);
scene.add(floor, grid);

function buildFloor() {
  floor.geometry.dispose();
  floor.geometry = new THREE.BoxGeometry(world.width, 0.5, world.depth);
  floor.position.set(world.width / 2, -0.25, world.depth / 2);

  const points = [];
  for (let x = 0; x <= world.width; x++) points.push(x, 0.01, 0, x, 0.01, world.depth);
  for (let y = 0; y <= world.depth; y++) points.push(0, 0.01, y, world.width, 0.01, y);
  grid.geometry.dispose();
  grid.geometry = new THREE.BufferGeometry();
  grid.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  draw();
}

const selectionBox = new THREE.BoxHelper(new THREE.Object3D(), 0x1a8fd1);
selectionBox.visible = false;
scene.add(selectionBox);

const view = { angle: 0.7, tilt: 0.95, distance: 46, targetX: 18, targetY: 12 };

function updateCamera() {
  const flat = view.distance * Math.sin(view.tilt);
  camera.position.set(
    view.targetX + flat * Math.sin(view.angle),
    view.distance * Math.cos(view.tilt),
    view.targetY + flat * Math.cos(view.angle)
  );
  camera.lookAt(view.targetX, 0, view.targetY);
}

function fitCamera() {
  view.targetX = world.width / 2;
  view.targetY = world.depth / 2;
  view.distance = Math.max(world.width, world.depth) * 1.3;
  draw();
}

let drawQueued = false;
function draw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    updateCamera();
    renderer.render(scene, camera);
  });
}

function applyTheme() {
  scene.background = new THREE.Color(cssColor('--bg'));
  floor.material.color.set(cssColor('--floor'));
  draw();
}

function resizeCanvas() {
  const box = canvas.parentElement;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(box.clientWidth, box.clientHeight, false);
  camera.aspect = box.clientWidth / box.clientHeight;
  camera.updateProjectionMatrix();
  draw();
}


function makeMesh(geometry, color, options) {
  return new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial(Object.assign({ color: color, roughness: 0.8 }, options))
  );
}

function makeBentSlab(length, thickness, bendDeg, heightAt) {
  const STEPS = 32;
  const bend = bendDeg * DEG;
  const radius = Math.abs(bend) > 0.02 ? length / bend : 0;

  const left = [], right = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const height = heightAt(t);

    let x = (t - 0.5) * length, y = 0;
    let sideX = 0, sideY = 1;
    if (radius) {
      const a = (t - 0.5) * bend;
      x = radius * Math.sin(a);
      y = radius * (1 - Math.cos(a)) - radius * (1 - Math.cos(bend / 2)) / 2;
      sideX = -Math.sin(a);
      sideY = Math.cos(a);
    }
    left.push([x - sideX * thickness / 2, y - sideY * thickness / 2, height]);
    right.push([x + sideX * thickness / 2, y + sideY * thickness / 2, height]);
  }

  const positions = [];
  const quad = (a, b, c, d) => {
    [a, b, c, a, c, d].forEach(p => positions.push(p[0], p[2], p[1]));
  };
  const onGround = p => [p[0], p[1], 0];

  for (let i = 0; i < STEPS; i++) {
    quad(left[i], right[i], right[i + 1], left[i + 1]);
    quad(onGround(left[i]), onGround(left[i + 1]), onGround(right[i + 1]), onGround(right[i]));
    quad(onGround(left[i]), left[i], left[i + 1], onGround(left[i + 1]));
    quad(onGround(right[i]), onGround(right[i + 1]), right[i + 1], right[i]);
  }
  quad(onGround(left[0]), onGround(right[0]), right[0], left[0]);
  quad(onGround(left[STEPS]), left[STEPS], right[STEPS], onGround(right[STEPS]));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function makeRoundedRect(width, depth, radius) {
  const shape = new THREE.Shape();
  const x = -width / 2, y = -depth / 2;
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + depth - radius);
  shape.quadraticCurveTo(x + width, y + depth, x + width - radius, y + depth);
  shape.lineTo(x + radius, y + depth);
  shape.quadraticCurveTo(x, y + depth, x, y + depth - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  return shape;
}

function makeSolid(shape, height, bevel) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 12,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevel, 0);
  return geometry;
}

const BUILDERS = {
  wall(o, group) {
    group.add(makeMesh(makeBentSlab(o.sx, o.sy, o.bend, () => o.height), o.color, { side: THREE.DoubleSide }));
  },

  ramp(o, group) {
    const rise = t => 0.08 + o.height * t;
    group.add(makeMesh(makeBentSlab(o.sx, o.sy, o.bend, rise), o.color, { side: THREE.DoubleSide }));
  },

  pillar(o, group) {
    const radius = o.sx / 2;
    const dark = new THREE.Color(o.color).multiplyScalar(0.7);
    const addCylinder = (topRadius, bottomRadius, height, centerHeight, color) => {
      const cylinder = makeMesh(new THREE.CylinderGeometry(topRadius, bottomRadius, height, 32), color);
      cylinder.position.y = centerHeight;
      group.add(cylinder);
    };
    addCylinder(radius, radius, o.height, o.height / 2, o.color);
    addCylinder(radius + 0.1, radius + 0.14, 0.3, 0.15, dark);
    addCylinder(radius + 0.1, radius + 0.06, 0.25, o.height - 0.12, dark);
    addCylinder(radius + 0.015, radius + 0.015, 0.4, 0.7, '#f2b705');
    group.scale.z = o.sy / o.sx;
  },

  bay(o, group) {
    const addLine = (width, depth, x, y) => {
      const line = makeMesh(new THREE.BoxGeometry(width, 0.03, depth), o.color, { roughness: 0.6 });
      line.position.set(x, 0.015, y);
      group.add(line);
    };
    addLine(0.12, o.sy, -o.sx / 2, 0);
    addLine(0.12, o.sy, o.sx / 2, 0);
    addLine(o.sx, 0.12, 0, -o.sy / 2);

    const tint = new THREE.Mesh(
      new THREE.PlaneGeometry(o.sx, o.sy),
      new THREE.MeshBasicMaterial({ color: o.color, transparent: true, opacity: 0.15 })
    );
    tint.rotation.x = -Math.PI / 2;
    tint.position.y = 0.012;
    group.add(tint);
  },

  arrow(o, group) {
    const w = o.sx, h = o.sy;
    const shape = new THREE.Shape();
    shape.moveTo(0, h / 2);
    shape.lineTo(w / 2, h * 0.1);
    shape.lineTo(w * 0.18, h * 0.1);
    shape.lineTo(w * 0.18, -h / 2);
    shape.lineTo(-w * 0.18, -h / 2);
    shape.lineTo(-w * 0.18, h * 0.1);
    shape.lineTo(-w / 2, h * 0.1);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    group.add(makeMesh(geometry, o.color, { roughness: 0.6 }));
  },

  car(o, group) {
    const wheelRadius = 0.36;
    const bodyHeight = o.height * 0.5;

    const body = makeMesh(
      makeSolid(makeRoundedRect(o.sx - 0.2, o.sy - 0.2, o.sx * 0.3), bodyHeight, 0.1),
      o.color, { roughness: 0.35, metalness: 0.3 }
    );
    body.position.y = wheelRadius * 0.6;
    group.add(body);

    const cabin = makeMesh(
      makeSolid(makeRoundedRect(o.sx * 0.8 - 0.16, o.sy * 0.5 - 0.16, o.sx * 0.28), o.height * 0.3, 0.08),
      0x22313f, { roughness: 0.15, metalness: 0.4 }
    );
    cabin.position.set(0, wheelRadius * 0.6 + bodyHeight * 0.92, o.sy * 0.05);
    group.add(cabin);

    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const wheel = makeMesh(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.26, 18), 0x15191c, { roughness: 0.9 });
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * (o.sx / 2 - 0.05), wheelRadius, end * o.sy * 0.3);
        group.add(wheel);
      }
    }
  },
};


function buildMesh(o) {
  if (o.mesh) {
    scene.remove(o.mesh);
    o.mesh.traverse(part => {
      if (part.geometry) part.geometry.dispose();
      if (part.material) part.material.dispose();
    });
  }
  const group = new THREE.Group();
  BUILDERS[TYPES[o.type].kind](o, group);
  group.userData.id = o.id;
  o.mesh = group;
  scene.add(group);
  placeMesh(o);
}

const downRay = new THREE.Raycaster();
function findRampUnder(o) {
  const ramps = objects.filter(r => isRamp(r) && r.mesh);
  if (ramps.length === 0) return null;

  ramps.forEach(r => r.mesh.updateMatrixWorld(true));
  downRay.set(new THREE.Vector3(o.x, 100, o.y), DOWN);
  const hit = downRay.intersectObjects(ramps.map(r => r.mesh), true)[0];
  if (!hit) return null;

  const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  if (normal.y < 0) normal.negate();
  return { height: hit.point.y, normal: normal };
}

function placeMesh(o) {
  let surfaceHeight = 0;
  let normal = UP;
  if (!isRamp(o)) {
    const ramp = findRampUnder(o);
    if (ramp) { surfaceHeight = ramp.height; normal = ramp.normal; }
  }

  const turn = new THREE.Quaternion().setFromAxisAngle(UP, -o.rot * DEG);
  const lean = new THREE.Quaternion().setFromUnitVectors(UP, normal);
  o.mesh.position.set(o.x, surfaceHeight + o.z, o.y);
  o.mesh.quaternion.copy(lean).multiply(turn);

  if (isRamp(o)) objects.filter(other => !isRamp(other)).forEach(placeMesh);
  if (o === selected) updateSelectionBox();
  draw();
}

function updateSelectionBox() {
  selectionBox.visible = selected !== null;
  if (selected) selectionBox.setFromObject(selected.mesh);
  draw();
}

function addObject(typeKey, x, y, rot, color, changes) {
  const type = TYPES[typeKey];
  const o = Object.assign({
    id: nextId++, type: typeKey,
    x: x === undefined ? world.width / 2 : x,
    y: y === undefined ? world.depth / 2 : y,
    z: 0,
    rot: rot || 0,
    sx: type.sx, sy: type.sy, height: type.height, bend: type.bend,
    color: color || type.color,
  }, changes);
  objects.push(o);
  buildMesh(o);
  return o;
}

function removeObject(o) {
  scene.remove(o.mesh);
  objects = objects.filter(other => other !== o);
  if (isRamp(o)) objects.forEach(placeMesh);
}

function selectObject(o) {
  selected = o;
  updateSelectionBox();
  showPanel();
}

function rotateSelected(degrees) {
  if (!selected) return;
  pushUndo();
  selected.rot = ((selected.rot + degrees) % 360 + 360) % 360;
  placeMesh(selected);
  showPanel();
  save();
}

function duplicateSelected() {
  if (!selected) return;
  pushUndo();
  const s = selected;
  const copy = addObject(
    s.type, clamp(s.x + 1, 0, world.width), clamp(s.y + 1, 0, world.depth), s.rot, s.color,
    { z: s.z, sx: s.sx, sy: s.sy, height: s.height, bend: s.bend }
  );
  selectObject(copy);
  save();
}

function deleteSelected() {
  if (!selected) return;
  pushUndo();
  if (Number.isInteger(selected.sampleKey)) deletedSampleKeys.add(selected.sampleKey);
  removeObject(selected);
  selectObject(null);
  save();
}

function clearAll(resetSampleDeletes) {
  objects.forEach(o => scene.remove(o.mesh));
  objects = [];
  if (resetSampleDeletes) deletedSampleKeys.clear();
  selectObject(null);
}

function loadSample(recordUndo) {
  if (recordUndo) pushUndo();
  clearAll(false);
  nextId = 1;
  Object.assign(world, { width: 36, depth: 24 });
  buildFloor();
  fitCamera();

  let sampleIndex = 0;
  const addSampleObject = (typeKey, x, y, rot, color, changes) => {
    const sampleKey = sampleIndex++;
    if (deletedSampleKeys.has(sampleKey)) return;
    const o = addObject(typeKey, x, y, rot, color, changes);
    o.sampleKey = sampleKey;
  };

  addSampleObject('wall', 18, 0.25, 0, undefined, { sx: 36 });
  addSampleObject('wall', 18, 23.75, 0, undefined, { sx: 36 });
  addSampleObject('wall', 0.25, 12, 90, undefined, { sx: 24 });
  addSampleObject('wall', 35.75, 12, 90, undefined, { sx: 24 });

  const carColors = ['#d8452e', '#2f6fb5', '#e8e8e8', '#3f8f5f', '#f2b705', '#5c6770'];
  for (let i = 0; i < 8; i++) {
    const x = 3 + i * 2.7;
    addSampleObject('bay', x, 3.5, 0);
    addSampleObject('bay', x, 20.5, 180);
    if (i % 3 !== 2) addSampleObject('car', x, 3.9, 0, carColors[i % 6]);
    if (i % 2 === 0) addSampleObject('car', x, 20.1, 180, carColors[(i + 2) % 6]);
  }

  [[14.8, 3], [14.8, 21], [25, 3], [25, 21]].forEach(p => addSampleObject('pillar', p[0], p[1]));
  addSampleObject('ramp', 31, 12, 90, undefined, { sx: 10, sy: 5 });
  addSampleObject('car', 31, 12, 180, '#2f6fb5');
  [5, 17].forEach(x => addSampleObject('arrow', x, 12, 90));

  save();
}

function save() {
  try {
    const plain = objects.map(o => Object.assign({}, o, { mesh: undefined }));
    localStorage.setItem('garage-3d-position', JSON.stringify({
      world: world, nextId: nextId, objects: plain,
      deletedSampleKeys: Array.from(deletedSampleKeys),
    }));
  } catch (e) {  }
}

function captureState() {
  return {
    world: Object.assign({}, world),
    view: Object.assign({}, view),
    nextId: nextId,
    objects: objects.map(o => {
      const copy = Object.assign({}, o);
      delete copy.mesh;
      return copy;
    }),
    deletedSampleKeys: Array.from(deletedSampleKeys),
    selectedId: selected ? selected.id : null,
  };
}

function updateUndoButton() {
  const button = $('undo');
  if (button) button.disabled = undoHistory.length === 0;
}

function pushUndo() {
  undoHistory.push(captureState());
  if (undoHistory.length > MAX_UNDO_STEPS) undoHistory.shift();
  updateUndoButton();
}

function undo() {
  const state = undoHistory.pop();
  if (!state) return;

  clearAll(false);
  Object.assign(world, state.world);
  Object.assign(view, state.view);
  nextId = state.nextId;
  deletedSampleKeys = new Set(state.deletedSampleKeys);
  buildFloor();
  state.objects.forEach(data => {
    const o = Object.assign({}, data);
    objects.push(o);
    buildMesh(o);
  });
  objects.forEach(placeMesh);
  selectObject(objects.find(o => o.id === state.selectedId) || null);
  updateUndoButton();
  save();
}

function load() {
  try {
    const data = JSON.parse(localStorage.getItem('garage-3d-position'));
    if (data) {
      deletedSampleKeys = new Set(Array.isArray(data.deletedSampleKeys) ? data.deletedSampleKeys : []);
    }
    if (data && Array.isArray(data.objects) && data.nextId > SAMPLE_OBJECT_COUNT) {
      data.objects.forEach(o => {
        if (o.sampleKey === undefined && Number.isInteger(o.id) && o.id > 0 && o.id <= SAMPLE_OBJECT_COUNT) {
          o.sampleKey = o.id - 1;
        }
      });
    }
    if (data && data.objects && data.objects.length) {
      Object.assign(world, data.world);
      nextId = data.nextId;
      buildFloor();
      fitCamera();
      data.objects.forEach(o => { objects.push(o); buildMesh(o); });
      objects.forEach(placeMesh);
      return true;
    }
  } catch (e) {  }
  return false;
}


const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const floorPlane = new THREE.Plane(UP, 0);
const floorPoint = new THREE.Vector3();

let dragOffset = null;
let dragUndoRecorded = false;
let orbit = null;

function aimAtMouse(event) {
  const rect = canvas.getBoundingClientRect();
  mouse.set(
    (event.clientX - rect.left) / rect.width * 2 - 1,
    -(event.clientY - rect.top) / rect.height * 2 + 1
  );
  raycaster.setFromCamera(mouse, camera);
}

function objectAtMouse(event) {
  aimAtMouse(event);
  const hits = raycaster.intersectObjects(objects.map(o => o.mesh), true);
  for (const hit of hits) {
    let part = hit.object;
    while (part && part.userData.id === undefined) part = part.parent;
    const found = part && objects.find(o => o.id === part.userData.id);
    if (found) return found;
  }
  return null;
}

function floorAtMouse(event) {
  aimAtMouse(event);
  return raycaster.ray.intersectPlane(floorPlane, floorPoint);
}

canvas.addEventListener('contextmenu', event => event.preventDefault());

canvas.addEventListener('pointerdown', event => {
  canvas.setPointerCapture(event.pointerId);
  const wantsPan = event.button === 1 || event.button === 2 || event.shiftKey;
  const clicked = wantsPan ? null : objectAtMouse(event);

  if (clicked) {
    selectObject(clicked);
    const point = floorAtMouse(event);
    dragOffset = point ? { x: clicked.x - point.x, y: clicked.y - point.z } : { x: 0, y: 0 };
  } else {
    orbit = { lastX: event.clientX, lastY: event.clientY, pan: wantsPan, moved: false };
  }
});

canvas.addEventListener('pointermove', event => {
  if (dragOffset) {
    const point = floorAtMouse(event);
    if (point) {
      if (!dragUndoRecorded) {
        pushUndo();
        dragUndoRecorded = true;
      }
      selected.x = clamp(snap(point.x + dragOffset.x), 0, world.width);
      selected.y = clamp(snap(point.z + dragOffset.y), 0, world.depth);
      placeMesh(selected);
      if (document.activeElement.type !== 'range') showPanel();
    }
  } else if (orbit) {
    const dx = event.clientX - orbit.lastX;
    const dy = event.clientY - orbit.lastY;
    orbit.lastX = event.clientX;
    orbit.lastY = event.clientY;
    if (Math.abs(dx) + Math.abs(dy) > 1) orbit.moved = true;

    if (orbit.pan) {
      const speed = view.distance * 0.0012;
      view.targetX += -dx * speed * Math.cos(view.angle) - dy * speed * Math.sin(view.angle);
      view.targetY += dx * speed * Math.sin(view.angle) - dy * speed * Math.cos(view.angle);
    } else {
      view.angle -= dx * 0.008;
      view.tilt = clamp(view.tilt - dy * 0.008, 0.04, 1.5);
    }
    draw();
  }
});

canvas.addEventListener('pointerup', () => {
  if (dragOffset) save();
  if (orbit && !orbit.moved && !orbit.pan && selected) selectObject(null);
  dragOffset = null;
  dragUndoRecorded = false;
  orbit = null;
});

canvas.addEventListener('wheel', event => {
  event.preventDefault();
  view.distance = clamp(view.distance * Math.exp(event.deltaY * 0.001), 6, 200);
  draw();
}, { passive: false });

window.addEventListener('keydown', event => {
  if (event.ctrlKey && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    undo();
    return;
  }

  const typing = event.target.tagName === 'INPUT';
  if (typing || !selected) return;

  const key = event.key;
  const arrows = { ArrowLeft: [-SNAP, 0], ArrowRight: [SNAP, 0], ArrowUp: [0, -SNAP], ArrowDown: [0, SNAP] };

  if (key === 'r' || key === 'R') rotateSelected(event.shiftKey ? -15 : 15);
  else if (key === 'd' || key === 'D') { duplicateSelected(); event.preventDefault(); }
  else if (key === 'Delete' || key === 'Backspace') deleteSelected();
  else if (key === 'Escape') selectObject(null);
  else if (key === 'PageUp' || key === 'PageDown') {
    pushUndo();
    selected.z = clamp(selected.z + (key === 'PageUp' ? SNAP : -SNAP), 0, MAX_Z);
    placeMesh(selected); showPanel(); save(); event.preventDefault();
  }
  else if (arrows[key]) {
    pushUndo();
    selected.x = clamp(selected.x + arrows[key][0], 0, world.width);
    selected.y = clamp(selected.y + arrows[key][1], 0, world.depth);
    placeMesh(selected); showPanel(); save(); event.preventDefault();
  }
});


function addSliders(panel, sliders, target, onChange) {
  sliders.forEach(s => {
    const property = s[0], unit = s[5], step = s[4];
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML =
      '<span>' + s[1] + '</span>' +
      '<input type="range" min="' + s[2] + '" max="' + s[3] + '" step="' + step + '">' +
      '<output></output>';
    const slider = row.querySelector('input');
    const output = row.querySelector('output');

    trackUndoControl(slider);
    slider.value = target[property];
    const showValue = () => { output.textContent = Number(target[property]).toFixed(step < 1 ? 1 : 0) + unit; };
    showValue();

    slider.oninput = () => {
      target[property] = Number(slider.value);
      showValue();
      onChange(property);
    };
    panel.appendChild(row);
  });
}

function trackUndoControl(control) {
  let recorded = false;
  const record = event => {
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
    if (event.ctrlKey && event.key && event.key.toLowerCase() === 'z') return;
    if (!recorded) {
      pushUndo();
      recorded = true;
    }
  };
  control.addEventListener('pointerdown', record);
  control.addEventListener('keydown', record);
  control.addEventListener('change', () => { recorded = false; save(); });
  control.addEventListener('blur', () => { recorded = false; });
}

function addButton(parent, label, onClick) {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = onClick;
  parent.appendChild(button);
}

function showPanel() {
  const panel = $('panel');
  panel.innerHTML = '';
  if (selected) showObjectPanel(panel);
  else showWorldPanel(panel);
}

function showWorldPanel(panel) {
  panel.innerHTML = '<h2>Garage</h2><p class="hint">Resize the floor here, or select an object to edit it.</p>';
  addSliders(panel, [
    ['width', 'Width', 10, 80, 1, ' m'],
    ['depth', 'Depth', 10, 80, 1, ' m'],
  ], world, () => {
    objects.forEach(o => {
      o.x = clamp(o.x, 0, world.width);
      o.y = clamp(o.y, 0, world.depth);
    });
    buildFloor();
    objects.forEach(placeMesh);
    fitCamera();
  });
}

function showObjectPanel(panel) {
  const type = TYPES[selected.type];
  const kind = type.kind;
  const labels = SIZE_LABELS[kind] || SIZE_LABELS.other;
  const flat = kind === 'bay' || kind === 'arrow';
  const curves = kind === 'wall' || kind === 'ramp';

  panel.innerHTML = '<h2>' + type.name + '</h2>';

  const colors = document.createElement('div');
  colors.className = 'colors';
  const picker = document.createElement('input');
  picker.type = 'color';
  picker.value = selected.color;
  picker.setAttribute('aria-label', 'Custom color');
  trackUndoControl(picker);
  picker.oninput = () => { selected.color = picker.value; buildMesh(selected); };
  SWATCHES.forEach(color => {
    const button = document.createElement('button');
    button.style.background = color;
    button.setAttribute('aria-label', 'Color ' + color);
    button.onclick = () => {
      pushUndo();
      selected.color = color;
      picker.value = color;
      buildMesh(selected);
      save();
    };
    colors.appendChild(button);
  });
  colors.appendChild(picker);
  panel.appendChild(colors);

  const slope = document.createElement('p');
  slope.className = 'hint';
  const showSlope = () => { slope.textContent = 'Slope: ' + Math.round(Math.atan(selected.height / selected.sx) / DEG) + '°'; };
  if (kind === 'ramp') { showSlope(); panel.appendChild(slope); }

  addSliders(panel, [
    ['x', 'Position X', 0, world.width, 0.5, ' m'],
    ['y', 'Position Y', 0, world.depth, 0.5, ' m'],
    ['z', 'Position Z', 0, MAX_Z, 0.5, ' m'],
    ['rot', 'Rotation', 0, 359, 1, '°'],
  ], selected, () => placeMesh(selected));

  const sizes = [
    ['sx', labels[0], 0.3, 60, 0.1, ' m'],
    ['sy', labels[1], 0.3, 40, 0.1, ' m'],
  ];
  if (!flat) sizes.push(['height', labels[2], 0.2, 6, 0.1, ' m']);
  if (curves) sizes.push(['bend', 'Bend', -180, 180, 1, '°']);
  addSliders(panel, sizes, selected, () => {
    buildMesh(selected);
    if (kind === 'ramp') showSlope();
  });

  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  addButton(buttons, 'Rotate −15°', () => rotateSelected(-15));
  addButton(buttons, 'Rotate +15°', () => rotateSelected(15));
  addButton(buttons, 'Duplicate', duplicateSelected);
  addButton(buttons, 'Delete', deleteSelected);
  panel.appendChild(buttons);
}

document.querySelectorAll('.tool').forEach(button => {
  button.onclick = () => {
    pushUndo();
    selectObject(addObject(button.dataset.type));
    save();
  };
});
$('sample').onclick = () => loadSample(true);
$('undo').onclick = undo;
$('clear').onclick = () => { pushUndo(); clearAll(true); save(); };


new ResizeObserver(resizeCanvas).observe(canvas.parentElement);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

buildFloor();
if (!load()) loadSample(false);
applyTheme();
showPanel();
updateUndoButton();
resizeCanvas();
