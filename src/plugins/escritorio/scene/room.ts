import {
  BoxGeometry,
  type CanvasTexture,
  DoubleSide,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  ShadowMaterial,
  type Texture,
  Vector3,
} from 'three'

import type { OfficePalette } from '../palette'
import type { OfficeLayout, Zone } from '../stage'
import { approach, Pop } from './anim'
import type { Kit } from './kit'
import { cityTexture, plankTexture, rainTexture } from './textures'
import { DESK_TOP } from './workstation'

export const WALL_H = 2.7
export const SLAB = 0.24
export const WALL_T = 0.22
const CURB_H = 0.07

type Context = { width: number; depth: number; layout: OfficeLayout; firstSlot: Vector3 | null }

/** A piece of furniture that appears at some level and follows the walls as the room grows. */
class Decor {
  readonly pop: Pop
  private readonly target = new Vector3()
  private placed = false

  constructor(
    readonly object: Group,
    private readonly visibleAt: (ctx: Context) => boolean,
    private readonly place: (ctx: Context, out: Vector3) => void,
  ) {
    this.pop = new Pop(object)
  }

  update(ctx: Context, dt: number, order: number, instant: boolean) {
    if (this.visibleAt(ctx)) this.pop.show(0.25 + order * 0.08, instant)
    else this.pop.hide()
    this.place(ctx, this.target)
    if (!this.placed || instant) {
      this.object.position.copy(this.target)
      this.placed = true
    } else {
      this.object.position.x = approach(this.object.position.x, this.target.x, 4, dt)
      this.object.position.y = approach(this.object.position.y, this.target.y, 4, dt)
      this.object.position.z = approach(this.object.position.z, this.target.z, 4, dt)
    }
    this.pop.update(dt)
  }
}

function add<T extends Mesh | Group>(parent: Group, child: T, x: number, y: number, z: number): T {
  child.position.set(x, y, z)
  parent.add(child)
  return child
}

const level = (ctx: Context) => ctx.layout.stage.level

/**
 * The diorama: a floor slab cut with a thick light rim, two dark walls, and furniture that pops
 * in as the office levels up. The room's size is animated, so walls slide outwards when it grows.
 */
export class Room {
  readonly group = new Group()
  width: number
  depth: number
  private layout: OfficeLayout
  private firstSlot: Vector3 | null = null
  private readonly decor: Decor[] = []
  private readonly slab: Mesh
  private readonly backWall: Mesh
  private readonly leftWall: Mesh
  private readonly curbFront: Mesh
  private readonly curbSide: Mesh
  private readonly baseBack: Mesh
  private readonly baseLeft: Mesh
  private readonly planks: CanvasTexture
  private readonly rain: CanvasTexture | null
  private readonly neonLight: PointLight
  private readonly deskLight: PointLight
  private readonly loungeLight: PointLight
  private zoneGroup = new Group()
  private zonePops: Pop[] = []
  private leavingZones: { group: Group; pops: Pop[] }[] = []
  private zoneSignature = ''
  private instant = true

