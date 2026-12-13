import React, { MutableRefObject, useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber/native'
import * as THREE from 'three'
import { CandleShape, fitRadius, LabelBox, placeLabels, Tether, Vec3 } from './math'
import type { LabelSink } from './label-layer'

/** Terrain only: changes with volatility and layout, not with every price tick. */
export type Peak = { x: number; z: number; elevation: number; width: number }

export type SceneNode = {
  id: string
  label: string
  /** live price; a change flashes the candle's edge */
  close: number
  shape: CandleShape
  width: number
  color: string
  /** amber marker: the stock's home market is closed */
  offHours: boolean
}

export type Orbit = {
  theta: number
  phi: number
  radius: number
  /** ms timestamp of the last touch; auto-rotate waits for IDLE_MS after it */
  touchedAt: number
}
export type Picker = (nx: number, ny: number) => number | null

export const MAX_CANDLES = 25
const FOV = 45
const PITCH = 40 // degrees above the horizon
const HEIGHT = 3
const HALF = 18 // terrain half-size; runs out past the fog so there's no visible edge
const SEG = 72
const IDLE_MS = 5_000
const SPIN = 0.1 // rad/s
const BG = new THREE.Color('#0b0d10')
const LOW = new THREE.Color('#0e1a1c')
const HIGH = new THREE.Color('#1d5a63')
const TICK_UP = new THREE.Color('#86EFAC')
const TICK_DOWN = new THREE.Color('#FCA5A5')

function heightAt(peaks: Peak[], scale: number, x: number, z: number) {
  let h = 0
  for (const n of peaks) {
    const s = 0.4 + n.width * 0.4
    const d2 = (x - n.x) ** 2 + (z - n.z) ** 2
    h += n.elevation * scale * HEIGHT * Math.exp(-d2 / (2 * s * s))
  }
  return h
}

/** Highest ground under the candle's footprint, so a slope never buries part of the body. */
function groundAt(peaks: Peak[], scale: number, p: Peak) {
  const r = p.width / 2
  let y = heightAt(peaks, scale, p.x, p.z)
  for (const dx of [-r, 0, r]) for (const dz of [-r, 0, r]) y = Math.max(y, heightAt(peaks, scale, p.x + dx, p.z + dz))
  return y + 0.02
}

function Heightfield({ peaks, scale }: { peaks: Peak[]; scale: number }) {
  const geom = useMemo(() => {
    const g = new THREE.PlaneGeometry(2, 2, SEG, SEG)
    g.rotateX(-Math.PI / 2)
    // fine grid under the candles, coarse towards the horizon
    const warp = (u: number) => HALF * u * (0.3 + 0.7 * u * u)
    const pos = g.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, warp(pos.getX(i)), 0, warp(pos.getZ(i)))
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), HALF * 2)
    return g
  }, [])
  useEffect(() => {
    const pos = geom.attributes.position as THREE.BufferAttribute
    const col = geom.attributes.color as THREE.BufferAttribute
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const h = heightAt(peaks, scale, pos.getX(i), pos.getZ(i))
      pos.setY(i, h)
      c.copy(LOW).lerp(HIGH, Math.min(1, h / HEIGHT))
      col.setXYZ(i, c.r, c.g, c.b)
    }
    pos.needsUpdate = true
    col.needsUpdate = true
    geom.computeVertexNormals()
  }, [geom, peaks, scale])
  useEffect(() => () => geom.dispose(), [geom])
  return (
    <group>
      <mesh geometry={geom}>
        <meshStandardMaterial vertexColors roughness={0.95} metalness={0} />
      </mesh>
      <mesh geometry={geom} position={[0, 0.01, 0]}>
        <meshBasicMaterial color="#3a6a72" wireframe transparent opacity={0.22} />
      </mesh>
    </group>
  )
}

/** What is on screen right now; eases towards the target so every change is a short tween. */
type Live = {
  x: number
  z: number
  y: number
  bodyLow: number
  bodyHigh: number
  top: number
  width: number
  color: THREE.Color
  close: number
  flash: number
  flashUp: boolean
}

const M = new THREE.Matrix4()
const Q = new THREE.Quaternion()
const ID = new THREE.Quaternion()
const S = new THREE.Vector3()
const P = new THREE.Vector3()
const D = new THREE.Vector3()
const C = new THREE.Color()
const Y = new THREE.Vector3(0, 1, 0)
const FIELDS = ['x', 'z', 'y', 'bodyLow', 'bodyHigh', 'top', 'width'] as const

