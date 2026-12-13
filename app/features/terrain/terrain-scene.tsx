import React, { MutableRefObject, useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber/native'
import * as THREE from 'three'
import { healthColor, Tether } from './math'

export type SceneNode = {
  x: number
  z: number
  /** 0..1 */
  elevation: number
  radius: number
  health: number
  pulseHz: number
}

export type Orbit = { theta: number; phi: number; radius: number }
export type Picker = (nx: number, ny: number) => number | null
export type Label = { i: number; x: number; y: number; visible: boolean }

const HEIGHT = 3
const GRID = 14
const SEG = 56
const BG = new THREE.Color('#0b0d10')
const LOW = new THREE.Color('#0e1712')
const HIGH = new THREE.Color('#1f6b46')

function heightAt(nodes: SceneNode[], scale: number, x: number, z: number) {
  let h = 0
  for (const n of nodes) {
    const s = 0.7 + n.radius
    const d2 = (x - n.x) ** 2 + (z - n.z) ** 2
    h += n.elevation * scale * HEIGHT * Math.exp(-d2 / (2 * s * s))
  }
  return h
}

function Heightfield({ nodes, scale }: { nodes: SceneNode[]; scale: number }) {
  const geom = useMemo(() => {
    const g = new THREE.PlaneGeometry(GRID, GRID, SEG, SEG)
    g.rotateX(-Math.PI / 2)
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3))
    return g
  }, [])
  useEffect(() => {
    const pos = geom.attributes.position as THREE.BufferAttribute
    const col = geom.attributes.color as THREE.BufferAttribute
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const h = heightAt(nodes, scale, pos.getX(i), pos.getZ(i))
      pos.setY(i, h)
      c.copy(LOW).lerp(HIGH, Math.min(1, h / HEIGHT))
      col.setXYZ(i, c.r, c.g, c.b)
    }
    pos.needsUpdate = true
    col.needsUpdate = true
    geom.computeVertexNormals()
  }, [geom, nodes, scale])
  useEffect(() => () => geom.dispose(), [geom])
  return (
    <group>
      <mesh geometry={geom}>
        <meshStandardMaterial vertexColors roughness={0.95} metalness={0} />
      </mesh>
      <mesh geometry={geom} position={[0, 0.01, 0]}>
        <meshBasicMaterial color="#2a4d3a" wireframe transparent opacity={0.25} />
      </mesh>
    </group>
  )
}

const tmpM = new THREE.Matrix4()
const tmpQ = new THREE.Quaternion()
const tmpS = new THREE.Vector3()
const tmpP = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)

function Nodes({
  nodes,
  scale,
  selected,
  meshRef,
}: {
  nodes: SceneNode[]
  scale: number
  selected: number | null
  meshRef: MutableRefObject<THREE.InstancedMesh | null>
}) {
  const base = useMemo(
    () => nodes.map((n) => new THREE.Vector3(n.x, heightAt(nodes, scale, n.x, n.z) + n.radius * 0.9, n.z)),
    [nodes, scale],
  )
  useEffect(() => {
    const m = meshRef.current
    if (!m) return
    const c = new THREE.Color()
    nodes.forEach((n, i) => {
      const [r, g, b] = healthColor(n.health)
      c.setRGB(r, g, b)
      if (selected != null && selected !== i) c.lerp(BG, 0.55)
      m.setColorAt(i, c)
    })
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.boundingSphere = null // cached by three for picking and culling; stale once nodes move
  }, [nodes, selected, meshRef])
  useFrame(({ clock }) => {
    const m = meshRef.current
    if (!m) return
    const t = clock.getElapsedTime()
    nodes.forEach((n, i) => {
      const pulse = 1 + 0.07 * Math.sin(2 * Math.PI * n.pulseHz * t + i)
      const r = n.radius * pulse * (selected === i ? 1.15 : 1)
      tmpM.compose(base[i], tmpQ.identity(), tmpS.set(r, r, r))
      m.setMatrixAt(i, tmpM)
    })
    m.instanceMatrix.needsUpdate = true
  })
  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, Math.max(1, nodes.length)]} count={nodes.length}>
      <sphereGeometry args={[1, 24, 16]} />
      <meshStandardMaterial roughness={0.35} metalness={0.1} emissive="#0b2a18" />
    </instancedMesh>
  )
}

