import {
  type Color,
  DirectionalLight,
  HemisphereLight,
  NeutralToneMapping,
  OrthographicCamera,
  PMREMGenerator,
  Raycaster,
  Scene,
  SRGBColorSpace,
  type Texture,
  Vector2,
  Vector3,
  VSMShadowMap,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

import type { Mood } from '../officeState'
import type { OfficePalette } from '../palette'
import { layoutFor, type OfficeLayout } from '../stage'
import { approach } from './anim'
import { Confetti } from './confetti'
import { Kit } from './kit'
import { Room, SLAB, WALL_H, WALL_T } from './room'
import { softSpotTexture } from './textures'
import { isDeskHit, Workstation } from './workstation'

export type SceneSeat = {
  key: string
  mood: Mood
  accent: Color
  projectId: string
  projectName: string
}

export type LabelPosition = { x: number; y: number }

export type OfficeSceneOptions = {
  onPick: (key: string) => void
  onHover: (key: string | null) => void
  /** Called every frame with each desk's (and project room's) label anchor in canvas pixels. */
  onLabels: (positions: ReadonlyMap<string, LabelPosition>) => void
}

const VIEW_DIRECTION = new Vector3(1, 0.82, 1).normalize()
const MIN_ZOOM = 0.7
const MAX_ZOOM = 3
// room for the HUD drawn over the canvas, in pixels: the roster sits on the right
const PAD = { left: 32, right: 268, top: 40, bottom: 64 }

type Frame = { centerX: number; centerY: number; viewH: number }

/** The three.js side of the office: renderer, post-processing, the room and one desk per seat. */
export class OfficeScene {
  private readonly renderer: WebGLRenderer
  private readonly composer: EffectComposer
  private readonly bloom: UnrealBloomPass
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 300)
  private readonly hemi = new HemisphereLight()
  private readonly key = new DirectionalLight()
  private readonly fill = new DirectionalLight()
  private readonly confetti = new Confetti()
  private readonly raycaster = new Raycaster()
  private readonly pointer = new Vector2()
  private readonly labels = new Map<string, LabelPosition>()
  private readonly scratch = new Vector3()
  private readonly desks = new Map<string, Workstation>()
  private readonly targets = new Map<string, Vector3>()
  private leaving: Workstation[] = []
  private readonly spot: Texture
  private readonly environment: Texture
  private kit = new Kit()
  private room: Room
  private layout: OfficeLayout
  private seats: SceneSeat[] = []
  private palette: OfficePalette
  private motion = 1
  private hovered: string | null = null
  private frameId = 0
  private last = performance.now()
  private clock = 0
  private width = 1
  private height = 1
  private view: Frame | null = null
  private downAt: { x: number; y: number } | null = null
  private readonly resize: ResizeObserver
  private readonly cleanup: (() => void)[] = []

  constructor(
    private readonly container: HTMLElement,
    palette: OfficePalette,
    private readonly options: OfficeSceneOptions,
  ) {
    this.palette = palette
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = NeutralToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = VSMShadowMap
    this.renderer.domElement.style.display = 'block'
    container.appendChild(this.renderer.domElement)

    const pmrem = new PMREMGenerator(this.renderer)
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    this.scene.environment = this.environment

    this.key.castShadow = true
    this.key.shadow.mapSize.set(2048, 2048)
    this.key.shadow.radius = 6
    this.key.shadow.blurSamples = 16
    this.key.shadow.bias = -0.0005
    this.scene.add(
      this.hemi,
      this.key,
      this.key.target,
      this.fill,
      this.fill.target,
      this.confetti.mesh,
    )

    this.composer = new EffectComposer(this.renderer)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new Vector2(256, 256), 0.5, 0.3, 0.85)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())

    this.spot = softSpotTexture()
    this.layout = layoutFor([])
    this.room = new Room(this.kit, palette, this.spot, this.layout)
    this.scene.add(this.room.group)
    this.applyLights()

    const canvas = this.renderer.domElement
    const onMove = (event: PointerEvent) => this.setHovered(this.pick(event))
    const onLeave = () => this.setHovered(null)
    const onDown = (event: PointerEvent) => {
      this.downAt = { x: event.clientX, y: event.clientY }
    }
    const onUp = (event: PointerEvent) => {
      const down = this.downAt
      this.downAt = null
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return
      const key = this.pick(event)
      if (key) this.options.onPick(key)
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const zoom = this.camera.zoom * Math.exp(-event.deltaY * 0.0012)
      this.camera.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
      this.camera.updateProjectionMatrix()
    }
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerleave', onLeave)
    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    this.cleanup.push(() => {
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('wheel', onWheel)
    })

    this.resize = new ResizeObserver(() => this.measure())
    this.resize.observe(container)
    this.measure()
    this.frameId = requestAnimationFrame(this.loop)
  }

  setReducedMotion(reduced: boolean) {
    this.motion = reduced ? 0 : 1
  }

  /** Rebuilds every material from a new theme; the layout and seats are kept, without animation. */
  setPalette(palette: OfficePalette) {
    this.palette = palette
    this.scene.remove(this.room.group)
    for (const desk of this.desks.values()) this.scene.remove(desk.group)
    for (const desk of this.leaving) this.scene.remove(desk.group)
    this.desks.clear()
    this.leaving = []
    this.kit.dispose()
    this.kit = new Kit()
    this.room = new Room(this.kit, palette, this.spot, this.layout)
    this.scene.add(this.room.group)
    this.applyLights()
    this.setSeats(this.seats, true)
  }

  /**
   * Places one desk per seat. A new seat count may move the office to another stage: the room
   * grows (or shrinks) over a second, furniture pops in, desks slide to their new spots and the
   * camera pulls back. `instant` skips all of that (first build, theme change).
   */
  setSeats(seats: SceneSeat[], instant = false) {
    // the first seconds after opening show the office as it is; only later changes animate
    const snap = instant || this.clock < 1.5
    this.seats = seats
    this.layout = layoutFor(
      seats.map((seat) => ({
        key: seat.key,
        projectId: seat.projectId,
        projectName: seat.projectName,
      })),
    )
    const firstSlot = seats[0] ? this.layout.slots.get(seats[0].key) : undefined
    this.room.setLayout(this.layout, firstSlot ? new Vector3(firstSlot.x, 0, firstSlot.z) : null)
    if (snap) {
      this.room.snap()
      this.view = null
    }

    const wanted = new Set(seats.map((seat) => seat.key))
    for (const [key, desk] of this.desks) {
      if (wanted.has(key)) continue
      desk.pop.hide()
      this.leaving.push(desk)
      this.desks.delete(key)
      this.targets.delete(key)
      this.labels.delete(key)
    }
    let arriving = 0
    for (const seat of seats) {
      let desk = this.desks.get(seat.key)
      if (desk && !desk.accent.equals(seat.accent)) {
        this.scene.remove(desk.group)
        this.desks.delete(seat.key)
        desk = undefined
      }
      const slot = this.layout.slots.get(seat.key) ?? { x: 0, z: 0 }
      const target = this.targets.get(seat.key) ?? new Vector3()
      target.set(slot.x, 0, slot.z)
      this.targets.set(seat.key, target)
      if (!desk) {
        desk = new Workstation(this.kit, this.palette, seat.accent, seat.key, this.spot)
        desk.setMood(seat.mood, this.clock)
        desk.burst = false
        desk.group.position.copy(target)
        // new desks wait for the walls to move out before popping in
        desk.pop.show(snap ? 0 : 0.45 + arriving * 0.12, snap)
        arriving += 1
        this.desks.set(seat.key, desk)
        this.scene.add(desk.group)
      }
      if (snap) desk.group.position.copy(target)
      desk.setMood(seat.mood, this.clock)
    }
    for (const key of [...this.labels.keys()]) {
      if (
        key.startsWith('zone:') &&
        !this.layout.zones.some((zone) => `zone:${zone.projectId}` === key)
      ) {
        this.labels.delete(key)
      }
    }
  }

  /** Highlights a desk from outside, when its HUD card or label is hovered. */
  setHovered(key: string | null) {
    if (key === this.hovered) return
    if (this.hovered) this.desks.get(this.hovered)?.setHovered(false)
    this.hovered = key
    if (key) this.desks.get(key)?.setHovered(true)
    this.renderer.domElement.style.cursor = key ? 'pointer' : 'default'
    this.options.onHover(key)
  }

  dispose() {
    cancelAnimationFrame(this.frameId)
    this.resize.disconnect()
    for (const undo of this.cleanup) undo()
    this.kit.dispose()
    this.spot.dispose()
    this.environment.dispose()
    this.confetti.dispose()
    this.composer.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private applyLights() {
    const p = this.palette
    this.scene.background = p.bg
    this.scene.environmentIntensity = p.day ? 0.35 : 0.14
    this.hemi.color.copy(p.keyLight)
    this.hemi.groundColor.copy(p.floor)
    this.hemi.intensity = p.day ? 0.85 : 0.32
    this.key.color.copy(p.keyLight)
    this.key.intensity = p.day ? 1.9 : 0.9
    this.fill.color.copy(p.warmLight)
    this.fill.intensity = p.day ? 0.45 : 0.28
    this.bloom.strength = p.day ? 0.12 : 0.45
    this.bloom.threshold = p.day ? 1.1 : 0.85
  }

  private placeLights() {
    const W = this.room.width
    const D = this.room.depth
    const reach = Math.max(W, D) * 0.9 + 4
    // from behind the back-right corner, so the room throws a long shadow on the ground
    this.key.position.set(W * 0.5 + 4, 11, -D * 0.5 - 7)
    this.key.target.position.set(0, 0, 0)
    const shadow = this.key.shadow.camera
    if (shadow.right !== reach) {
      shadow.left = -reach
      shadow.right = reach
      shadow.top = reach
      shadow.bottom = -reach
      shadow.near = 1
      shadow.far = 60
      shadow.updateProjectionMatrix()
    }
    this.fill.position.set(8, 7, 9)
    this.fill.target.position.set(0, 0, 0)
  }

  private measure() {
    const rect = this.container.getBoundingClientRect()
    this.width = Math.max(1, Math.floor(rect.width))
    this.height = Math.max(1, Math.floor(rect.height))
    this.renderer.setSize(this.width, this.height, false)
    this.composer.setSize(this.width, this.height)
    this.renderer.domElement.style.width = `${this.width}px`
    this.renderer.domElement.style.height = `${this.height}px`
  }

  /** The camera window that fits a room of this size between the HUD bands. */
  private frameFor(width: number, depth: number): Frame {
    this.camera.position.copy(VIEW_DIRECTION).multiplyScalar(80)
    this.camera.lookAt(0, 0, 0)
    this.camera.updateMatrixWorld()
    const inverse = this.camera.matrixWorldInverse
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const x of [-width / 2 - WALL_T, width / 2 + WALL_T]) {
      for (const y of [-SLAB, WALL_H]) {
        for (const z of [-depth / 2 - WALL_T, depth / 2 + WALL_T]) {
          const v = this.scratch.set(x, y, z).applyMatrix4(inverse)
          minX = Math.min(minX, v.x)
          maxX = Math.max(maxX, v.x)
          minY = Math.min(minY, v.y)
          maxY = Math.max(maxY, v.y)
        }
      }
    }
    const aspect = this.width / this.height
    const right = this.seats.length > 0 ? PAD.right : PAD.left
    const fitW = Math.max(0.3, 1 - (PAD.left + right) / this.width)
    const fitH = Math.max(0.3, 1 - (PAD.top + PAD.bottom) / this.height)
    const viewH = Math.max((maxY - minY) / fitH, (maxX - minX) / fitW / aspect)
    return {
      centerX: (minX + maxX) / 2 - ((PAD.left - right) / 2 / this.width) * viewH * aspect,
      centerY: (minY + maxY) / 2 + ((PAD.top - PAD.bottom) / 2 / this.height) * viewH,
      viewH,
    }
  }

  private applyView(view: Frame) {
    const viewW = view.viewH * (this.width / this.height)
    this.camera.left = view.centerX - viewW / 2
    this.camera.right = view.centerX + viewW / 2
    this.camera.top = view.centerY + view.viewH / 2
    this.camera.bottom = view.centerY - view.viewH / 2
    this.camera.updateProjectionMatrix()
  }

  private loop = (now: number) => {
    this.frameId = requestAnimationFrame(this.loop)
    if (document.hidden) return
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000))
    this.last = now
    this.clock += dt

    this.room.update(this.clock, dt)
    this.placeLights()

    // the camera eases out a beat behind the walls, the way a sim game pulls back on a new level
    const target = this.frameFor(this.layout.width, this.layout.depth)
    if (!this.view) this.view = target
    else {
      const rate = this.motion > 0 ? 1.6 : 100
      this.view.centerX = approach(this.view.centerX, target.centerX, rate, dt)
      this.view.centerY = approach(this.view.centerY, target.centerY, rate, dt)
      this.view.viewH = approach(this.view.viewH, target.viewH, rate, dt)
    }
    this.applyView(this.view)

    for (const [key, desk] of this.desks) {
      const goal = this.targets.get(key)
      if (goal) {
        desk.group.position.x = approach(desk.group.position.x, goal.x, 3.5, dt)
        desk.group.position.z = approach(desk.group.position.z, goal.z, 3.5, dt)
      }
      desk.update(this.clock, dt, this.motion)
      if (desk.burst) {
        desk.burst = false
        if (this.motion > 0) {
          desk.anchor.getWorldPosition(this.scratch)
          this.confetti.burst(
            this.scratch.clone().setY(this.scratch.y - 0.2),
            this.palette.confetti,
          )
        }
      }
    }
    this.leaving = this.leaving.filter((desk) => {
      desk.update(this.clock, dt, this.motion)
      if (!desk.pop.gone) return true
      this.scene.remove(desk.group)
      return false
    })
    this.confetti.update(dt)
    this.composer.render(dt)

    for (const [key, desk] of this.desks)
      this.project(key, desk.anchor.getWorldPosition(this.scratch))
    for (const { zone, position } of this.room.zoneAnchors())
      this.project(`zone:${zone.projectId}`, position)
    this.options.onLabels(this.labels)
  }

  private project(key: string, world: Vector3) {
    const v = world.project(this.camera)
    const position = this.labels.get(key) ?? { x: 0, y: 0 }
    position.x = ((v.x + 1) / 2) * this.width
    position.y = ((1 - v.y) / 2) * this.height
    this.labels.set(key, position)
  }

  private pick(event: PointerEvent | MouseEvent): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect()
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    )
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hits = this.raycaster.intersectObjects(
      [...this.desks.values()].map((desk) => desk.hit),
      false,
    )
    return hits.length > 0 ? isDeskHit(hits[0].object) : null
  }
}
