const $ = id => document.getElementById(id);

async function start() {
  const [THREE, { OrbitControls }] = await Promise.all([
    import('three'), import('three/addons/controls/OrbitControls.js'),
  ]);
  const canvas = $('three-canvas'), stage = $('three-stage');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#091724');
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 1.2, 10);
  const controls = new OrbitControls(camera, canvas);
  controls.minDistance = 4; controls.maxDistance = 22;
  controls.target.set(0, 0, 0); controls.update(); controls.saveState();

  const words = [
    { word: 'vigorous', meaning: '精力充沛的', position: [-2.1, 1.2, 0.5] },
    { word: 'energetic', meaning: '有活力的', position: [0.3, 1, -1.4] },
    { word: 'vital', meaning: '充满活力的', position: [1.8, -0.6, 0.5] },
    { word: 'quiet', meaning: '安静的', position: [-1.6, -1.1, -0.7] },
    { word: 'calm', meaning: '平静的', position: [0.2, -1.6, 1.2] },
    { word: 'serene', meaning: '宁静的', position: [2, 1.6, -0.2] },
  ];
  const pairs = [[0, 1], [1, 2], [0, 2], [3, 4], [4, 5], [1, 3]];
  const nodeGeometry = new THREE.SphereGeometry(0.12, 20, 12);
  const nodes = words.map((entry, index) => {
    const mesh = new THREE.Mesh(nodeGeometry, new THREE.MeshBasicMaterial({ color: index < 3 ? '#9ce4cc' : '#a6c6f0' }));
    mesh.position.fromArray(entry.position); mesh.userData.index = index;
    scene.add(mesh);
    const label = document.createElement('button');
    label.type = 'button'; label.className = 'word-label'; label.textContent = entry.word;
    label.setAttribute('aria-pressed', 'false'); label.addEventListener('click', () => select(index));
    $('three-labels').append(label);
    return { mesh, label };
  });
  const lineGeometry = new THREE.BufferGeometry().setFromPoints(pairs.flatMap(pair => pair.map(index => nodes[index].mesh.position)));
  const lines = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({ color: '#688fa1', transparent: true, opacity: 0.55 }));
  scene.add(lines);
  const points = [];
  for (let i = 0; i < 160; i++) {
    const theta = i * 2.399963, z = 1 - 2 * (i + 0.5) / 160, radial = Math.sqrt(1 - z * z);
    points.push(Math.cos(theta) * radial * 26, z * 26, Math.sin(theta) * radial * 26);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: '#b4cddd', size: 0.06, transparent: true, opacity: 0.55 }));
  scene.add(stars);
  const projected = new THREE.Vector3();

  function render() {
    renderer.render(scene, camera);
    for (const { mesh, label } of nodes) {
      projected.copy(mesh.position).project(camera);
      label.hidden = Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || Math.abs(projected.z) > 1;
      label.style.left = ((projected.x + 1) * stage.clientWidth / 2) + 'px';
      label.style.top = ((1 - projected.y) * stage.clientHeight / 2) + 'px';
      label.style.zIndex = String(Math.round((1 - projected.z) * 10000));
    }
  }
  function select(index) {
    nodes.forEach(({ mesh, label }, current) => {
      mesh.scale.setScalar(current === index ? 1.5 : 1);
      label.setAttribute('aria-pressed', String(current === index));
    });
    const neighbors = pairs.filter(pair => pair.includes(index)).map(pair => words[pair.find(item => item !== index)].word);
    $('three-selection').textContent = words[index].word + ' · ' + words[index].meaning + '；演示连接：' + neighbors.join('、');
    render();
  }
  function resize() {
    const width = stage.clientWidth, height = stage.clientHeight;
    camera.aspect = width / height; camera.updateProjectionMatrix();
    renderer.setSize(width, height, false); render();
  }
  // Render only when the camera, viewport or selection changes.
  controls.addEventListener('change', render);
  const observer = new ResizeObserver(resize); observer.observe(stage);
  $('three-reset').addEventListener('click', () => { controls.reset(); render(); });
  $('three-reset').disabled = false;
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  let down = null;
  canvas.addEventListener('pointerdown', event => { down = { x: event.clientX, y: event.clientY, id: event.pointerId }; });
  canvas.addEventListener('pointercancel', () => { down = null; });
  canvas.addEventListener('pointerup', event => {
    if (!down || down.id !== event.pointerId || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 7) { down = null; return; }
    down = null;
    const bounds = canvas.getBoundingClientRect();
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, -(event.clientY - bounds.top) / bounds.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(nodes.map(node => node.mesh))[0];
    if (hit) select(hit.object.userData.index);
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault(); $('three-status').textContent = '三维显示已中断，请重新打开页面或使用二维星网。';
    $('three-status').dataset.state = 'unavailable'; $('three-fallback').hidden = false; $('three-reset').disabled = true;
  });
  resize();
  $('three-status').textContent = 'Three.js r' + THREE.REVISION + ' · WebGL2 已就绪';
  $('three-status').dataset.state = 'ready';
}

start().catch(error => {
  console.warn('Three.js preview unavailable:', error.message);
  $('three-status').textContent = '三维显示暂不可用，可以继续使用二维星网。';
  $('three-status').dataset.state = 'unavailable'; $('three-fallback').hidden = false;
});
