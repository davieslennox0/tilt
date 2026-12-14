import React, { MutableRefObject, useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber/native'
import * as THREE from 'three'
import {
  CANDLE_HEIGHT,
  CandleShape,
  fitRadius,
  LabelBox,
  placeLabels,
  Rect,
  RowPlace,
  rowTheta,
  Tether,
  Vec3,
} from './math'
import { useWalletBusy } from '@/features/wallet/use-wallet'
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
  /** one of the window's top movers: gets a beam of light */
  beam: boolean
  /** how far the amber drift ring reaches past the body; null for no ring */
  ring: number | null
}

/** One bar of the history row, oldest first in the array. */
export type RowCandle = { shape: CandleShape; color: string }
/** `index` is the focused node; `linked` are the nodes joined to it, which stay solid. */
export type Focus = { id: string; index: number; linked: Set<number>; place: RowPlace; row: RowCandle[] }

export type Orbit = {
  theta: number
  phi: number
  radius: number
  /** ms timestamp of the last touch; auto-rotate waits for IDLE_MS after it */
  touchedAt: number
  /** extra turn from tilting the phone, on top of the user's own drag */
  tilt?: { theta: number; phi: number }
}
export type Picker = (nx: number, ny: number) => number | null

export const MAX_CANDLES = 25
const FOV = 45
const PITCH = 40 // degrees above the horizon
const HEIGHT = 3
const HALF = 18 // terrain half-size; runs out past the fog so there's no visible edge
const SEG = 72
const FOCUS_PITCH = 26
const FOCUS_MS = 600
const GHOST = 0.15 // opacity of candles that have nothing to do with the focused one
const FLATTEN = 0.8 // how far the hills sink in focus, so they don't hide the row
const MAX_ROW = 180
const BEAM = 3.2 // height of the light above a top mover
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

/** 0 = whole map, 1 = focused; moves over FOCUS_MS. */
type Fade = MutableRefObject<number>
const smooth = (t: number) => t * t * (3 - 2 * t)
const sink = (fade: number) => 1 - FLATTEN * smooth(fade)

/** Ground height, in focus, under the focused candle and its row. */
function rowBase(peaks: Peak[], scale: number, p: RowPlace) {
  let y = 0
  for (let k = 0; k <= 24; k++) {
    const d = ((p.gap + p.length) * k) / 24
    y = Math.max(y, heightAt(peaks, scale, p.x + p.dx * d, p.z + p.dz * d))
  }
  return y * (1 - FLATTEN) + 0.05
}

function Heightfield({ peaks, scale, fade }: { peaks: Peak[]; scale: number; fade: Fade }) {
  const group = useRef<THREE.Group>(null)
  useFrame(() => {
    group.current?.scale.setY(sink(fade.current))
  })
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
    <group ref={group}>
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
  /** y as drawn, after the focus mode flattening */
  base: number
  low: number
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
/** Green and red candles give off their own colour; grey ones stay matt. */
const glow = (shader: { fragmentShader: string }) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <emissivemap_fragment>',
    `#include <emissivemap_fragment>
    vec3 own = diffuseColor.rgb;
    float hue = max(own.r, max(own.g, own.b)) - min(own.r, min(own.g, own.b));
    totalEmissiveRadiance += own * 0.35 * smoothstep(0.1, 0.3, hue);`,
  )
}
/** Open tube, white at the bottom and black at the top: drawn additively, it fades out upwards. */
const beamGeometry = () => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true)
  const y = g.attributes.position as THREE.BufferAttribute
  const c = new Float32Array(y.count * 3)
  for (let i = 0; i < y.count; i++) c.fill(y.getY(i) > 0 ? 0 : 1, i * 3, i * 3 + 3)
  g.setAttribute('color', new THREE.BufferAttribute(c, 3))
  return g
}
/** Two nested tubes make the edge look soft. */
const BEAM_TUBES = [0.55, 0.22]
const NONE = new THREE.Matrix4().makeScale(0, 0, 0)
const FIELDS = ['x', 'z', 'y', 'low', 'bodyLow', 'bodyHigh', 'top', 'width'] as const