  constructor(
    private readonly kit: Kit,
    private readonly palette: OfficePalette,
    private readonly spot: Texture,
    layout: OfficeLayout,
  ) {
    this.layout = layout
    this.width = layout.width
    this.depth = layout.depth
    const p = palette

    // structure: unit boxes scaled every frame from the animated size
    const unit = kit.own(new BoxGeometry(1, 1, 1))
    const rim = kit.mat(p.rim, { roughness: 0.6 })
    const wall = kit.mat(p.wall, { roughness: 0.92 })
    this.planks = kit.own(plankTexture(p))
    const floor = kit.own(
      new MeshStandardMaterial({ map: this.planks, roughness: 0.62, metalness: 0.05 }),
    )
    const faces = (inside: number, material: Material) =>
      [0, 1, 2, 3, 4, 5].map((face) => (face === inside ? material : rim))
    this.slab = new Mesh(unit, [rim, rim, floor, rim, rim, rim])
    this.slab.receiveShadow = true
    this.slab.castShadow = true
    this.backWall = new Mesh(unit, faces(4, wall))
    this.leftWall = new Mesh(unit, faces(0, wall))
    this.curbFront = new Mesh(unit, rim)
    this.curbSide = new Mesh(unit, rim)
    const base = kit.mat(p.furnitureDark, { roughness: 0.5 })
    this.baseBack = new Mesh(unit, base)
    this.baseLeft = new Mesh(unit, base)
    for (const mesh of [
      this.backWall,
      this.leftWall,
      this.curbFront,
      this.curbSide,
      this.baseBack,
      this.baseLeft,
    ]) {
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.group.add(mesh)
    }
    this.group.add(this.slab)

    // the ground the diorama stands on only shows its shadow
    const ground = new Mesh(
      kit.own(new PlaneGeometry(200, 200)),
      kit.own(new ShadowMaterial({ color: p.ink, opacity: p.day ? 0.22 : 0.55 })),
    )
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -SLAB - 0.002
    ground.receiveShadow = true
    this.group.add(ground)

    this.rain = p.day ? null : kit.own(rainTexture(p))
    this.neonLight = new PointLight(p.neon, p.day ? 0.6 : 2.2, 3.2, 1.8)
    this.deskLight = new PointLight(p.warmLight, p.day ? 0.8 : 2.6, 3.4, 1.6)
    this.loungeLight = new PointLight(p.warmLight, 0, 4.5, 1.6)
    this.group.add(this.neonLight, this.deskLight, this.loungeLight, this.zoneGroup)

    this.buildDecor()
    for (const item of this.decor) this.group.add(item.object)
    this.layoutStructure()
  }

  setLayout(layout: OfficeLayout, firstSlot: Vector3 | null) {
    this.layout = layout
    this.firstSlot = firstSlot
  }

  /** Jumps straight to the target size: used for the first frame, not for level-ups. */
  snap() {
    this.width = this.layout.width
    this.depth = this.layout.depth
    this.instant = true
  }

  update(t: number, dt: number) {
    this.width = approach(this.width, this.layout.width, 2.2, dt)
    this.depth = approach(this.depth, this.layout.depth, 2.2, dt)
    this.layoutStructure()
    const ctx: Context = {
      width: this.width,
      depth: this.depth,
      layout: this.layout,
      firstSlot: this.firstSlot,
    }
    this.decor.forEach((item, index) => item.update(ctx, dt, index % 6, this.instant))
    this.syncZones(dt)
    if (this.rain) this.rain.offset.y = (this.rain.offset.y + dt * 0.18) % 1

    // lights follow their furniture and fade with it
    const lamp = this.firstSlot
    this.deskLight.visible = lamp !== null
    if (lamp) this.deskLight.position.set(lamp.x - 0.3, DESK_TOP + 0.45, lamp.z - 0.62)
    const lounge = level(ctx) >= 3
    this.loungeLight.intensity = approach(
      this.loungeLight.intensity,
      lounge ? (this.palette.day ? 1 : 3.2) : 0,
      2,
      dt,
    )
    this.loungeLight.position.set(this.width / 2 - 0.55, 1.55, this.depth / 2 - 0.45)
    this.neonLight.position.set(-this.width / 2 + 0.35, 1.9, this.hexZ(ctx))
    this.neonLight.intensity = (this.palette.day ? 0.6 : 2.2) * (0.92 + Math.sin(t * 2.1) * 0.04)
    this.instant = false
  }

  /** Where each project's room name sits on the office floor. */
  zoneAnchors(): { zone: Zone; position: Vector3 }[] {
    return this.layout.zones.map((zone) => ({
      zone,
      position: new Vector3(zone.x1 - 0.25, 0.02, zone.z1 - 0.25),
    }))
  }

  private hexZ(ctx: Context) {
    const z = ctx.firstSlot ? ctx.firstSlot.z : 0
    return Math.max(-ctx.depth / 2 + 0.6, Math.min(ctx.depth / 2 - 0.6, z - 0.1))
  }