type SceneState = { live: MutableRefObject<Live[]>; hit: MutableRefObject<THREE.InstancedMesh | null> }

function Candles({
  nodes,
  peaks,
  scale,
  tethers,
  selected,
  live,
  hit,
}: SceneState & {
  nodes: SceneNode[]
  peaks: Peak[]
  scale: number
  tethers: Tether[]
  selected: number | null
}) {
  const body = useRef<THREE.InstancedMesh>(null)
  const edge = useRef<THREE.InstancedMesh>(null)
  const wick = useRef<THREE.InstancedMesh>(null)
  const cap = useRef<THREE.InstancedMesh>(null)
  const dot = useRef<THREE.InstancedMesh>(null)
  const link = useRef<THREE.InstancedMesh>(null)
  const byId = useRef(new Map<string, Live>())
  const dirty = useRef(true)

  const targets = useMemo(
    () =>
      nodes.map((n, i) => ({
        ...n.shape,
        x: peaks[i].x,
        z: peaks[i].z,
        y: groundAt(peaks, scale, peaks[i]),
        width: n.width,
        color: new THREE.Color(n.color),
      })),
    [nodes, peaks, scale],
  )

  useEffect(() => {
    const next = new Map<string, Live>()
    live.current = nodes.map((n, i) => {
      const t = targets[i]
      const l = byId.current.get(n.id) ?? {
        ...t,
        bodyLow: 0, // new candles grow out of the ground
        bodyHigh: 0.02,
        top: 0.02,
        color: t.color.clone(),
        close: n.close,
        flash: 0,
        flashUp: true,
      }
      if (n.close !== l.close) {
        l.flashUp = n.close > l.close
        l.flash = 1
        l.close = n.close
      }
      next.set(n.id, l)
      return l
    })
    byId.current = next
    dirty.current = true
  }, [nodes, targets, live])
  useEffect(() => {
    dirty.current = true
  }, [selected, tethers])

  useFrame((_, delta) => {
    const ls = live.current
    const [b, e, w, c, d, h, k] = [body, edge, wick, cap, dot, hit, link].map((r) => r.current)
    if (!dirty.current || !b || !e || !w || !c || !d || !h || !k || ls.length !== targets.length) return
    const dt = Math.min(delta, 0.05)
    const ease = 1 - Math.exp(-dt * 10) // ~95% of the way in 300 ms
    let moving = false
    let caps = 0
    let dots = 0
    ls.forEach((l, i) => {
      const t = targets[i]
      for (const f of FIELDS) {
        const gap = t[f] - l[f]
        if (Math.abs(gap) > 0.002) {
          l[f] += gap * ease
          moving = true
        } else l[f] = t[f]
      }
      l.color.lerp(t.color, ease)
      if (l.flash > 0) {
        l.flash = Math.max(0, l.flash - dt / 0.6)
        moving = true
      }
      const dim = selected != null && selected !== i ? 0.6 : 0
      const tall = l.bodyHigh - l.bodyLow
      const mid = l.y + (l.bodyLow + l.bodyHigh) / 2

      b.setMatrixAt(i, M.compose(P.set(l.x, mid, l.z), ID, S.set(l.width, tall, l.width)))
      b.setColorAt(i, C.copy(l.color).lerp(BG, dim))
      const grow = l.flash > 0 ? 0.04 + 0.1 * l.flash : 0
      e.setMatrixAt(i, M.compose(P, ID, grow ? S.set(l.width + grow, tall + grow, l.width + grow) : S.set(0, 0, 0)))
      e.setColorAt(i, C.copy(l.flashUp ? TICK_UP : TICK_DOWN))
      w.setMatrixAt(i, M.compose(P.set(l.x, l.y + l.top / 2, l.z), ID, S.set(0.035, l.top, 0.035)))
      w.setColorAt(i, C.copy(l.color).lerp(BG, dim))
      // generous invisible box, so a flat candle is still easy to tap
      const reach = Math.max(0.55, l.width)
      const high = Math.max(0.6, l.top + 0.15)
      h.setMatrixAt(i, M.compose(P.set(l.x, l.y + high / 2, l.z), ID, S.set(reach, high, reach)))

      const capW = l.width * 0.75
      if (t.clampedTop) c.setMatrixAt(caps++, M.compose(P.set(l.x, l.y + l.top, l.z), ID, S.set(capW, 0.06, capW)))
      if (t.clampedBottom) c.setMatrixAt(caps++, M.compose(P.set(l.x, l.y + 0.03, l.z), ID, S.set(capW, 0.06, capW)))
      if (nodes[i].offHours)
        d.setMatrixAt(
          dots++,
          M.compose(P.set(l.x + l.width / 2 + 0.1, l.y + l.bodyHigh + 0.1, l.z), ID, S.setScalar(0.07)),
        )
    })
    tethers.forEach((t, n) => {
      const a = ls[t.i]
      const z = ls[t.j]
      P.set(a.x, a.y + a.top, a.z)
      D.set(z.x, z.y + z.top, z.z).sub(P)
      const len = D.length() || 1e-6
      P.addScaledVector(D, 0.5)
      Q.setFromUnitVectors(Y, D.divideScalar(len))
      const thick = 0.008 + 0.03 * t.strength
      k.setMatrixAt(n, M.compose(P, Q, S.set(thick, len, thick)))
      k.setColorAt(n, C.set(t.rho > 0 ? '#5EEAD4' : '#A78BFA').lerp(BG, 0.7 - 0.5 * t.strength))
    })
    b.count = e.count = w.count = h.count = ls.length
    c.count = caps
    d.count = dots
    k.count = tethers.length
    for (const m of [b, e, w, c, d, h, k]) {
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
    h.boundingSphere = null // cached by three for picking
    dirty.current = moving
  })

  const links = (MAX_CANDLES * (MAX_CANDLES - 1)) / 2
  return (
    <group>
      <instancedMesh ref={body} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.45} metalness={0} />
      </instancedMesh>
      <instancedMesh ref={edge} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial side={THREE.BackSide} />
      </instancedMesh>
      <instancedMesh ref={wick} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false}>
        <cylinderGeometry args={[1, 1, 1, 8, 1]} />
        <meshStandardMaterial roughness={0.6} />
      </instancedMesh>
      <instancedMesh ref={cap} args={[undefined, undefined, MAX_CANDLES * 2]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#eef1f5" />
      </instancedMesh>
      <instancedMesh ref={dot} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false}>
        <sphereGeometry args={[1, 12, 8]} />
        <meshBasicMaterial color="#f5a524" />
      </instancedMesh>
      <instancedMesh ref={link} args={[undefined, undefined, links]} frustumCulled={false}>
        <cylinderGeometry args={[1, 1, 1, 6, 1]} />
        <meshBasicMaterial />
      </instancedMesh>
      <instancedMesh ref={hit} args={[undefined, undefined, MAX_CANDLES]} visible={false} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial />
      </instancedMesh>
    </group>
  )
}