type SceneState = { live: MutableRefObject<Live[]>; hit: MutableRefObject<THREE.InstancedMesh | null> }

function Candles({
  nodes,
  peaks,
  scale,
  tethers,
  focus,
  base,
  fade,
  live,
  hit,
}: SceneState & {
  nodes: SceneNode[]
  peaks: Peak[]
  scale: number
  tethers: Tether[]
  focus: Focus | null
  base: number
  fade: Fade
}) {
  const ghostBody = useRef<THREE.InstancedMesh>(null)
  const ghostWick = useRef<THREE.InstancedMesh>(null)
  /** the current focus, or the last one while the map fades back in */
  const view = useRef<{ focus: Focus; base: number } | null>(null)
  const drawnFade = useRef(0)
  const body = useRef<THREE.InstancedMesh>(null)
  const edge = useRef<THREE.InstancedMesh>(null)
  const wick = useRef<THREE.InstancedMesh>(null)
  const cap = useRef<THREE.InstancedMesh>(null)
  const dot = useRef<THREE.InstancedMesh>(null)
  const link = useRef<THREE.InstancedMesh>(null)
  const beam = useRef<THREE.InstancedMesh>(null)
  const ring = useRef<THREE.InstancedMesh>(null)
  const tube = useMemo(beamGeometry, [])
  useEffect(() => () => tube.dispose(), [tube])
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
        base: t.y,
        low: 0,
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
    if (focus) view.current = { focus, base }
    dirty.current = true
  }, [focus, base, tethers])

  useFrame((_, delta) => {
    const ls = live.current
    const [b, e, w, c, d, h, k, gb, gw, bm, rg] = [
      body,
      edge,
      wick,
      cap,
      dot,
      hit,
      link,
      ghostBody,
      ghostWick,
      beam,
      ring,
    ].map((r) => r.current)
    if (!dirty.current && fade.current === drawnFade.current) return
    if (!b || !e || !w || !c || !d || !h || !k || !gb || !gw || !bm || !rg || ls.length !== targets.length) return
    const f = smooth((drawnFade.current = fade.current))
    const v = f > 0 ? view.current : null
    const isGhost = (i: number) => !!v && i !== v.focus.index && !v.focus.linked.has(i)
    for (const g of [gb, gw]) (g.material as THREE.Material).opacity = 1 - (1 - GHOST) * f
    const dt = Math.min(delta, 0.05)
    const ease = 1 - Math.exp(-dt * 10) // ~95% of the way in 300 ms
    let moving = false
    let caps = 0
    let dots = 0
    let beams = 0
    let rings = 0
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
      l.base = l.y * sink(drawnFade.current)
      if (v && i === v.focus.index) l.base += (v.base - l.base) * f
      const ghost = isGhost(i)
      const [solidBody, solidWick, otherBody, otherWick] = ghost ? [gb, gw, b, w] : [b, w, gb, gw]
      const tall = l.bodyHigh - l.bodyLow
      const mid = l.base + (l.bodyLow + l.bodyHigh) / 2

      M.compose(P.set(l.x, l.base + (l.low + l.top) / 2, l.z), ID, S.set(0.035, l.top - l.low, 0.035))
      solidWick.setMatrixAt(i, M)
      solidWick.setColorAt(i, l.color)
      otherWick.setMatrixAt(i, NONE)
      solidBody.setMatrixAt(i, M.compose(P.set(l.x, mid, l.z), ID, S.set(l.width, tall, l.width)))
      solidBody.setColorAt(i, l.color)
      otherBody.setMatrixAt(i, NONE)
      const grow = l.flash > 0 && !ghost ? 0.04 + 0.1 * l.flash : 0
      e.setMatrixAt(i, M.compose(P, ID, grow ? S.set(l.width + grow, tall + grow, l.width + grow) : S.set(0, 0, 0)))
      e.setColorAt(i, C.copy(l.flashUp ? TICK_UP : TICK_DOWN))
      // generous invisible box, so a flat candle is still easy to tap
      const reach = Math.max(0.55, l.width)
      const high = Math.max(0.6, l.top + 0.15)
      h.setMatrixAt(i, M.compose(P.set(l.x, l.base + high / 2, l.z), ID, S.set(reach, high, reach)))

      if (ghost) return
      if (nodes[i].beam)
        for (const r of BEAM_TUBES) {
          const high = BEAM * (1 - f) || 1e-6
          bm.setMatrixAt(
            beams,
            M.compose(P.set(l.x, l.base + l.bodyHigh + high / 2, l.z), ID, S.set(l.width * r, high, l.width * r)),
          )
          bm.setColorAt(beams++, l.color)
        }
      const reachOut = nodes[i].ring
      if (reachOut != null) {
        const r = l.width * 0.71 + reachOut
        rg.setMatrixAt(rings++, M.compose(P.set(l.x, l.base + l.bodyHigh + 0.02, l.z), ID, S.set(r, 1, r)))
      }
      const capW = l.width * 0.75
      if (t.clampedTop) c.setMatrixAt(caps++, M.compose(P.set(l.x, l.base + l.top, l.z), ID, S.set(capW, 0.06, capW)))
      if (t.clampedBottom) c.setMatrixAt(caps++, M.compose(P.set(l.x, l.base + 0.03, l.z), ID, S.set(capW, 0.06, capW)))
      if (nodes[i].offHours)
        d.setMatrixAt(
          dots++,
          M.compose(P.set(l.x + l.width / 2 + 0.1, l.base + l.bodyHigh + 0.1, l.z), ID, S.setScalar(0.07)),
        )
    })
    tethers.forEach((t, n) => {
      const a = ls[t.i]
      const z = ls[t.j]
      P.set(a.x, a.base + a.top, a.z)
      D.set(z.x, z.base + z.top, z.z).sub(P)
      const len = D.length() || 1e-6
      P.addScaledVector(D, 0.5)
      Q.setFromUnitVectors(Y, D.divideScalar(len))
      const mine = !v || t.i === v.focus.index || t.j === v.focus.index
      const thick = (0.008 + 0.03 * t.strength) * (mine ? 1 : 1 - f)
      k.setMatrixAt(n, M.compose(P, Q, S.set(thick, len, thick)))
      k.setColorAt(n, C.set(t.rho > 0 ? '#5EEAD4' : '#A78BFA').lerp(BG, 0.7 - 0.5 * t.strength))
    })
    b.count = e.count = w.count = h.count = gb.count = gw.count = ls.length
    c.count = caps
    d.count = dots
    k.count = tethers.length
    bm.count = beams
    rg.count = rings
    gb.visible = gw.visible = f > 0
    for (const m of [b, e, w, c, d, h, k, gb, gw, bm, rg]) {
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
        <meshStandardMaterial roughness={0.45} metalness={0} onBeforeCompile={glow} />
      </instancedMesh>
      <instancedMesh ref={edge} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial side={THREE.BackSide} />
      </instancedMesh>
      <instancedMesh ref={wick} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false}>
        <cylinderGeometry args={[1, 1, 1, 8, 1]} />
        <meshStandardMaterial roughness={0.6} onBeforeCompile={glow} />
      </instancedMesh>
      <instancedMesh ref={ghostBody} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.45} transparent depthWrite={false} onBeforeCompile={glow} />
      </instancedMesh>
      <instancedMesh ref={ghostWick} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false} visible={false}>
        <cylinderGeometry args={[1, 1, 1, 8, 1]} />
        <meshStandardMaterial roughness={0.6} transparent depthWrite={false} onBeforeCompile={glow} />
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
      <instancedMesh ref={beam} args={[tube, undefined, MAX_CANDLES * 2]} frustumCulled={false}>
        <meshBasicMaterial
          vertexColors
          transparent
          opacity={0.3}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
          fog={false}
        />
      </instancedMesh>
      <instancedMesh ref={ring} args={[undefined, undefined, MAX_CANDLES]} frustumCulled={false}>
        <cylinderGeometry args={[1, 1, 0.05, 40, 1, true]} />
        <meshBasicMaterial color="#f5a524" side={THREE.DoubleSide} />
      </instancedMesh>
      <instancedMesh ref={hit} args={[undefined, undefined, MAX_CANDLES]} visible={false} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial />
      </instancedMesh>
    </group>
  )
}

