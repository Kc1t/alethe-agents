import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  type Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Material,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  Texture,
  TorusGeometry,
} from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

type MaterialOptions = {
  emissive?: Color
  emissiveIntensity?: number
  roughness?: number
  metalness?: number
  flat?: boolean
}

/**
 * Shared geometries and materials for one build of the office. Everything made here is disposed
 * together, so a theme change or a new layout never leaks GPU memory.
 */
export class Kit {
  private geometries = new Map<string, BufferGeometry>()
  private materials = new Map<string, Material>()
  private owned: (Material | Texture | BufferGeometry)[] = []

  private geometry<T extends BufferGeometry>(key: string, make: () => T): T {
    let geometry = this.geometries.get(key)
    if (!geometry) {
      geometry = make()
      this.geometries.set(key, geometry)
    }
    return geometry as T
  }

  box(w: number, h: number, d: number) {
    return this.geometry(`box:${w}:${h}:${d}`, () => new BoxGeometry(w, h, d))
  }

  /** A box with chamfered edges, so corners catch light like real furniture. */
  rbox(w: number, h: number, d: number, radius = 0.012) {
    const r = Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)
    return this.geometry(`rbox:${w}:${h}:${d}:${r}`, () => new RoundedBoxGeometry(w, h, d, 2, r))
  }

  plane(w: number, h: number) {
    return this.geometry(`plane:${w}:${h}`, () => new PlaneGeometry(w, h))
  }

  cylinder(top: number, bottom: number, h: number, segments = 18) {
    return this.geometry(
      `cyl:${top}:${bottom}:${h}:${segments}`,
      () => new CylinderGeometry(top, bottom, h, segments),
    )
  }

  capsule(radius: number, length: number) {
    return this.geometry(
      `cap:${radius}:${length}`,
      () => new CapsuleGeometry(radius, length, 6, 14),
    )
  }

  sphere(radius: number, segments = 18) {
    return this.geometry(
      `sph:${radius}:${segments}`,
      () => new SphereGeometry(radius, segments, 14),
    )
  }

  cone(radius: number, h: number, segments = 18) {
    return this.geometry(
      `cone:${radius}:${h}:${segments}`,
      () => new ConeGeometry(radius, h, segments, 1, true),
    )
  }

  blob(radius: number) {
    return this.geometry(`ico:${radius}`, () => new IcosahedronGeometry(radius, 0))
  }

  arc(radius: number, tube: number) {
    return this.geometry(
      `arc:${radius}:${tube}`,
      () => new TorusGeometry(radius, tube, 8, 22, Math.PI),
    )
  }

  mat(color: Color, options: MaterialOptions = {}): MeshStandardMaterial {
    const key = [
      color.getHexString(),
      options.emissive?.getHexString() ?? '',
      options.emissiveIntensity ?? 0,
      options.roughness ?? 0.78,
      options.metalness ?? 0,
      options.flat ? 1 : 0,
    ].join(':')
    let material = this.materials.get(key) as MeshStandardMaterial | undefined
    if (!material) {
      material = new MeshStandardMaterial({
        color,
        roughness: options.roughness ?? 0.78,
        metalness: options.metalness ?? 0,
        flatShading: options.flat ?? false,
      })
      if (options.emissive) {
        material.emissive.copy(options.emissive)
        material.emissiveIntensity = options.emissiveIntensity ?? 1
      }
      this.materials.set(key, material)
    }
    return material
  }

  /** A material this caller mutates (screens, LED strips); never shared. */
  own<T extends Material | Texture | BufferGeometry>(item: T): T {
    this.owned.push(item)
    return item
  }

  mesh(geometry: BufferGeometry, material: Material, cast = true, receive = true): Mesh {
    const mesh = new Mesh(geometry, material)
    mesh.castShadow = cast
    mesh.receiveShadow = receive
    return mesh
  }

  dispose() {
    for (const geometry of this.geometries.values()) geometry.dispose()
    for (const material of this.materials.values()) material.dispose()
    for (const item of this.owned) item.dispose()
    this.geometries.clear()
    this.materials.clear()
    this.owned = []
  }
}