/** Orbits the scene, refits whenever `fitKey` or the canvas size changes, and drifts when nobody is touching. */
function CameraRig({
  orbit,
  fitKey,
  peaks,
  nodes,
  scale,
  still,
}: {
  orbit: MutableRefObject<Orbit>
  fitKey: string
  peaks: Peak[]
  nodes: SceneNode[]
  scale: number
  still: boolean
}) {
  const { camera, size } = useThree()
  const cur = useRef<{ theta: number; phi: number; radius: number; y: number } | null>(null)
  const centreY = useRef(0.8)
  useEffect(() => {
    if (!peaks.length || !size.width || !size.height) return
    const points: Vec3[] = []
    let top = 0
    peaks.forEach((p, i) => {
      const y = groundAt(peaks, scale, p)
      const high = y + nodes[i].shape.top + 0.25
      top = Math.max(top, high)
      for (const dx of [-0.5, 0.5])
        for (const dz of [-0.5, 0.5]) {
          const x = p.x + dx * p.width
          const z = p.z + dz * p.width
          points.push([x, 0, z], [x, high, z])
        }
    })
    centreY.current = top / 2
    const o = orbit.current
    o.phi = ((90 - PITCH) * Math.PI) / 180
    o.radius = fitRadius(points, centreY.current, PITCH, FOV, size.width / size.height)
    // refit only when the view changes: a price tick must not undo the user's own zoom
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, size.width, size.height])
  useFrame((_, delta) => {
    const o = orbit.current
    const dt = Math.min(delta, 0.05)
    const idle = Date.now() - o.touchedAt
    if (!still && idle > IDLE_MS) o.theta += SPIN * dt * Math.min(1, (idle - IDLE_MS) / 1500)
    const c = (cur.current ??= { theta: o.theta - 0.5, phi: o.phi, radius: o.radius * 1.5, y: centreY.current })
    const ease = 1 - Math.exp(-dt * (idle < 400 ? 14 : 5))
    c.theta += (o.theta - c.theta) * ease
    c.phi += (o.phi - c.phi) * ease
    c.radius += (o.radius - c.radius) * ease
    c.y += (centreY.current - c.y) * ease
    camera.position.set(
      c.radius * Math.sin(c.phi) * Math.sin(c.theta),
      c.y + c.radius * Math.cos(c.phi),
      c.radius * Math.sin(c.phi) * Math.cos(c.theta),
    )
    camera.lookAt(0, c.y, 0)
  })
  return null
}