/** The selected timeframe's bars, newest next to the focused candle and running back across the map. */
function HistoryRow({ focus, base, fade }: { focus: Focus | null; base: number; fade: Fade }) {
  const body = useRef<THREE.InstancedMesh>(null)
  const wick = useRef<THREE.InstancedMesh>(null)
  const rail = useRef<THREE.Mesh>(null)
  const view = useRef<{ focus: Focus; base: number } | null>(null)
  const dirty = useRef(false)
  const drawnFade = useRef(0)
  useEffect(() => {
    if (focus) view.current = { focus, base }
    dirty.current = true
  }, [focus, base])
  useFrame(() => {
    const [b, w, r, v] = [body.current, wick.current, rail.current, view.current]
    if (!b || !w || !r || !v || (!dirty.current && fade.current === drawnFade.current)) return
    dirty.current = false
    const f = smooth((drawnFade.current = fade.current))
    const { place: p, row } = v.focus
    const step = p.length / p.bars
    const n = Math.min(row.length, p.bars, MAX_ROW)
    Q.setFromAxisAngle(Y, Math.atan2(p.dx, p.dz))
    const thick = Math.min(0.022, step * 0.22)
    for (let k = 0; k < n; k++) {
      const { shape: s, color } = row[row.length - 1 - k]
      const d = p.gap + (k + 0.5) * step
      const [x, z] = [p.x + p.dx * d, p.z + p.dz * d]
      M.compose(
        P.set(x, v.base + ((s.bodyLow + s.bodyHigh) / 2) * f, z),
        Q,
        S.set(0.16, (s.bodyHigh - s.bodyLow) * f, step * 0.7),
      )
      b.setMatrixAt(k, M)
      M.compose(P.set(x, v.base + ((s.low + s.top) / 2) * f, z), Q, S.set(thick, (s.top - s.low) * f, thick))
      w.setMatrixAt(k, M)
      b.setColorAt(k, C.set(color))
      w.setColorAt(k, C)
    }
    b.count = w.count = n
    b.visible = w.visible = r.visible = f > 0
    const mid = p.gap + p.length / 2
    r.position.set(p.x + p.dx * mid, v.base - 0.02, p.z + p.dz * mid)
    r.quaternion.copy(Q)
    r.scale.set(0.3, 0.015, p.length * f || 1e-6)
    for (const m of [b, w]) {
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
  })
  return (
    <group>
      <instancedMesh ref={body} args={[undefined, undefined, MAX_ROW]} frustumCulled={false} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.45} metalness={0} onBeforeCompile={glow} />
      </instancedMesh>
      <instancedMesh ref={wick} args={[undefined, undefined, MAX_ROW]} frustumCulled={false} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.6} onBeforeCompile={glow} />
      </instancedMesh>
      <mesh ref={rail} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#1c3a40" />
      </mesh>
    </group>
  )
}