  private layoutStructure() {
    const W = this.width
    const D = this.depth
    const T = WALL_T
    const H = WALL_H + SLAB
    this.slab.scale.set(W + 2 * T, SLAB, D + 2 * T)
    this.slab.position.set(0, -SLAB / 2, 0)
    this.planks.repeat.set((W + 2 * T) / 2, (D + 2 * T) / 2)
    this.backWall.scale.set(W + 2 * T, H, T)
    this.backWall.position.set(0, H / 2 - SLAB, -D / 2 - T / 2)
    this.leftWall.scale.set(T, H, D + T)
    this.leftWall.position.set(-W / 2 - T / 2, H / 2 - SLAB, T / 2)
    this.curbFront.scale.set(W + T, CURB_H, T)
    this.curbFront.position.set(T / 2, CURB_H / 2, D / 2 + T / 2)
    this.curbSide.scale.set(T, CURB_H, D)
    this.curbSide.position.set(W / 2 + T / 2, CURB_H / 2, 0)
    this.baseBack.scale.set(W, 0.08, 0.014)
    this.baseBack.position.set(0, 0.04, -D / 2 + 0.007)
    this.baseLeft.scale.set(0.014, 0.08, D)
    this.baseLeft.position.set(-W / 2 + 0.007, 0.04, 0)
  }