function Tethers({ nodes, scale, tethers }: { nodes: SceneNode[]; scale: number; tethers: Tether[] }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useEffect(() => {
    const m = ref.current
    if (!m) return
    const top = nodes.map((n) => new THREE.Vector3(n.x, heightAt(nodes, scale, n.x, n.z) + n.radius * 0.9, n.z))
    const c = new THREE.Color()
    tethers.forEach((t, k) => {
      const a = top[t.i]
      const b = top[t.j]
      const dir = tmpP.subVectors(b, a)
      const len = dir.length()
      tmpQ.setFromUnitVectors(UP, dir.clone().normalize())
      const mid = a.clone().add(b).multiplyScalar(0.5)
      const w = 0.015 + 0.06 * t.strength
      tmpM.compose(mid, tmpQ, tmpS.set(w, len, w))
      m.setMatrixAt(k, tmpM)
      c.set(t.rho > 0 ? '#4ade80' : '#a78bfa').lerp(BG, 0.75 - 0.6 * t.strength)
      m.setColorAt(k, c)
    })
    m.count = tethers.length
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  }, [nodes, scale, tethers])
  const capacity = Math.max(1, (nodes.length * (nodes.length - 1)) / 2)
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, capacity]} count={tethers.length}>
      <cylinderGeometry args={[1, 1, 1, 6, 1]} />
      <meshBasicMaterial transparent opacity={0.9} />
    </instancedMesh>
  )
}

function CameraRig({ orbit }: { orbit: MutableRefObject<Orbit> }) {
  const { camera } = useThree()
  const cur = useRef({ ...orbit.current })
  useFrame(() => {
    const o = orbit.current
    const c = cur.current
    c.theta += (o.theta - c.theta) * 0.2
    c.phi += (o.phi - c.phi) * 0.2
    c.radius += (o.radius - c.radius) * 0.2
    camera.position.set(
      c.radius * Math.sin(c.phi) * Math.sin(c.theta),
      c.radius * Math.cos(c.phi),
      c.radius * Math.sin(c.phi) * Math.cos(c.theta),
    )
    camera.lookAt(0, 0.8, 0)
  })
  return null
}

/** Exposes picking and screen-space label positions to the RN layer. */
function Bridge({
  meshRef,
  pickerRef,
  nodes,
  scale,
  labelIdx,
  onLabels,
}: {
  meshRef: MutableRefObject<THREE.InstancedMesh | null>
  pickerRef: MutableRefObject<Picker | null>
  nodes: SceneNode[]
  scale: number
  labelIdx: number[]
  onLabels: (l: Label[]) => void
}) {
  const { camera, size } = useThree()
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  pickerRef.current = (nx, ny) => {
    const m = meshRef.current
    if (!m) return null
    raycaster.setFromCamera(new THREE.Vector2(nx, ny), camera)
    const hit = raycaster.intersectObject(m, false)[0]
    return hit?.instanceId ?? null
  }
  const last = useRef(0)
  const sent = useRef('')
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime()
    if (t - last.current < 0.25) return
    last.current = t
    const labels = labelIdx.map((i) => {
      const n = nodes[i]
      const v = new THREE.Vector3(n.x, heightAt(nodes, scale, n.x, n.z) + n.radius * 2.1, n.z).project(camera)
      const x = Math.round(((v.x + 1) / 2) * size.width)
      const y = Math.round(((1 - v.y) / 2) * size.height)
      return { i, x, y, visible: v.z < 1 }
    })
    // each call re-renders the whole screen: skip it while the camera is still
    const key = JSON.stringify(labels)
    if (key === sent.current) return
    sent.current = key
    onLabels(labels)
  })
  return null
}

export function TerrainScene(props: {
  nodes: SceneNode[]
  tethers: Tether[]
  /** 1 = as-is; slider toward Defensive flattens */
  scale: number
  selected: number | null
  orbit: MutableRefObject<Orbit>
  pickerRef: MutableRefObject<Picker | null>
  labelIdx: number[]
  onLabels: (l: Label[]) => void
}) {
  const meshRef = useRef<THREE.InstancedMesh | null>(null)
  return (
    <Canvas camera={{ position: [0, 7, 10], fov: 45, near: 0.1, far: 100 }} style={{ flex: 1 }}>
      <color attach="background" args={['#0b0d10']} />
      <fog attach="fog" args={['#0b0d10', 14, 26]} />
      <ambientLight intensity={0.55} />
      <directionalLight position={[6, 10, 4]} intensity={1.3} />
      <directionalLight position={[-6, 4, -6]} intensity={0.3} color="#4ade80" />
      <CameraRig orbit={props.orbit} />
      <Heightfield nodes={props.nodes} scale={props.scale} />
      <Tethers nodes={props.nodes} scale={props.scale} tethers={props.tethers} />
      <Nodes nodes={props.nodes} scale={props.scale} selected={props.selected} meshRef={meshRef} />
      <Bridge
        meshRef={meshRef}
        pickerRef={props.pickerRef}
        nodes={props.nodes}
        scale={props.scale}
        labelIdx={props.labelIdx}
        onLabels={props.onLabels}
      />
    </Canvas>
  )
}