type Cam = { theta: number; phi: number; radius: number; c: Vec3 }
const phiOf = (pitch: number) => ((90 - pitch) * Math.PI) / 180
const mix = (a: Cam, b: Cam, k: number): Cam => ({
  theta: a.theta + (b.theta - a.theta) * k,
  phi: a.phi + (b.phi - a.phi) * k,
  radius: a.radius + (b.radius - a.radius) * k,
  c: [0, 1, 2].map((i) => a.c[i] + (b.c[i] - a.c[i]) * k) as Vec3,
})

/**
 * Orbits the scene, refits whenever `fitKey` or the canvas size changes, and drifts when nobody is touching.
 * Going into, between and out of focus is a FOCUS_MS tween; the fade runs on the same clock.
 */
function CameraRig({
  orbit,
  fitKey,
  peaks,
  nodes,
  scale,
  still,
  focus,
  base,
  fade,
}: {
  orbit: MutableRefObject<Orbit>
  fitKey: string
  peaks: Peak[]
  nodes: SceneNode[]
  scale: number
  still: boolean
  focus: Focus | null
  base: number
  fade: Fade
}) {
  const { camera, size } = useThree()
  const cur = useRef<Cam | null>(null)
  const centre = useRef<Vec3>([0, 0.8, 0])
  const tween = useRef<{ from: Cam; at: number } | null>(null)
  const shown = useRef<string | null>(null)
  const home = useRef<number | null>(null)
  const focusId = focus?.id ?? null
  useEffect(() => {
    if (!peaks.length || !size.width || !size.height) return
    const aspect = size.width / size.height
    const o = orbit.current
    const changed = shown.current !== focusId
    if (changed) {
      if (cur.current) tween.current = { from: cur.current, at: Date.now() }
      if (shown.current == null) home.current = o.theta
      shown.current = focusId
    }
    if (focus) {
      const p = focus.place
      const at = (d: number): [number, number] => [p.x + p.dx * d, p.z + p.dz * d]
      const [cx, cz] = at(p.length * 0.3)
      const c: Vec3 = [cx, base + CANDLE_HEIGHT * 0.5, cz]
      const points: Vec3[] = []
      const add = (x: number, y: number, z: number) => points.push([x - cx, y, z - cz])
      for (const d of [-p.gap, p.gap + p.length])
        for (const y of [base, base + CANDLE_HEIGHT + 0.35]) add(at(d)[0], y, at(d)[1])
      if (changed) {
        o.theta = rowTheta(p, o.theta)
        o.phi = phiOf(FOCUS_PITCH)
      }
      centre.current = c
      o.radius = fitRadius(points, c[1], FOCUS_PITCH, FOV, aspect, o.theta)
      return
    }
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
    centre.current = [0, top / 2, 0]
    if (changed && home.current != null) o.theta = home.current
    o.phi = phiOf(PITCH)
    o.radius = fitRadius(points, top / 2, PITCH, FOV, aspect)
    // refit only when the view changes: a price tick must not undo the user's own zoom
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, focusId, size.width, size.height])
  useFrame((_, delta) => {
    const o = orbit.current
    const dt = Math.min(delta, 0.05)
    const idle = Date.now() - o.touchedAt
    if (!still && !o.tilt && !tween.current && idle > IDLE_MS)
      o.theta += SPIN * dt * Math.min(1, (idle - IDLE_MS) / 1500)
    // only on the open map: focus mode has its own framing
    const lean = still || !o.tilt ? { theta: 0, phi: 0 } : o.tilt
    const to: Cam = {
      theta: o.theta + lean.theta,
      phi: Math.min(1.35, Math.max(0.25, o.phi + lean.phi)),
      radius: o.radius,
      c: centre.current,
    }
    const was = (cur.current ??= { ...to, theta: o.theta - 0.5, radius: o.radius * 1.5 })
    const aim = focusId ? 1 : 0
    const tw = tween.current
    if (tw) {
      const k = Math.min(1, (Date.now() - tw.at) / FOCUS_MS)
      cur.current = mix(tw.from, to, smooth(k))
      fade.current = aim ? Math.max(fade.current, k) : Math.min(fade.current, 1 - k)
      if (k === 1) tween.current = null
    } else {
      cur.current = mix(was, to, 1 - Math.exp(-dt * (idle < 400 ? 14 : 5)))
      fade.current = aim
    }
    const { theta, phi, radius, c } = cur.current
    camera.position.set(
      c[0] + radius * Math.sin(phi) * Math.sin(theta),
      c[1] + radius * Math.cos(phi),
      c[2] + radius * Math.sin(phi) * Math.cos(theta),
    )
    camera.lookAt(c[0], c[1], c[2])
  })
  return null
}