  private shadowUnder(parent: Group, w: number, d: number, x = 0, z = 0) {
    const material = this.kit.own(
      new MeshBasicMaterial({
        map: this.spot,
        color: this.palette.ink,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
    )
    const mesh = new Mesh(this.kit.plane(w, d), material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(x, 0.003, z)
    parent.add(mesh)
  }

  private neonMaterial() {
    return this.kit.own(
      new MeshStandardMaterial({
        color: this.palette.neon,
        emissive: this.palette.neon,
        emissiveIntensity: this.palette.day ? 1 : 2,
      }),
    )
  }

  private window(seed: number): Group {
    const { kit, palette: p } = this
    const group = new Group()
    const frame = kit.mat(p.furnitureDark, { roughness: 0.35, metalness: 0.5 })
    const glass = kit.own(
      new MeshBasicMaterial({ map: kit.own(cityTexture(p, seed)), color: p.paper }),
    )
    const w = 0.95
    const h = 1.95
    add(group, kit.mesh(kit.plane(w, h), glass, false, false), 0, 0, 0.01)
    if (this.rain) {
      const drops = kit.own(
        new MeshBasicMaterial({
          map: this.rain,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        }),
      )
      add(group, kit.mesh(kit.plane(w, h), drops, false, false), 0, 0, 0.02)
    }
    add(group, kit.mesh(kit.rbox(w + 0.08, 0.05, 0.08, 0.01), frame), 0, h / 2 + 0.025, 0.03)
    add(group, kit.mesh(kit.rbox(w + 0.14, 0.05, 0.16, 0.01), frame), 0, -h / 2 - 0.02, 0.07)
    add(group, kit.mesh(kit.rbox(0.05, h, 0.08, 0.01), frame), -w / 2 - 0.02, 0, 0.03)
    add(group, kit.mesh(kit.rbox(0.05, h, 0.08, 0.01), frame), w / 2 + 0.02, 0, 0.03)
    add(group, kit.mesh(kit.rbox(0.03, h, 0.05, 0.008), frame), 0, 0, 0.035)
    add(group, kit.mesh(kit.rbox(w, 0.03, 0.05, 0.008), frame), 0, h * 0.18, 0.035)
    return group
  }

  private plant(scale: number): Group {
    const { kit, palette: p } = this
    const group = new Group()
    const pot = kit.mat(p.pot, { roughness: 0.55 })
    add(group, kit.mesh(kit.cylinder(0.16, 0.12, 0.34, 20), pot), 0, 0.17, 0)
    add(
      group,
      kit.mesh(kit.cylinder(0.15, 0.15, 0.02, 20), kit.mat(p.hair, { roughness: 1 })),
      0,
      0.33,
      0,
    )
    const leaf = kit.own(
      new MeshStandardMaterial({ color: p.leaf, roughness: 0.7, side: DoubleSide }),
    )
    const stem = kit.mat(p.leaf.clone().lerp(p.ink, 0.3), { roughness: 0.8 })
    for (let i = 0; i < 11; i++) {
      const angle = i * 2.4
      const tilt = 0.35 + (i % 3) * 0.22
      const height = 0.55 + (i % 4) * 0.13
      const holder = new Group()
      holder.position.y = 0.33
      holder.rotation.y = angle
      group.add(holder)
      const s = kit.mesh(kit.cylinder(0.006, 0.008, height, 6), stem, true, false)
      s.position.y = height / 2
      s.rotation.x = tilt * 0.4
      holder.add(s)
      const blade = kit.mesh(kit.sphere(0.1, 14), leaf, true, false)
      blade.scale.set(0.55, 0.06, 1.25)
      blade.position.set(0, height * 0.95, Math.sin(tilt * 0.4) * height + 0.07)
      blade.rotation.x = -tilt
      holder.add(blade)
    }
    this.shadowUnder(group, 0.8, 0.8)
    group.scale.setScalar(scale)
    const wrapper = new Group()
    wrapper.add(group)
    return wrapper
  }

  private buildDecor() {
    const { kit, palette: p } = this
    const light = kit.mat(p.furnitureLight, { roughness: 0.5 })
    const dark = kit.mat(p.furnitureDark, { roughness: 0.45 })
    const metal = kit.mat(p.metal, { roughness: 0.3, metalness: 0.7 })
    const fabric = kit.mat(p.fabric, { roughness: 0.95 })
    const neon = this.neonMaterial()

    // tall windows on the back wall
    const windowSpots = (ctx: Context): number[] => {
      const L = level(ctx)
      if (L === 1) return [0.4]
      if (L === 2) return [0.27, 0.46]
      if (L === 3) return [0.2, 0.35, 0.5]
      const count = Math.max(3, Math.min(6, Math.floor((ctx.width * 0.5) / 1.35)))
      return Array.from({ length: count }, (_, i) => 0.12 + (i * 0.48) / Math.max(1, count - 1))
    }
    for (let i = 0; i < 6; i++) {
      this.decor.push(
        new Decor(
          this.window(17 + i * 13),
          (ctx) => i < windowSpots(ctx).length,
          (ctx, out) => {
            const spots = windowSpots(ctx)
            const f = spots[Math.min(i, spots.length - 1)]
            out.set(-ctx.width / 2 + f * ctx.width, 0.55 + 1.95 / 2, -ctx.depth / 2)
          },
        ),
      )
    }

    // LED tube standing in the back-left corner
    const tube = new Group()
    add(tube, kit.mesh(kit.cylinder(0.022, 0.022, 1.7, 14), neon, false, false), 0, 1.25, 0)
    add(tube, kit.mesh(kit.cylinder(0.03, 0.03, 0.06, 14), dark), 0, 0.37, 0)
    add(tube, kit.mesh(kit.cylinder(0.03, 0.03, 0.06, 14), dark), 0, 2.13, 0)
    add(tube, kit.mesh(kit.cylinder(0.12, 0.13, 0.03, 20), dark), 0, 0.015, 0)
    add(tube, kit.mesh(kit.cylinder(0.012, 0.012, 0.36, 8), dark), 0, 0.19, 0)
    this.decor.push(
      new Decor(
        tube,
        () => true,
        (ctx, out) => out.set(-ctx.width / 2 + 0.22, 0, -ctx.depth / 2 + 0.22),
      ),
    )

    // hexagonal light panels on the left wall above the first desk
    const hexes = new Group()
    const cells: [number, number][] = [
      [0, 0],
      [0.19, 0.11],
      [0.19, 0.33],
      [0, 0.44],
      [0.19, 0.55],
      [0.38, 0.66],
      [0.38, 0.88],
    ]
    for (const [z, y] of cells) {
      const back = kit.mesh(kit.cylinder(0.118, 0.118, 0.012, 6), dark, false, false)
      back.rotation.z = Math.PI / 2
      back.rotation.x = Math.PI / 6
      add(hexes, back, 0.006, y, z)
      const face = kit.mesh(kit.cylinder(0.105, 0.105, 0.02, 6), neon, false, false)
      face.rotation.z = Math.PI / 2
      face.rotation.x = Math.PI / 6
      add(hexes, face, 0.02, y, z)
    }
    this.decor.push(
      new Decor(
        hexes,
        () => true,
        (ctx, out) => out.set(-ctx.width / 2, 1.4, this.hexZ(ctx) - 0.2),
      ),
    )

    // neon sign on the left wall: a framed prompt, ">_"
    const sign = new Group()
    const bar = (w: number, h: number, y: number, z: number, rotation = 0) => {
      const mesh = kit.mesh(kit.rbox(0.02, h, w, 0.008), neon, false, false)
      mesh.rotation.x = rotation
      add(sign, mesh, 0.03, y, z)
    }
    bar(0.62, 0.025, 0.42, 0)
    bar(0.62, 0.025, -0.42, 0)
    bar(0.025, 0.86, 0, -0.3)
    bar(0.025, 0.86, 0, 0.3)
    bar(0.22, 0.03, 0.07, -0.08, -0.75)
    bar(0.22, 0.03, -0.07, -0.08, 0.75)
    bar(0.17, 0.03, -0.16, 0.12)
    this.decor.push(
      new Decor(
        sign,
        (ctx) => level(ctx) >= 2,
        (ctx, out) =>
          out.set(-ctx.width / 2, 1.85, Math.min(ctx.depth / 2 - 0.6, ctx.depth * 0.32)),
      ),
    )

    // open white shelf with books at the right end of the back wall
    const shelf = new Group()
    for (const [x, z] of [
      [-0.38, -0.15],
      [0.38, -0.15],
      [-0.38, 0.15],
      [0.38, 0.15],
    ]) {
      add(shelf, kit.mesh(kit.rbox(0.035, 1.8, 0.035, 0.01), light), x, 0.9, z)
    }
    for (let i = 0; i < 5; i++) {
      add(shelf, kit.mesh(kit.rbox(0.8, 0.025, 0.34, 0.008), light), 0, 0.12 + i * 0.4, 0)
    }
    let bx = -0.33
    p.books.forEach((color, index) => {
      const h = 0.22 + (index % 3) * 0.03
      const t = 0.035 + (index % 2) * 0.015
      const book = kit.mesh(kit.rbox(t, h, 0.22, 0.004), kit.mat(color, { roughness: 0.7 }))
      add(shelf, book, bx, 0.935 + h / 2, -0.02)
      if (index === 4) book.rotation.z = 0.2
      bx += t + 0.012
    })
    ;[0.06, 0.05, 0.07].forEach((h, index) =>
      add(
        shelf,
        kit.mesh(kit.rbox(0.26, h, 0.2, 0.006), kit.mat(p.books[index + 1])),
        0.15,
        0.545 + h / 2 + index * 0.075,
        0,
      ),
    )
    add(shelf, kit.mesh(kit.rbox(0.24, 0.16, 0.22, 0.01), dark), -0.15, 0.215, 0)
    add(shelf, kit.mesh(kit.rbox(0.18, 0.18, 0.18, 0.01), kit.mat(p.books[2])), 0.2, 1.42, 0)
    add(shelf, this.plant(0.45), -0.15, 1.33, 0)
    this.shadowUnder(shelf, 1.3, 0.8)
    this.decor.push(
      new Decor(
        shelf,
        () => true,
        (ctx, out) => out.set(ctx.width / 2 - 0.65, 0, -ctx.depth / 2 + 0.22),
      ),
    )

    // plants
    this.decor.push(
      new Decor(
        this.plant(1),
        () => true,
        (ctx, out) => out.set(-ctx.width / 2 + 0.62, 0, -ctx.depth / 2 + 0.38),
      ),
    )
    this.decor.push(
      new Decor(
        this.plant(1.15),
        (ctx) => level(ctx) >= 3,
        (ctx, out) => out.set(ctx.width / 2 - 0.45, 0, ctx.depth / 2 - 3.35),
      ),
    )

    // rug: by the desks at level 2, under the lounge from level 3
    const rug = new Group()
    add(
      rug,
      kit.mesh(
        kit.rbox(2.0, 0.012, 2.8, 0.005),
        kit.mat(p.fabric.clone().lerp(p.neon, 0.06), { roughness: 1 }),
        false,
        true,
      ),
      0,
      0.006,
      0,
    )
    add(
      rug,
      kit.mesh(
        kit.rbox(1.84, 0.013, 2.64, 0.005),
        kit.mat(p.fabric.clone().lerp(p.rim, 0.22), { roughness: 1 }),
        false,
        true,
      ),
      0,
      0.007,
      0,
    )
    this.decor.push(
      new Decor(
        rug,
        (ctx) => level(ctx) >= 2,
        (ctx, out) =>
          level(ctx) >= 3
            ? out.set(ctx.width / 2 - 1.5, 0, ctx.depth / 2 - 1.75)
            : out.set(0.7, 0, 0.2),
      ),
    )

    // board with notes on the back wall
    const board = new Group()
    add(
      board,
      kit.mesh(kit.rbox(1.3, 0.8, 0.03, 0.01), kit.mat(p.furnitureLight, { roughness: 0.35 })),
      0,
      0,
      0.015,
    )
    add(board, kit.mesh(kit.rbox(1.36, 0.04, 0.06, 0.01), dark), 0, -0.41, 0.03)
    p.books.forEach((color, index) => {
      const note = kit.mesh(
        kit.box(0.14, 0.14, 0.006),
        kit.mat(color.clone().lerp(p.paper, 0.25), { roughness: 0.9 }),
        false,
        false,
      )
      note.rotation.z = ((index * 37) % 7) * 0.03 - 0.09
      add(board, note, -0.45 + (index % 3) * 0.3, 0.18 - Math.floor(index / 3) * 0.26, 0.035)
    })
    this.decor.push(
      new Decor(
        board,
        (ctx) => level(ctx) >= 2,
        (ctx, out) =>
          out.set(
            -ctx.width / 2 + (level(ctx) >= 3 ? 0.72 : 0.68) * ctx.width,
            1.6,
            -ctx.depth / 2,
          ),
      ),
    )

    // coffee bench under the board from level 3
    const bench = new Group()
    add(bench, kit.mesh(kit.rbox(1.4, 0.86, 0.56, 0.015), light), 0, 0.43, 0)
    add(bench, kit.mesh(kit.rbox(1.44, 0.04, 0.6, 0.01), dark), 0, 0.88, 0)
    for (const x of [-0.35, 0.35]) {
      add(bench, kit.mesh(kit.box(0.004, 0.7, 0.004), dark, false, false), x, 0.45, 0.281)
    }
    add(bench, kit.mesh(kit.rbox(0.3, 0.38, 0.3, 0.02), dark), -0.4, 1.09, -0.04)
    add(
      bench,
      kit.mesh(
        kit.box(0.05, 0.02, 0.005),
        kit.mat(p.working, { emissive: p.working, emissiveIntensity: 2.5 }),
        false,
        false,
      ),
      -0.4,
      1.2,
      0.112,
    )
    add(bench, kit.mesh(kit.cylinder(0.04, 0.035, 0.09, 14), light), 0.2, 0.945, 0.05)
    add(
      bench,
      kit.mesh(kit.cylinder(0.04, 0.035, 0.09, 14), kit.mat(p.books[0])),
      0.35,
      0.945,
      -0.05,
    )
    this.shadowUnder(bench, 2.0, 1.0)
    this.decor.push(
      new Decor(
        bench,
        (ctx) => level(ctx) >= 3,
        (ctx, out) => out.set(-ctx.width / 2 + 0.72 * ctx.width, 0, -ctx.depth / 2 + 0.3),
      ),
    )

    // lounge: sofa facing the desks, coffee table, floor lamp
    const lounge = new Group()
    const sofa = new Group()
    const cushion = kit.mat(p.fabric.clone().lerp(p.paper, 0.08), { roughness: 1 })
    add(sofa, kit.mesh(kit.rbox(0.85, 0.24, 2.1, 0.06), fabric), 0, 0.2, 0)
    add(sofa, kit.mesh(kit.rbox(0.22, 0.5, 2.1, 0.07), fabric), 0.34, 0.5, 0)
    for (const z of [-1.0, 1.0])
      add(sofa, kit.mesh(kit.rbox(0.85, 0.36, 0.16, 0.06), fabric), 0, 0.36, z)
    for (const z of [-0.47, 0.47])
      add(sofa, kit.mesh(kit.rbox(0.6, 0.12, 0.92, 0.05), cushion), -0.06, 0.38, z)
    add(
      sofa,
      kit.mesh(
        kit.rbox(0.12, 0.3, 0.3, 0.05),
        kit.mat(p.neon.clone().lerp(p.ink, 0.35), { roughness: 0.9 }),
      ),
      0.16,
      0.56,
      -0.62,
    )
    for (const [x, z] of [
      [-0.35, -0.95],
      [0.35, -0.95],
      [-0.35, 0.95],
      [0.35, 0.95],
    ]) {
      add(sofa, kit.mesh(kit.cylinder(0.02, 0.015, 0.08, 8), metal), x, 0.04, z)
    }
    this.shadowUnder(sofa, 1.6, 2.8)
    add(lounge, sofa, 0.55, 0, 0)
    const table = new Group()
    add(table, kit.mesh(kit.rbox(0.6, 0.03, 1.0, 0.012), dark), 0, 0.4, 0)
    for (const [x, z] of [
      [-0.26, -0.45],
      [0.26, -0.45],
      [-0.26, 0.45],
      [0.26, 0.45],
    ]) {
      add(table, kit.mesh(kit.rbox(0.03, 0.39, 0.03, 0.01), metal), x, 0.195, z)
    }
    add(table, kit.mesh(kit.cylinder(0.045, 0.04, 0.1, 14), light), -0.05, 0.465, 0.2)
    add(table, kit.mesh(kit.rbox(0.22, 0.03, 0.3, 0.005), kit.mat(p.books[3])), 0.05, 0.43, -0.2)
    this.shadowUnder(table, 1.1, 1.5)
    add(lounge, table, -0.55, 0, 0)
    const floorLamp = new Group()
    add(floorLamp, kit.mesh(kit.cylinder(0.14, 0.15, 0.03, 20), dark), 0, 0.015, 0)
    add(floorLamp, kit.mesh(kit.cylinder(0.012, 0.012, 1.4, 8), metal), 0, 0.72, 0)
    const shade = kit.own(
      new MeshStandardMaterial({
        color: p.warmLight,
        emissive: p.warmLight,
        emissiveIntensity: 1.6,
        side: DoubleSide,
        roughness: 0.9,
      }),
    )
    add(floorLamp, kit.mesh(kit.cone(0.2, 0.26, 24), shade, false, false), 0, 1.5, 0)
    add(lounge, floorLamp, 0.45, 0, 1.25)
    this.decor.push(
      new Decor(
        lounge,
        (ctx) => level(ctx) >= 3,
        (ctx, out) => out.set(ctx.width / 2 - 1.0, 0, ctx.depth / 2 - 1.7),
      ),
    )

    // desk lamp on the first desk, the warm light of the room
    const deskLamp = new Group()
    add(deskLamp, kit.mesh(kit.cylinder(0.06, 0.07, 0.02, 18), dark), 0, 0.01, 0)
    const arm = kit.mesh(kit.cylinder(0.008, 0.008, 0.36, 8), metal)
    arm.rotation.z = 0.35
    add(deskLamp, arm, -0.06, 0.18, 0)
    const lampHead = kit.mesh(
      kit.cone(0.065, 0.1, 18),
      kit.own(
        new MeshStandardMaterial({
          color: p.warmLight,
          emissive: p.warmLight,
          emissiveIntensity: 2.2,
          side: DoubleSide,
        }),
      ),
      false,
      false,
    )
    add(deskLamp, lampHead, -0.13, 0.36, 0)
    this.decor.push(
      new Decor(
        deskLamp,
        (ctx) => ctx.firstSlot !== null,
        (ctx, out) => {
          const slot = ctx.firstSlot
          out.set((slot?.x ?? 0) - 0.22, DESK_TOP, (slot?.z ?? 0) - 0.6)
        },
      ),
    )
  }

  /** Glass partitions and a carpet tile for each project's room on the office floor. */
  private syncZones(dt: number) {
    const zones = this.layout.zones
    const signature = zones
      .map((z) => [z.projectId, z.x0, z.x1, z.z0, z.z1].map(String).join(':'))
      .join('|')
    if (signature !== this.zoneSignature) {
      this.zoneSignature = signature
      if (this.zonePops.length > 0) {
        this.leavingZones.push({ group: this.zoneGroup, pops: this.zonePops })
        this.zonePops.forEach((pop) => pop.hide())
      }
      this.zoneGroup = new Group()
      this.zonePops = []
      this.group.add(this.zoneGroup)
      const { kit, palette: p } = this
      const glass = kit.own(
        new MeshStandardMaterial({
          color: p.paper,
          roughness: 0.05,
          metalness: 0.1,
          transparent: true,
          opacity: p.day ? 0.18 : 0.1,
          depthWrite: false,
        }),
      )
      const frame = kit.mat(p.furnitureDark, { roughness: 0.35, metalness: 0.5 })
      zones.forEach((zone, index) => {
        const group = new Group()
        const width = zone.x1 - zone.x0
        const depth = zone.z1 - zone.z0
        group.position.set((zone.x0 + zone.x1) / 2, 0, (zone.z0 + zone.z1) / 2)
        const carpet = kit.mesh(
          kit.rbox(width - 0.2, 0.01, depth - 0.2, 0.004),
          kit.mat(p.fabric.clone().lerp(p.floor, 0.25 + (index % 2) * 0.15), { roughness: 1 }),
          false,
          true,
        )
        add(group, carpet, 0, 0.005, 0)
        const next = zones[index + 1]
        if (next && next.x0 === zone.x0) {
          // partition on the shared edge, leaving a doorway towards the aisle
          const length = width - 1.0
          add(
            group,
            kit.mesh(kit.box(length, 1.2, 0.02), glass, false, false),
            -0.5,
            0.75,
            depth / 2,
          )
          add(group, kit.mesh(kit.rbox(length, 0.05, 0.05, 0.01), frame), -0.5, 1.37, depth / 2)
          add(group, kit.mesh(kit.rbox(length, 0.12, 0.05, 0.01), frame), -0.5, 0.08, depth / 2)
          add(
            group,
            kit.mesh(kit.rbox(0.05, 1.4, 0.05, 0.01), frame),
            -0.5 + length / 2,
            0.7,
            depth / 2,
          )
        }
        this.zoneGroup.add(group)
        const pop = new Pop(group)
        pop.show(0.3 + index * 0.12, this.instant)
        this.zonePops.push(pop)
      })
    }
    this.zonePops.forEach((pop) => pop.update(dt))
    this.leavingZones = this.leavingZones.filter(({ group, pops }) => {
      pops.forEach((pop) => pop.update(dt))
      if (pops.every((pop) => pop.gone)) {
        this.group.remove(group)
        return false
      }
      return true
    })
  }
}