/** Exposes picking and screen-space labels to the RN layer. */
function Bridge({
  live,
  hit,
  pickerRef,
  nodes,
  selected,
  revealAll,
  labels,
}: SceneState & {
  pickerRef: MutableRefObject<Picker | null>
  nodes: SceneNode[]
  selected: number | null
  revealAll: boolean
  labels: LabelSink
}) {
  const { camera, size } = useThree()
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  useEffect(() => {
    pickerRef.current = (nx, ny) => {
      const m = hit.current
      if (!m) return null
      raycaster.setFromCamera(new THREE.Vector2(nx, ny), camera)
      return raycaster.intersectObject(m, false)[0]?.instanceId ?? null
    }
  }, [camera, hit, pickerRef, raycaster])
  // the selected candle's label always shows, then larger candles win
  const order = useMemo(() => {
    const rank = (i: number) => (i === selected ? Infinity : nodes[i].width)
    return nodes.map((_, i) => i).sort((a, b) => rank(b) - rank(a))
  }, [nodes, selected])
  const last = useRef(0)
  const sent = useRef('')
  useFrame(() => {
    const now = Date.now()
    if (now - last.current < 50) return
    last.current = now
    const boxes: LabelBox[] = []
    for (const i of order) {
      const l = live.current[i]
      if (!l) continue
      P.set(l.x, l.y + l.top + 0.12, l.z).project(camera)
      const x = Math.round(((P.x + 1) / 2) * size.width)
      const y = Math.round(((1 - P.y) / 2) * size.height)
      if (P.z < 1 && x > 8 && x < size.width - 8 && y > 8 && y < size.height)
        boxes.push({ i, x, y, text: nodes[i].label })
    }
    const shown = placeLabels(boxes, revealAll)
    const key = JSON.stringify(shown)
    if (key === sent.current || !labels.current) return
    sent.current = key
    labels.current(shown)
  })
  return null
}

export function TerrainScene(props: {
  /** nodes[i] stands on peaks[i]; at most MAX_CANDLES */
  nodes: SceneNode[]
  peaks: Peak[]
  tethers: Tether[]
  /** 1 = as-is; slider toward Defensive flattens */
  scale: number
  selected: number | null
  orbit: MutableRefObject<Orbit>
  pickerRef: MutableRefObject<Picker | null>
  fitKey: string
  /** pauses the idle rotation, e.g. while a sheet covers the map */
  still: boolean
  revealAll: boolean
  labels: LabelSink
}) {
  const live = useRef<Live[]>([])
  const hit = useRef<THREE.InstancedMesh | null>(null)
  const { nodes, peaks, scale, selected } = props
  return (
    <Canvas flat camera={{ position: [0, 9, 12], fov: FOV, near: 0.1, far: 120 }} style={{ flex: 1 }}>
      <color attach="background" args={['#0b0d10']} />
      <fog attach="fog" args={['#0b0d10', 14, 34]} />
      <ambientLight intensity={1.5} />
      <directionalLight position={[6, 10, 4]} intensity={2} />
      <directionalLight position={[-6, 4, -6]} intensity={0.6} />
      <CameraRig
        orbit={props.orbit}
        fitKey={props.fitKey}
        peaks={peaks}
        nodes={nodes}
        scale={scale}
        still={props.still}
      />
      <Heightfield peaks={peaks} scale={scale} />
      <Candles
        nodes={nodes}
        peaks={peaks}
        scale={scale}
        tethers={props.tethers}
        selected={selected}
        live={live}
        hit={hit}
      />
      <Bridge
        live={live}
        hit={hit}
        pickerRef={props.pickerRef}
        nodes={nodes}
        selected={selected}
        revealAll={props.revealAll}
        labels={props.labels}
      />
    </Canvas>
  )
}