/** Exposes picking and screen-space labels to the RN layer. */
function Bridge({
  live,
  hit,
  pickerRef,
  nodes,
  tethers,
  focus,
  revealAll,
  labels,
}: SceneState & {
  pickerRef: MutableRefObject<Picker | null>
  nodes: SceneNode[]
  tethers: Tether[]
  focus: Focus | null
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
  // the focused candle's label always shows, then larger candles win; faded candles have none
  const order = useMemo(() => {
    const rank = (i: number) => (i === focus?.index ? Infinity : nodes[i].width)
    return nodes
      .map((_, i) => i)
      .filter((i) => !focus || i === focus.index || focus.linked.has(i))
      .sort((a, b) => rank(b) - rank(a))
  }, [nodes, focus])
  const last = useRef(0)
  const sent = useRef('')
  useFrame(() => {
    const now = Date.now()
    if (now - last.current < 50) return
    last.current = now
    const boxes: LabelBox[] = []
    const bodies: Rect[] = []
    const toScreen = (x: number, y: number, z: number) => {
      P.set(x, y, z).project(camera)
      return { x: ((P.x + 1) / 2) * size.width, y: ((1 - P.y) / 2) * size.height, ahead: P.z < 1 }
    }
    const visible = (x: number, y: number) => x > 8 && x < size.width - 8 && y > 18 && y < size.height
    for (const i of order) {
      const l = live.current[i]
      if (!l) continue
      const tip = toScreen(l.x, l.base + l.top, l.z)
      if (!tip.ahead) continue
      const r: Rect = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
      for (const dx of [-0.5, 0.5])
        for (const dz of [-0.5, 0.5])
          for (const y of [l.bodyLow, l.bodyHigh]) {
            const q = toScreen(l.x + dx * l.width, l.base + y, l.z + dz * l.width)
            r.x0 = Math.min(r.x0, q.x)
            r.x1 = Math.max(r.x1, q.x)
            r.y0 = Math.min(r.y0, q.y)
            r.y1 = Math.max(r.y1, q.y)
          }
      bodies.push(r)
      // seen from above, a wide body's far edge can be higher on screen than a short wick's tip
      const x = Math.round(tip.x)
      const y = Math.floor(Math.min(tip.y, r.y0)) - 3
      if (visible(x, y)) boxes.push({ i, x, y, text: nodes[i].label, must: i === focus?.index })
    }
    if (focus)
      for (const t of tethers) {
        if (t.i !== focus.index && t.j !== focus.index) continue
        const [a, b] = [live.current[t.i], live.current[t.j]]
        if (!a || !b) continue
        const q = toScreen((a.x + b.x) / 2, (a.base + a.top + b.base + b.top) / 2, (a.z + b.z) / 2)
        const [x, y] = [Math.round(q.x), Math.round(q.y) + 8]
        const other = t.i === focus.index ? t.j : t.i
        if (q.ahead && visible(x, y))
          boxes.splice(1, 0, { i: 1000 + other, x, y, text: `ρ ${t.rho.toFixed(2)}`, rho: true })
      }
    const shown = placeLabels(boxes, bodies, revealAll ? 5 : 2)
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
  focus: Focus | null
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
  const walletOpen = useWalletBusy()
  const fade = useRef(0)
  const { nodes, peaks, scale, focus, tethers } = props
  const base = useMemo(() => (focus ? rowBase(peaks, scale, focus.place) : 0), [peaks, scale, focus])
  return (
    <Canvas
      flat
      frameloop={walletOpen ? 'never' : 'always'}
      camera={{ position: [0, 9, 12], fov: FOV, near: 0.1, far: 120 }}
      style={{ flex: 1 }}
    >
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
        focus={focus}
        base={base}
        fade={fade}
      />
      <Heightfield peaks={peaks} scale={scale} fade={fade} />
      <HistoryRow focus={focus} base={base} fade={fade} />
      <Candles
        nodes={nodes}
        peaks={peaks}
        scale={scale}
        tethers={tethers}
        focus={focus}
        base={base}
        fade={fade}
        live={live}
        hit={hit}
      />
      <Bridge
        live={live}
        hit={hit}
        pickerRef={props.pickerRef}
        nodes={nodes}
        tethers={tethers}
        focus={focus}
        revealAll={props.revealAll}
        labels={props.labels}
      />
    </Canvas>
  )
}
