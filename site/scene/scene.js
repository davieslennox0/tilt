// The moving candles behind the landing page. Illustration only: the prices are invented.
import * as THREE from 'three'

const canvas = document.getElementById('scene')
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const BG = new THREE.Color('#06100f')
const UP = new THREE.Color('#22c55e')
const DOWN = new THREE.Color('#ef4444')
const FLAT = new THREE.Color('#7f8f8d')
const N = 30

// one view per headline: how steep the camera is, how far, how high the hills, how visible the lines
const VIEWS = [
  { pitch: 13, radius: 11.5, turn: 0, hills: 0.75, lines: 0, move: 1 },
  { pitch: 30, radius: 14, turn: 0.9, hills: 1.7, lines: 0, move: 0.75 },
  { pitch: 46, radius: 13.5, turn: 1.9, hills: 0.8, lines: 1, move: 0.9 },
  { pitch: 20, radius: 12.5, turn: 3.0, hills: 0.05, lines: 0.25, move: 0.28 },
]

let seed = 11
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646

const candles = Array.from({ length: N }, (_, i) => {
  const r = 0.5 + 1.02 * Math.sqrt(i)
  const a = i * 2.39996
  return {
    x: r * Math.cos(a),
    z: r * Math.sin(a),
    w: 0.34 + 0.3 * rnd() ** 2,
    hill: 0.25 + rnd() ** 2 * 1.3,
    f: [0.11 + rnd() * 0.1, 0.27 + rnd() * 0.2, 0.7 + rnd() * 0.5],
    p: [rnd() * 7, rnd() * 7, rnd() * 7],
    amp: 0.7 + rnd() * 1.1,
    bias: rnd() * 0.9 - 0.3,
    hi: 0,
    lo: 0,
    color: new THREE.Color(),
  }
})
const links = []
for (let i = 0; i < N; i++)
  for (let j = i + 1; j < N; j++) {
    const d = Math.hypot(candles[i].x - candles[j].x, candles[i].z - candles[j].z)
    if (d < 2.6 && rnd() < 0.5) links.push([i, j])
  }

const ground = (x, z) => {
  let h = 0
  for (const c of candles) h += c.hill * Math.exp(-((x - c.x) ** 2 + (z - c.z) ** 2) / 1.5)
  return h
}
for (const c of candles) c.ground = ground(c.x, c.z)

function start() {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  gl.setClearColor(BG)
  gl.shadowMap.enabled = true
  gl.shadowMap.type = THREE.PCFSoftShadowMap
  gl.toneMapping = THREE.ACESFilmicToneMapping
  gl.toneMappingExposure = 1.25

  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(BG, 11, 27)
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80)
  scene.add(new THREE.HemisphereLight('#9fd0d2', '#061312', 1.1))
  const key = new THREE.DirectionalLight('#fff3e0', 3.4)
  key.position.set(6, 9, 4)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.camera.left = key.shadow.camera.bottom = -8
  key.shadow.camera.right = key.shadow.camera.top = 8
  key.shadow.radius = 5
  key.shadow.normalBias = 0.04
  scene.add(key)
  const rim = new THREE.DirectionalLight('#4fb3bf', 2.2)
  rim.position.set(-7, 4, -8)
  scene.add(rim)

  // ground: smooth surface with contour lines drawn at equal heights, like a map
  const plane = new THREE.PlaneGeometry(44, 44, 170, 170).rotateX(-Math.PI / 2)
  const at = plane.attributes.position
  const base = new Float32Array(at.count)
  for (let i = 0; i < at.count; i++) base[i] = ground(at.getX(i), at.getZ(i))
  plane.setAttribute('hill', new THREE.BufferAttribute(base, 1))
  const hills = { value: 1 }
  const land = new THREE.MeshStandardMaterial({ color: '#0d2b2e', roughness: 0.9 })
  land.onBeforeCompile = (s) => {
    s.uniforms.hills = hills
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float hill;\nuniform float hills;\nvarying float vHill;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y += hill * hills;\nvHill = hill;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHill;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float band = vHill * 7.0;
        float edge = abs(fract(band - 0.5) - 0.5) / max(fwidth(band), 1e-4);
        float line = (1.0 - smoothstep(0.0, 1.3, edge)) * smoothstep(0.05, 0.3, vHill);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25, 0.62, 0.64), line * 0.75);`,
      )
      .replace('#include <normal_fragment_begin>', 'vec3 faceN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));\n#include <normal_fragment_begin>\nnormal = faceN;')
  }
  const floor = new THREE.Mesh(plane, land)
  floor.receiveShadow = true
  scene.add(floor)

  const bodies = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.08 }),
    N,
  )
  const wicks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.028, 0.028, 1, 10),
    new THREE.MeshStandardMaterial({ roughness: 0.4 }),
    N,
  )
  for (const m of [bodies, wicks]) {
    m.castShadow = m.receiveShadow = true
    m.frustumCulled = false
    scene.add(m)
  }
  const points = new Float32Array(links.length * 6)
  const web = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(points, 3))
  const thread = new THREE.LineBasicMaterial({ color: '#a7f3e4', transparent: true, opacity: 0 })
  const lines = new THREE.LineSegments(web, thread)
  lines.frustumCulled = false
  scene.add(lines)

  const now = { ...VIEWS[0] }
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 }
  const M = new THREE.Matrix4()
  const Q = new THREE.Quaternion()
  const P = new THREE.Vector3()
  const K = new THREE.Vector3()

  const target = () => {
    const s = Math.min(VIEWS.length - 1, Math.max(0, scrollY / innerHeight))
    const i = Math.min(VIEWS.length - 2, Math.floor(s))
    const t = s - i
    const e = t * t * (3 - 2 * t)
    return Object.fromEntries(Object.keys(VIEWS[0]).map((k) => [k, VIEWS[i][k] + (VIEWS[i + 1][k] - VIEWS[i][k]) * e]))
  }

  function resize() {
    const w = innerWidth
    const h = canvas.clientHeight
    gl.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    gl.setSize(w, h, false)
    camera.aspect = w / h
    // words sit at the lower left; move the scene away from them
    const wide = w > 820
    camera.setViewOffset(w, h, wide ? -w * 0.17 : 0, wide ? 0 : h * 0.13, w, h)
    camera.updateProjectionMatrix()
  }

  function draw(t, dt) {
    const want = target()
    const ease = still ? 1 : 1 - Math.exp(-dt * 3.2)
    for (const k in now) now[k] += (want[k] - now[k]) * ease
    pointer.sx += (pointer.x - pointer.sx) * ease
    pointer.sy += (pointer.y - pointer.sy) * ease
    hills.value = now.hills

    candles.forEach((c, i) => {
      const v =
        c.amp * (0.62 * Math.sin(t * c.f[0] * 6 + c.p[0]) + 0.3 * Math.sin(t * c.f[1] * 6 + c.p[1]) + 0.1 * Math.sin(t * c.f[2] * 6 + c.p[2])) + c.bias
      // the wick remembers the furthest move, then slowly lets go
      c.hi = Math.max(v, 0, c.hi - dt * 0.12)
      c.lo = Math.min(v, 0, c.lo + dt * 0.12)
      const m = now.move
      const foot = c.ground * now.hills + 0.12
      const y = (p) => foot + (p - c.lo) * m // the lowest price stands on the ground
      const a = y(Math.min(0, v))
      const b = Math.max(a + 0.05, y(Math.max(0, v)))
      const rise = still ? 1 : Math.min(1, Math.max(0, t * 0.9 - i * 0.035))
      const grow = 1 - (1 - rise) ** 3
      const hue = Math.min(1, Math.abs(v) / 0.12)
      c.color.copy(FLAT).lerp(v > 0 ? UP : DOWN, hue)
      bodies.setMatrixAt(i, M.compose(P.set(c.x, foot + ((a + b) / 2 - foot) * grow, c.z), Q, K.set(c.w, (b - a) * grow + 0.001, c.w)))
      bodies.setColorAt(i, c.color)
      const top = y(c.hi) + 0.12
      const bottom = foot - 0.1
      wicks.setMatrixAt(i, M.compose(P.set(c.x, bottom + ((top - bottom) / 2) * grow, c.z), Q, K.set(1, (top - bottom) * grow + 0.001, 1)))
      wicks.setColorAt(i, c.color)
      c.top = bottom + (top - bottom) * grow
    })
    for (const m of [bodies, wicks]) {
      m.instanceMatrix.needsUpdate = true
      m.instanceColor.needsUpdate = true
    }
    links.forEach(([i, j], k) => {
      const [a, b] = [candles[i], candles[j]]
      points.set([a.x, a.top, a.z, b.x, b.top, b.z], k * 6)
    })
    web.attributes.position.needsUpdate = true
    thread.opacity = now.lines * 0.8
    lines.visible = thread.opacity > 0.01

    const portrait = Math.max(1, 1.15 / Math.max(camera.aspect, 0.62))
    const pitch = ((now.pitch + pointer.sy * 4) * Math.PI) / 180
    const turn = 0.5 + now.turn + (still ? 0 : t * 0.045) + pointer.sx * 0.16
    const r = now.radius * portrait
    camera.position.set(r * Math.cos(pitch) * Math.sin(turn), 0.9 + r * Math.sin(pitch), r * Math.cos(pitch) * Math.cos(turn))
    camera.lookAt(0, 0.9, 0)
    scene.fog.near = r * 0.95
    scene.fog.far = r * 2.1
    gl.render(scene, camera)
  }

  resize()
  addEventListener('resize', () => (resize(), still && draw(40, 0)))
  if (still) {
    draw(40, 0)
    addEventListener('scroll', () => draw(40, 0), { passive: true })
    return
  }
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return
    pointer.x = (e.clientX / innerWidth) * 2 - 1
    pointer.y = (e.clientY / innerHeight) * 2 - 1
  })
  let last = 0
  let clock = 0
  gl.setAnimationLoop((ms) => {
    const dt = Math.min(0.05, (ms - last) / 1000 || 0)
    last = ms
    if (document.hidden) return
    clock += dt
    draw(clock, dt)
  })
}

try {
  start()
} catch (e) {
  canvas.remove() // no WebGL: the page still reads fine without the scene
}
